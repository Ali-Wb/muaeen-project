import type { Pool } from 'pg';
import type { PlanSessionItem, PlanSummary } from '@muaeen/shared';
import type { JobStore } from '../../jobs/jobStore';
import { RUN_AGENTS } from './orchestrator';

/**
 * API side of processing runs (FR-57, FR-62): starts a run and queues the
 * retry of one failed agent. The worker does the work; the API only writes the
 * rows the student sees and sends the queue message (Arch §11).
 */
export type ProcessingRequest =
  | { status: 'queued'; jobId: string }
  | { status: 'not_found' }
  | { status: 'archived' }
  | { status: 'no_material' };

export type RetryRequest = { status: 'queued'; jobId: string } | { status: 'not_found' } | { status: 'not_retryable' };

export interface ProcessingQueue {
  /** Creates the run's job row (plus whatever `withJob` adds in the same step) and queues it. */
  enqueueRun(input: { userId: string; workspaceId: string; kind: 'process_workspace' | 'plan_workspace' }, withJob: (jobId: string) => Promise<void>): Promise<string>;
  enqueueAgentRetry(agentJobId: string): Promise<void>;
}

export function createProcessingService(pool: Pool, jobs: JobStore, queue: ProcessingQueue) {
  /**
   * Runs the check for an active run and the queuing of a new one while holding
   * a lock on the workspace, so requests that arrive together start one run (FR-57).
   */
  async function oneAtATime<T>(workspaceId: string, fn: () => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query(`select pg_advisory_lock(hashtext('run:' || $1))`, [workspaceId]);
      try {
        return await fn();
      } finally {
        await client.query(`select pg_advisory_unlock(hashtext('run:' || $1))`, [workspaceId]);
      }
    } finally {
      client.release();
    }
  }

  return {
    /**
     * "Build study environment" (FR-57), also called after a lecture transcript
     * is saved (G6). A run that is already queued or running is reused, so
     * pressing twice does not start two runs.
     */
    async requestProcessing(userId: string, workspaceId: string, today?: string): Promise<ProcessingRequest> {
      const ws = await pool.query<{ archived: boolean; material: number }>(
        `select w.archived,
                (select count(*)::int from public.documents d where d.workspace_id = w.id and d.extraction_status not in ('failed', 'no_text'))
                + (select count(*)::int from public.recordings r where r.workspace_id = w.id and r.transcription_status <> 'failed') as material
           from public.workspaces w where w.id = $1 and w.user_id = $2`,
        [workspaceId, userId],
      );
      const row = ws.rows[0];
      if (!row) return { status: 'not_found' };
      if (row.archived) return { status: 'archived' };
      if (row.material === 0) return { status: 'no_material' };

      return oneAtATime(workspaceId, async () => {
        const active = await jobs.activeRun(userId, workspaceId, 'process_workspace');
        if (active) return { status: 'queued', jobId: active } as const;

        const jobId = await queue.enqueueRun({ userId, workspaceId, kind: 'process_workspace' }, async (runId) => {
          // FR-58: every agent of the run is visible from the start, waiting.
          await pool.query(
            `insert into public.agent_jobs (user_id, workspace_id, run_id, agent, detail)
             select $1, $2, $3, a, case when a = 'study_planner' then $5::jsonb else '{}'::jsonb end from unnest($4::text[]) a`,
            [userId, workspaceId, runId, [...RUN_AGENTS], JSON.stringify(today ? { today } : {})],
          );
        });
        await pool.query(`update public.workspaces set status = 'processing', updated_at = now() where id = $1 and user_id = $2`, [workspaceId, userId]);
        return { status: 'queued', jobId } as const;
      });
    },

    /**
     * FR-56, FR-76: regenerate only the study plan after settings changed or
     * sessions passed, from the student's today; the exam date is not moved and
     * recorded progress is kept. Needs the topic tree of an earlier build.
     */
    async requestPlan(userId: string, workspaceId: string, today?: string): Promise<ProcessingRequest | { status: 'no_topics' }> {
      const ws = await pool.query<{ archived: boolean; topics: number }>(
        `select w.archived, (select count(*)::int from public.topics t where t.workspace_id = w.id and t.content_hash is not null) as topics
           from public.workspaces w where w.id = $1 and w.user_id = $2`,
        [workspaceId, userId],
      );
      const row = ws.rows[0];
      if (!row) return { status: 'not_found' };
      if (row.archived) return { status: 'archived' };
      if (row.topics === 0) return { status: 'no_topics' };
      // A build in progress makes a new plan anyway; a plan job in progress is reused.
      return oneAtATime(workspaceId, async () => {
        const active = (await jobs.activeRun(userId, workspaceId, 'process_workspace')) ?? (await jobs.activeRun(userId, workspaceId, 'plan_workspace'));
        if (active) return { status: 'queued', jobId: active } as const;
        const jobId = await queue.enqueueRun({ userId, workspaceId, kind: 'plan_workspace' }, async (runId) => {
          await pool.query(`insert into public.agent_jobs (user_id, workspace_id, run_id, agent, detail) values ($1, $2, $3, 'study_planner', $4)`, [
            userId,
            workspaceId,
            runId,
            JSON.stringify(today ? { today } : {}),
          ]);
        });
        return { status: 'queued', jobId } as const;
      });
    },

    async ownsWorkspace(userId: string, workspaceId: string): Promise<boolean> {
      return (await pool.query(`select 1 from public.workspaces where id = $1 and user_id = $2`, [workspaceId, userId])).rowCount === 1;
    },

    /** The current plan's summary, with the topics that did not fit (FR-77); null when there is none. */
    async currentPlan(userId: string, workspaceId: string, today: string): Promise<PlanSummary | null> {
      const r = await pool.query<Omit<PlanSummary, 'sessions'>>(
        `select p.version, p.generated_at as "generatedAt", p.total_minutes as "totalMinutes",
                p.required_minutes as "requiredMinutes", p.available_minutes as "availableMinutes",
                (select count(*)::int from public.study_sessions s where s.plan_id = p.id) as "sessionCount",
                coalesce((select c.updated_at > p.generated_at from public.study_configs c where c.workspace_id = p.workspace_id), false) as "settingsChanged",
                (select count(*)::int from public.study_sessions s where s.plan_id = p.id and s.completed_at is null and s.scheduled_date < $3::date) as "missedSessions",
                coalesce((select json_agg(json_build_object('id', t.id, 'title', t.title) order by t.position)
                            from public.topics t where t.id = any(p.unscheduled_topic_ids) and t.user_id = p.user_id), '[]'::json) as "unscheduledTopics"
           from public.study_plans p where p.workspace_id = $1 and p.user_id = $2 and p.is_current`,
        [workspaceId, userId, today],
      );
      const plan = r.rows[0];
      if (!plan) return null;
      const s = await pool.query<PlanSessionItem>(
        `select s.id, to_char(s.scheduled_date, 'YYYY-MM-DD') as date, s.duration_minutes as minutes, s.activities, s.completed_at is not null as completed,
                coalesce((select json_agg(json_build_object('id', t.id, 'title', t.title, 'completed', t.completed_at is not null, 'priority', t.priority) order by t.position)
                            from public.session_topics st join public.topics t on t.id = st.topic_id where st.session_id = s.id), '[]'::json) as topics
           from public.study_sessions s join public.study_plans p on p.id = s.plan_id
          where p.workspace_id = $1 and p.user_id = $2 and p.is_current order by s.scheduled_date, s.id`,
        [workspaceId, userId],
      );
      return { ...plan, sessions: s.rows };
    },

    /** FR-74: mark a study session complete, or undo it. False when it is not the student's. */
    async setSessionCompleted(userId: string, sessionId: string, completed: boolean): Promise<boolean> {
      const r = await pool.query(`update public.study_sessions set completed_at = case when $3 then coalesce(completed_at, now()) else null end where id = $1 and user_id = $2`, [
        sessionId,
        userId,
        completed,
      ]);
      return r.rowCount === 1;
    },

    /**
     * FR-62: retry one failed agent without redoing the others. Only an agent
     * that actually ran and failed can be retried; agents that never started
     * (the run stopped before them) are redone by building again.
     */
    async retryAgent(userId: string, agentJobId: string): Promise<RetryRequest> {
      const r = await pool.query<{ runId: string; agent: string; workspaceId: string; status: string; error: string | null }>(
        `select run_id as "runId", agent, workspace_id as "workspaceId", status, error from public.agent_jobs where id = $1 and user_id = $2`,
        [agentJobId, userId],
      );
      const row = r.rows[0];
      if (!row) return { status: 'not_found' };
      if (row.status !== 'failed' || row.error === 'not_started') return { status: 'not_retryable' };
      const updated = await pool.query(`update public.agent_jobs set status = 'queued', error = null, finished_at = null where id = $1 and status = 'failed'`, [agentJobId]);
      if (updated.rowCount !== 1) return { status: 'not_retryable' }; // a second click raced the first
      await jobs.reopen(row.runId);
      if (row.agent === 'structure_extractor') {
        // Without a topic tree the course is being built again from the start;
        // the agents that never started wait for it again.
        await pool.query(`update public.agent_jobs set status = 'queued', error = null, finished_at = null where run_id = $1 and error = 'not_started'`, [row.runId]);
        await pool.query(`update public.workspaces set status = 'processing', updated_at = now() where id = $1 and user_id = $2`, [row.workspaceId, userId]);
      }
      await queue.enqueueAgentRetry(agentJobId);
      return { status: 'queued', jobId: row.runId };
    },
  };
}

export type ProcessingService = ReturnType<typeof createProcessingService>;
