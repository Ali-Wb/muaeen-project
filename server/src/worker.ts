import { createOpenRouterAdapter } from './adapters/openrouter';
import { createSupabaseStorage } from './adapters/storage';
import { loadConfigOrExit } from './config';
import { createPool } from './db/pool';
import { STORAGE_BUCKET } from './db/schema';
import { STORAGE_CLEANUP_QUEUE } from './jobs/definitions';
import { createJobStore } from './jobs/jobStore';
import { enqueueAgentRetry, enqueueJob, startQueue } from './jobs/queue';
import { registerWorkers, settleAbandonedJobs } from './jobs/runner';
import { ContentIntegrityGuard } from './guard/contentIntegrityGuard';
import { PgQuranRepository } from './guard/quran/quranRepository';
import { createIngestionHandler } from './services/ingestion/ingestDocument';
import { createTavilyAdapter, createYouTubeAdapter } from './adapters/search';
import { createDeepgramAdapter } from './adapters/speechToText';
import { Transcriber } from './agents/transcriber';
import { ffmpegVersion, setFfmpegPath } from './services/audio/ffmpeg';
import { createProcessingService } from './services/orchestrator/processingService';
import { createTranscriptionHandler } from './services/transcription/transcribeRecording';
import { createAgents, createOrchestrator, createPlanHandler, createProcessingHandler, registerAgentRetryWorker } from './services/orchestrator/processing';
import { stubClassifier } from './agents/stubs';

/**
 * Worker process (background jobs): takes jobs from the PostgreSQL queue and
 * runs ingestion, transcription and the agents (Arch §3, §11). It never
 * receives HTTP requests; it shares work with the API only through the
 * database. Nothing it does depends on memory surviving a restart: job state is
 * in the jobs table and unfinished jobs are retried (NFR-8, NFR-28).
 */
const config = loadConfigOrExit('worker');
const pool = createPool(config.databaseUrl, 'worker');
const storage = createSupabaseStorage(config.supabase.url, config.supabase.serviceRoleKey, STORAGE_BUCKET);
const llm = createOpenRouterAdapter(config.openRouter);
const jobs = createJobStore(pool);

// Every agent's output passes the Content Integrity Guard (NFR-9..NFR-12).
const guard = new ContentIntegrityGuard(new PgQuranRepository(pool), { llm: config.useStubAgents ? stubClassifier : llm, model: config.models.rulingClassifier });
const search = { youtube: createYouTubeAdapter(config.youtube), web: createTavilyAdapter(config.tavily) };
const agents = createAgents(guard, config.models, llm, search, config.useStubAgents ? { failing: config.stubAgentsFail } : undefined);
if (config.useStubAgents) console.warn('[worker] USE_STUB_AGENTS=true: batch agents answer with stub test data, not the models');
const orchestrator = createOrchestrator(pool, agents, {
  sequential: config.agentsSequential, // NFR-6 measurement switch
  topicConcurrency: 4,
  materialWaitMs: 15 * 60_000,
});

// G14: every recording goes through ffmpeg before the speech-to-text provider.
setFfmpegPath(config.stt.ffmpegPath);
const ffmpeg = await ffmpegVersion();
if (ffmpeg) console.log(`[worker] ${ffmpeg}`);
else console.error(`[worker] ffmpeg was not found at "${config.stt.ffmpegPath}": recordings cannot be transcribed (set FFMPEG_PATH)`);
const stt = createDeepgramAdapter({ ...config.stt.deepgram, language: config.stt.language });
const transcriber = new Transcriber(stt, `deepgram/${config.stt.deepgram.model}`);

const boss = await startQueue(config.databaseUrl, 'worker');
const processing = createProcessingService(pool, jobs, {
  enqueueRun: (input, withJob) => enqueueJob(boss, jobs, { ...input, subjectId: null }, withJob),
  enqueueAgentRetry: (id) => enqueueAgentRetry(boss, id),
});
const handlers = {
  ingest_document: createIngestionHandler({ pool, storage, llm, models: { ocr: config.models.ocr, embedding: config.models.embedding } }),
  process_workspace: createProcessingHandler(pool, orchestrator),
  plan_workspace: createPlanHandler(orchestrator),
  transcribe_recording: createTranscriptionHandler({
    pool,
    storage,
    llm,
    transcriber,
    embeddingModel: config.models.embedding,
    requestProcessing: (userId, workspaceId) => processing.requestProcessing(userId, workspaceId),
  }),
};
await registerWorkers(boss, jobs, handlers);
await registerAgentRetryWorker(boss, pool, jobs, orchestrator);
await boss.work<{ paths: string[] }>(STORAGE_CLEANUP_QUEUE, async ([job]) => {
  if (job) await storage.remove(job.data.paths);
});
console.log('[worker] started; waiting for jobs');

// NFR-8: settle jobs whose last attempt was cut off by a restart (see settleAbandonedJobs).
const settle = () => settleAbandonedJobs(pool, jobs, handlers).catch((err) => console.error('[worker] settling interrupted jobs failed', (err as Error).message));
await settle();
const settleTimer = setInterval(settle, 60_000);

async function shutdown(signal: string): Promise<void> {
  console.log(`[worker] ${signal} received, stopping`);
  clearInterval(settleTimer);
  // Running jobs get a short time to finish; anything unfinished is retried by the next worker.
  await boss.stop({ graceful: true, timeout: 10_000 }).catch(() => undefined);
  await pool.end().catch(() => undefined);
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
