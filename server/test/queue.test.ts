import { describe, expect, it } from 'vitest';
import type { PgBoss } from 'pg-boss';
import type { JobStore } from '../src/jobs/jobStore';
import { enqueueJob } from '../src/jobs/queue';

/** Audit B-2: a job that never reaches the queue is marked failed, so it cannot block later runs. */
describe('enqueueJob', () => {
  const store = () => {
    const failed: Array<[string, string]> = [];
    const jobs = { create: async () => 'job-1', fail: async (id: string, code: string) => void failed.push([id, code]) } as unknown as JobStore;
    return { jobs, failed };
  };
  it('marks the job failed when sending it fails, and passes the error on', async () => {
    const { jobs, failed } = store();
    const boss = { send: async () => Promise.reject(new Error('db down')) } as unknown as PgBoss;
    await expect(enqueueJob(boss, jobs, { userId: 'u', workspaceId: 'w', kind: 'ingest_document', subjectId: 'd' })).rejects.toThrow('db down');
    expect(failed).toEqual([['job-1', 'internal']]);
  });
  it('marks the job failed when preparing it fails (e.g. creating the run rows)', async () => {
    const { jobs, failed } = store();
    const boss = { send: async () => 'x' } as unknown as PgBoss;
    await expect(enqueueJob(boss, jobs, { userId: 'u', workspaceId: 'w', kind: 'process_workspace', subjectId: null }, async () => Promise.reject(new Error('bad')))).rejects.toThrow('bad');
    expect(failed).toEqual([['job-1', 'internal']]);
  });
});

describe('agent display order', () => {
  it('is the order the orchestrator runs them in (FR-58)', async () => {
    const { AGENT_DISPLAY_ORDER } = await import('../src/jobs/jobStore');
    const { RUN_AGENTS } = await import('../src/services/orchestrator/orchestrator');
    expect([...AGENT_DISPLAY_ORDER]).toEqual([...RUN_AGENTS]);
  });
});
