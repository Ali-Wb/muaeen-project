import { createServer } from 'node:http';
import { createSupabaseStorage } from './adapters/storage';
import { createSupabaseTokenVerifier } from './adapters/supabaseAuth';
import { loadConfigOrExit } from './config';
import { createPool } from './db/pool';
import { STORAGE_BUCKET } from './db/schema';
import { createJobStore } from './jobs/jobStore';
import { enqueueAgentRetry, enqueueJob, enqueueStorageCleanup, startQueue } from './jobs/queue';
import { createProcessingService } from './services/orchestrator/processingService';
import { PgQuranRepository } from './guard/quran/quranRepository';
import { createStudyService } from './services/studyService';
import { createApp, findClientDist } from './interface/http/app';
import { attachStreamingGateway } from './interface/streaming/gateway';
import { createMaterialService } from './services/materials/materialService';
import { createUserService } from './services/userService';
import { createWorkspaceService } from './services/workspaceService';

/**
 * API process (web service): serves the built client, the REST API, Server-Sent
 * Events and WebSocket, and runs on-demand agents. Long work goes to the worker
 * through the job queue (NFR-8).
 */
const config = loadConfigOrExit('api');
const pool = createPool(config.databaseUrl);
const storage = createSupabaseStorage(config.supabase.url, config.supabase.serviceRoleKey, STORAGE_BUCKET);
const jobs = createJobStore(pool);
const boss = await startQueue(config.databaseUrl, 'api');
const clientDistDir = findClientDist();

const app = createApp(
  {
    verifier: createSupabaseTokenVerifier(config.supabase.url, config.supabase.serviceRoleKey),
    users: createUserService(pool),
    workspaces: createWorkspaceService(pool),
    materials: createMaterialService(pool, storage),
    jobs,
    storage,
    maxUploadBytes: config.maxUploadBytes,
    enqueue: (input) => enqueueJob(boss, jobs, input),
    cleanupLater: (paths) => enqueueStorageCleanup(boss, paths),
    study: createStudyService(pool, new PgQuranRepository(pool)),
    processing: createProcessingService(pool, jobs, {
      enqueueRun: (input, withJob) => enqueueJob(boss, jobs, { ...input, subjectId: null }, withJob),
      enqueueAgentRetry: (agentJobId) => enqueueAgentRetry(boss, agentJobId),
    }),
  },
  { clientDistDir },
);
const server = createServer(app);
attachStreamingGateway(server);

server.listen(config.port, () => {
  console.log(`[api] listening on http://localhost:${config.port}`);
  console.log(`[api] ${clientDistDir ? `serving client from ${clientDistDir}` : 'client not built; use the Vite dev server'}`);
});

function shutdown(signal: string): void {
  console.log(`[api] ${signal} received, closing`);
  server.close(() => void Promise.allSettled([boss.stop({ graceful: false }), pool.end()]).finally(() => process.exit(0)));
  setTimeout(() => process.exit(0), 5_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
