import { PgBoss } from 'pg-boss';
import { DB_CONNECTIONS } from '../db/pool';
import { AGENT_RETRY_QUEUE, HEARTBEAT_SECONDS, JOBS, STORAGE_CLEANUP_QUEUE, type RunnableKind } from './definitions';
import type { JobStore } from './jobStore';

/**
 * The job queue (DECISIONS.md D8) in PostgreSQL. The API process only sends;
 * the worker process works. They never call each other (Arch §11).
 */
export async function startQueue(databaseUrl: string, role: 'api' | 'worker'): Promise<PgBoss> {
  const boss = new PgBoss({
    connectionString: databaseUrl,
    max: DB_CONNECTIONS[role].queue,
    schema: 'pgboss',
    // Only the worker runs pg-boss's maintenance (expiry, retries of dead jobs, archiving).
    supervise: role === 'worker',
    schedule: false,
  });
  boss.on('error', (err) => console.error(`[${role}] queue error`, err.message));
  await boss.start();
  for (const [name, def] of Object.entries(JOBS)) {
    await ensureQueue(boss, name, {
      retryLimit: def.retryLimit,
      retryDelay: 5,
      retryBackoff: true,
      expireInSeconds: def.expireInSeconds,
      heartbeatSeconds: HEARTBEAT_SECONDS,
    });
  }
  await ensureQueue(boss, AGENT_RETRY_QUEUE, { retryLimit: 1, expireInSeconds: 60 * 60, heartbeatSeconds: HEARTBEAT_SECONDS });
  await ensureQueue(boss, STORAGE_CLEANUP_QUEUE, { retryLimit: 10, retryDelay: 30, retryBackoff: true, expireInSeconds: 300 });
  return boss;
}

async function ensureQueue(boss: PgBoss, name: string, options: Parameters<PgBoss['createQueue']>[1]): Promise<void> {
  const existing = await boss.getQueue(name);
  if (existing) await boss.updateQueue(name, options);
  else await boss.createQueue(name, options);
}

/** Creates the visible job row and hands its id to the worker. Returns the job id (Arch §8: 202 + job id). */
export async function enqueueJob(
  boss: PgBoss,
  jobs: JobStore,
  input: { userId: string; workspaceId: string; kind: RunnableKind; subjectId: string | null },
  /** Runs after the job row exists and before it is queued, e.g. creating a run's agent_jobs rows. */
  withJob?: (jobId: string) => Promise<void>,
): Promise<string> {
  const jobId = await jobs.create({ ...input, steps: JOBS[input.kind].steps });
  try {
    if (withJob) await withJob(jobId);
    await boss.send(input.kind, { jobId }, { singletonKey: jobId });
  } catch (err) {
    // A job that never reached the queue must not stay "queued" (it would block later runs).
    await jobs.fail(jobId, 'internal', `not queued: ${err instanceof Error ? err.message : String(err)}`);
    throw err;
  }
  return jobId;
}

export async function enqueueAgentRetry(boss: PgBoss, agentJobId: string): Promise<void> {
  await boss.send(AGENT_RETRY_QUEUE, { agentJobId });
}

export async function enqueueStorageCleanup(boss: PgBoss, paths: string[]): Promise<void> {
  if (paths.length) await boss.send(STORAGE_CLEANUP_QUEUE, { paths });
}
