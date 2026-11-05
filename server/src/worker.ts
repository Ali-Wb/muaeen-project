import { createOpenRouterAdapter } from './adapters/openrouter';
import { createSupabaseStorage } from './adapters/storage';
import { loadConfigOrExit } from './config';
import { createPool } from './db/pool';
import { STORAGE_BUCKET } from './db/schema';
import { demoHandler } from './jobs/demoJob';
import { STORAGE_CLEANUP_QUEUE } from './jobs/definitions';
import { createJobStore } from './jobs/jobStore';
import { startQueue } from './jobs/queue';
import { registerWorkers } from './jobs/runner';
import { ContentIntegrityGuard } from './guard/contentIntegrityGuard';
import { PgQuranRepository } from './guard/quran/quranRepository';
import { createIngestionHandler } from './services/ingestion/ingestDocument';
import { createOrchestrator, createProcessingHandler, createStubAgents, registerAgentRetryWorker } from './services/orchestrator/processing';

/**
 * Worker process (background jobs): takes jobs from the PostgreSQL queue and
 * runs ingestion, transcription and the agents (Arch §3, §11). It never
 * receives HTTP requests; it shares work with the API only through the
 * database. Nothing it does depends on memory surviving a restart: job state is
 * in the jobs table and unfinished jobs are retried (NFR-8, NFR-28).
 */
const config = loadConfigOrExit('worker');
const pool = createPool(config.databaseUrl);
const storage = createSupabaseStorage(config.supabase.url, config.supabase.serviceRoleKey, STORAGE_BUCKET);
const llm = createOpenRouterAdapter(config.openRouter);
const jobs = createJobStore(pool);

// Every agent's output passes the Content Integrity Guard (NFR-9..NFR-12).
const guard = new ContentIntegrityGuard(new PgQuranRepository(pool), { llm, model: config.models.rulingClassifier });
const orchestrator = createOrchestrator(pool, createStubAgents(guard, config.models, config.stubAgentsFail), {
  sequential: config.agentsSequential, // NFR-6 measurement switch
  topicConcurrency: 4,
  materialWaitMs: 15 * 60_000,
});

const boss = await startQueue(config.databaseUrl, 'worker');
await registerWorkers(boss, jobs, {
  ingest_document: createIngestionHandler({ pool, storage, llm, models: { ocr: config.models.ocr, embedding: config.models.embedding } }),
  process_workspace: createProcessingHandler(pool, orchestrator),
  demo: demoHandler,
});
await registerAgentRetryWorker(boss, pool, jobs, orchestrator);
await boss.work<{ paths: string[] }>(STORAGE_CLEANUP_QUEUE, async ([job]) => {
  if (job) await storage.remove(job.data.paths);
});
console.log('[worker] started; waiting for jobs');

async function shutdown(signal: string): Promise<void> {
  console.log(`[worker] ${signal} received, stopping`);
  // Running jobs get a short time to finish; anything unfinished is retried by the next worker.
  await boss.stop({ graceful: true, timeout: 10_000 }).catch(() => undefined);
  await pool.end().catch(() => undefined);
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
