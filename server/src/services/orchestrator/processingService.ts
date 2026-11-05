import type { Pool } from 'pg';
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
  enqueueRun(input: { userId: string; workspaceId: string }, withJob: (jobId: string) => Promise<void>): Promise<string>;
  enqueueAgentRetry(agentJobId: string): Promise<void>;
}

export function createProcessingService(pool: Pool, jobs: JobStore, queue: ProcessingQueue) {
  return {
    /**
     * "Build study environment" (FR-57), also called after a lecture transcript
     * is saved (G6). A run that is already queued or running is reused, so
     * pressing twice does not start two runs.
     */
    async requestProcessing(userId: string, workspaceId: string): Promise<ProcessingRequest> {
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

      const active = await jobs.activeRun(userId, workspaceId);
      if (active) return { status: 'queued', jobId: active };

      const jobId = await queue.enqueueRun({ userId, workspaceId }, async (runId) => {
        // FR-58: every agent of the run is visible from the start, waiting.
        await pool.query(
          `insert into public.agent_jobs (user_id, workspace_id, run_id, agent) select $1, $2, $3, unnest($4::text[])`,
          [userId, workspaceId, runId, [...RUN_AGENTS]],
        );
      });
      await pool.query(`update public.workspaces set status = 'processing', updated_at = now() where id = $1 and user_id = $2`, [workspaceId, userId]);
      return { status: 'queued', jobId };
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
