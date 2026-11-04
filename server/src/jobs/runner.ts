import type { PgBoss } from 'pg-boss';
import { ServiceUnavailableError } from '../adapters/errors';
import { JOBS, type RunnableKind } from './definitions';
import type { JobStore } from './jobStore';

/** A failure with a stable code for the student (NFR-24); never retried. */
export class JobFailure extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'JobFailure';
  }
}

export interface JobContext {
  jobId: string;
  userId: string;
  workspaceId: string;
  subjectId: string | null;
  /**
   * Runs one visible step. A step that already completed in an earlier attempt
   * is skipped, so a job retried after a crash resumes where it stopped
   * (NFR-28: safe to retry). Data a later step needs must therefore be stored,
   * not kept in memory between steps.
   */
  step(key: string, fn: () => Promise<void>): Promise<void>;
}

export interface JobHandler {
  run(ctx: JobContext): Promise<void>;
  /** Called once when the job has failed for good (e.g. to set the document's status). */
  onFailed?(ctx: Omit<JobContext, 'step'>, code: string): Promise<void>;
}

/** Registers the worker for each job kind. */
export async function registerWorkers(boss: PgBoss, jobs: JobStore, handlers: Record<RunnableKind, JobHandler>): Promise<void> {
  for (const kind of Object.keys(handlers) as RunnableKind[]) {
    await boss.work<{ jobId: string }>(kind, { pollingIntervalSeconds: 1, localConcurrency: 2 }, async ([job]) => {
      if (!job) return;
      await runJob(jobs, kind, handlers[kind], job.data.jobId, job.retryCount);
    });
  }
}

export async function runJob(jobs: JobStore, kind: RunnableKind, handler: JobHandler, jobId: string, retryCount: number): Promise<void> {
  const row = await jobs.getById(jobId);
  if (!row || row.status === 'completed') return; // deleted with its workspace, or already done
  const base = { jobId, userId: row.userId, workspaceId: row.workspaceId, subjectId: row.subjectId };
  const done = new Set(row.steps.filter((s) => s.status === 'completed').map((s) => s.key));
  await jobs.markRunning(jobId, retryCount + 1);
  console.log(`[worker] ${kind} ${jobId} attempt ${retryCount + 1}${done.size ? ` (resuming after ${[...done].join(', ')})` : ''}`);

  const ctx: JobContext = {
    ...base,
    async step(key, fn) {
      if (done.has(key)) return;
      await jobs.setStep(jobId, key, 'running');
      await fn();
      await jobs.setStep(jobId, key, 'completed');
      done.add(key);
    },
  };

  try {
    await handler.run(ctx);
    await jobs.complete(jobId);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const permanent = err instanceof JobFailure || (err instanceof ServiceUnavailableError && !err.retryable);
    const lastAttempt = retryCount >= JOBS[kind].retryLimit;
    if (permanent || lastAttempt) {
      const code = err instanceof JobFailure ? err.code : err instanceof ServiceUnavailableError ? 'service_unavailable' : 'internal';
      console.error(`[worker] ${kind} ${jobId} failed (${code}): ${detail}`);
      await jobs.fail(jobId, code, detail);
      await handler.onFailed?.(base, code);
      return; // settled: do not let pg-boss retry
    }
    console.warn(`[worker] ${kind} ${jobId} attempt ${retryCount + 1} failed, will retry: ${detail}`);
    await jobs.requeue(jobId, detail);
    throw err; // pg-boss retries with backoff
  }
}
