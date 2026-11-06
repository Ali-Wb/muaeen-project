import type { Pool } from 'pg';
import type { JobKind, JobState, JobStatus } from '@muaeen/shared';

/** The run's agents in the order shown (FR-58): RUN_AGENTS of the orchestrator; a test keeps the two equal. */
export const AGENT_DISPLAY_ORDER = ['structure_extractor', 'summariser', 'terminology', 'study_planner', 'resource_finder', 'quiz_generator', 'writing_coach'] as const;
const AGENT_ORDER = `array[${AGENT_DISPLAY_ORDER.map((a) => `'${a}'`).join(',')}]`;
const COLUMNS = `id, workspace_id as "workspaceId", kind, subject_id as "subjectId", status, steps, attempts,
  error_code as "errorCode", created_at as "createdAt", updated_at as "updatedAt",
  case when kind in ('process_workspace', 'plan_workspace') then (
    select coalesce(json_agg(json_build_object('id', a.id, 'agent', a.agent, 'status', a.status, 'attempts', a.attempts, 'errorCode', a.error)
                             order by array_position(${AGENT_ORDER}, a.agent)), '[]'::json)
      from public.agent_jobs a where a.run_id = jobs.id) end as agents`;

/**
 * The `jobs` table: the student-visible state of every background job. The
 * API reads it (filtered by owner, FR-5); the worker writes it.
 */
export function createJobStore(pool: Pool) {
  return {
    async create(input: { userId: string; workspaceId: string; kind: JobKind; subjectId: string | null; steps: readonly string[] }): Promise<string> {
      const steps = input.steps.map((key) => ({ key, status: 'queued' }));
      const r = await pool.query<{ id: string }>(
        `insert into public.jobs (user_id, workspace_id, kind, subject_id, steps) values ($1, $2, $3, $4, $5) returning id`,
        [input.userId, input.workspaceId, input.kind, input.subjectId, JSON.stringify(steps)],
      );
      return r.rows[0]!.id;
    },

    /** For the API: only the owner's job. */
    async getForUser(userId: string, jobId: string): Promise<JobState | null> {
      const r = await pool.query<JobState>(`select ${COLUMNS} from public.jobs where id = $1 and user_id = $2`, [jobId, userId]);
      return r.rows[0] ?? null;
    },

    async listForWorkspace(userId: string, workspaceId: string, limit = 20): Promise<JobState[]> {
      const r = await pool.query<JobState>(
        `select ${COLUMNS} from public.jobs where workspace_id = $1 and user_id = $2 order by created_at desc limit $3`,
        [workspaceId, userId, limit],
      );
      return r.rows;
    },

    /** For the worker. */
    async getById(jobId: string): Promise<(JobState & { userId: string }) | null> {
      const r = await pool.query<JobState & { userId: string }>(`select ${COLUMNS}, user_id as "userId" from public.jobs where id = $1`, [jobId]);
      return r.rows[0] ?? null;
    },

    /** The newest run of a workspace (a build, or a plan-only job) that is still queued or running, if any. */
    async activeRun(userId: string, workspaceId: string, kind: 'process_workspace' | 'plan_workspace' = 'process_workspace'): Promise<string | null> {
      const r = await pool.query<{ id: string }>(
        `select id from public.jobs where workspace_id = $1 and user_id = $2 and kind = $3 and status in ('queued', 'running') order by created_at desc limit 1`,
        [workspaceId, userId, kind],
      );
      return r.rows[0]?.id ?? null;
    },

    async markRunning(jobId: string, attempt: number): Promise<void> {
      await pool.query(
        `update public.jobs set status = 'running', attempts = $2, started_at = coalesce(started_at, now()), updated_at = now() where id = $1`,
        [jobId, attempt],
      );
    },

    async setStep(jobId: string, key: string, status: JobStatus): Promise<void> {
      await pool.query(
        `update public.jobs
           set steps = (select jsonb_agg(case when s ->> 'key' = $2 then jsonb_set(s, '{status}', to_jsonb($3::text)) else s end order by o)
                        from jsonb_array_elements(steps) with ordinality as t(s, o)),
               updated_at = now()
         where id = $1`,
        [jobId, key, status],
      );
    },

    async complete(jobId: string): Promise<void> {
      await pool.query(
        `update public.jobs
           set status = 'completed', error_code = null, error_detail = null, finished_at = now(), updated_at = now(),
               steps = (select jsonb_agg(jsonb_set(s, '{status}', '"completed"') order by o) from jsonb_array_elements(steps) with ordinality as t(s, o))
         where id = $1`,
        [jobId],
      );
    },

    /** A failed attempt that will be retried: back to queued, the running step back to queued. */
    async requeue(jobId: string, detail: string): Promise<void> {
      await pool.query(
        `update public.jobs
           set status = 'queued', error_detail = $2, updated_at = now(),
               steps = (select jsonb_agg(case when s ->> 'status' = 'running' then jsonb_set(s, '{status}', '"queued"') else s end order by o)
                        from jsonb_array_elements(steps) with ordinality as t(s, o))
         where id = $1`,
        [jobId, detail],
      );
    },

    /** FR-62: a finished run is running again while one of its agents is retried. */
    async reopen(jobId: string): Promise<void> {
      await pool.query(
        `update public.jobs
           set status = 'running', error_code = null, error_detail = null, finished_at = null, updated_at = now(),
               steps = (select jsonb_agg(case when s ->> 'status' <> 'completed' then jsonb_set(s, '{status}', '"running"') else s end order by o)
                        from jsonb_array_elements(steps) with ordinality as t(s, o))
         where id = $1`,
        [jobId],
      );
    },

    async fail(jobId: string, code: string, detail: string): Promise<void> {
      await pool.query(
        `update public.jobs
           set status = 'failed', error_code = $2, error_detail = $3, finished_at = now(), updated_at = now(),
               steps = (select jsonb_agg(case when s ->> 'status' = 'running' then jsonb_set(s, '{status}', '"failed"') else s end order by o)
                        from jsonb_array_elements(steps) with ordinality as t(s, o))
         where id = $1`,
        [jobId, code, detail],
      );
    },
  };
}

export type JobStore = ReturnType<typeof createJobStore>;
