import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, hasLocalTestDatabase, type TestDatabase } from '../src/db/testDatabase';
import { createJobStore } from '../src/jobs/jobStore';
import { createProcessingService } from '../src/services/orchestrator/processingService';
import { createUserService } from '../src/services/userService';

/** Audit B-6: pressing "Build study environment" several times at once starts one run (FR-57). */
const A = { id: '00000000-0000-4000-8000-0000000000a1', email: 'a@example.edu' };

describe.skipIf(!hasLocalTestDatabase)('concurrent build requests', () => {
  let db: TestDatabase;
  let pool: pg.Pool;
  let ws: string;
  beforeAll(async () => {
    db = await createTestDatabase('race');
    await db.client.query(`insert into auth.users (id, email) values ($1, $2)`, [A.id, A.email]);
    pool = new pg.Pool({ connectionString: db.url, max: 10 });
    await createUserService(pool).ensure(A.id, A.email);
    ws = (await pool.query(`insert into public.workspaces (user_id, course_title) values ($1, 'C') returning id`, [A.id])).rows[0].id;
    await pool.query(`insert into public.documents (user_id, workspace_id, file_name, file_type, storage_path, extraction_status) values ($1, $2, 'a', 'pdf', 'p', 'completed')`, [A.id, ws]);
  });
  afterAll(async () => {
    await pool?.end();
    await db?.drop();
  });

  it('five simultaneous requests give one run and one set of agent rows', async () => {
    const jobs = createJobStore(pool);
    const processing = createProcessingService(pool, jobs, {
      enqueueRun: async (input, withJob) => {
        // A slow queue: without the lock every request sees no active run before any job row exists.
        await new Promise((r) => setTimeout(r, 50));
        const id = await jobs.create({ ...input, subjectId: null, steps: ['material'] });
        await withJob(id);
        return id;
      },
      enqueueAgentRetry: async () => undefined,
    });
    const results = await Promise.all(Array.from({ length: 5 }, () => processing.requestProcessing(A.id, ws)));
    const ids = new Set(results.map((r) => (r.status === 'queued' ? r.jobId : r.status)));
    expect(ids.size).toBe(1);
    expect((await pool.query(`select count(*)::int as n from public.jobs where workspace_id = $1 and kind = 'process_workspace'`, [ws])).rows[0].n).toBe(1);
  });
});
