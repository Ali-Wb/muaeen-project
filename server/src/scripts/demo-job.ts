import { createPool } from '../db/pool';
import { loadEnvFile } from '../config';
import { createJobStore } from '../jobs/jobStore';
import { enqueueJob, startQueue } from '../jobs/queue';

/**
 * npm run job:demo -- <workspace id>  — queues the ~20 s test job for a
 * workspace and prints its id (testing the queue, worker and progress stream).
 */
loadEnvFile();
const workspaceId = process.argv[2];
const url = process.env.DATABASE_URL;
if (!workspaceId || !url) {
  console.error('usage: DATABASE_URL=... npm run job:demo -- <workspace id>');
  process.exit(1);
}
const pool = createPool(url);
const owner = await pool.query<{ user_id: string }>('select user_id from public.workspaces where id = $1', [workspaceId]);
if (!owner.rows[0]) {
  console.error('workspace not found');
  process.exit(1);
}
const boss = await startQueue(url, 'api');
const jobId = await enqueueJob(boss, createJobStore(pool), { userId: owner.rows[0].user_id, workspaceId, kind: 'demo', subjectId: null });
console.log(jobId);
await boss.stop({ graceful: false });
await pool.end();
