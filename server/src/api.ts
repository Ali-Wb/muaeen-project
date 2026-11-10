import { createServer } from 'node:http';
import { createSupabaseStorage } from './adapters/storage';
import { createSupabaseAccountAdmin, createSupabaseTokenVerifier } from './adapters/supabaseAuth';
import { loadConfigOrExit } from './config';
import { createPool } from './db/pool';
import { STORAGE_BUCKET } from './db/schema';
import { createJobStore } from './jobs/jobStore';
import { enqueueAgentRetry, enqueueJob, enqueueStorageCleanup, startQueue } from './jobs/queue';
import { createProcessingService } from './services/orchestrator/processingService';
import { PgQuranRepository } from './guard/quran/quranRepository';
import { createStudyService } from './services/studyService';
import { createOpenRouterAdapter } from './adapters/openrouter';
import type { LLMAdapter } from './adapters/openrouter';
import type { AgentName } from './agents/agent';
import { Simplifier, Tutor, WritingCoachEvaluator } from './agents/onDemandAgents';
import { stubClassifier, stubLlm } from './agents/stubs';
import { ContentIntegrityGuard } from './guard/contentIntegrityGuard';
import { createOnDemandService } from './services/onDemandService';
import { createRetrievalService } from './services/retrieval/retrievalService';
import { createApp, findClientDist } from './interface/http/app';
import { attachStreamingGateway } from './interface/streaming/gateway';
import { createMaterialService } from './services/materials/materialService';
import { createTranscriptService } from './services/transcription/transcriptService';
import { createPracticeService } from './services/practice/practiceService';
import { createUserService } from './services/userService';
import { createDeepgramAdapter } from './adapters/speechToText';
import { setFfmpegPath } from './services/audio/ffmpeg';
import { createLiveService } from './services/live/liveService';
import { liveSocketRoute } from './interface/streaming/liveSocket';
import { createWorkspaceService } from './services/workspaceService';
import { createRateLimitService } from './services/limits/rateLimitService';
import { createLiveTextService } from './services/live/liveText';

/**
 * API process (web service): serves the built client, the REST API, Server-Sent
 * Events and WebSocket, and runs on-demand agents. Long work goes to the worker
 * through the job queue (NFR-8).
 */
const config = loadConfigOrExit('api');
const pool = createPool(config.databaseUrl, 'api');
const storage = createSupabaseStorage(config.supabase.url, config.supabase.serviceRoleKey, STORAGE_BUCKET);
const jobs = createJobStore(pool);
const boss = await startQueue(config.databaseUrl, 'api');
const clientDistDir = findClientDist();

// On-demand agents run in the API process (Arch §3); every answer passes the Integrity Guard.
const llm = createOpenRouterAdapter(config.openRouter);
const quran = new PgQuranRepository(pool);
const guard = new ContentIntegrityGuard(quran, { llm: config.useStubAgents ? stubClassifier : llm, model: config.models.rulingClassifier });
const model = (agent: AgentName): LLMAdapter => (config.useStubAgents ? stubLlm(agent) : llm);
if (config.useStubAgents) console.warn('[api] USE_STUB_AGENTS=true: on-demand agents answer with stub test data, not the models');
const onDemand = createOnDemandService(pool, createRetrievalService(pool, llm, config.models.embedding, config.retrievalMinSimilarity), {
  simplifier: new Simplifier({ llm: model('simplifier'), guard, model: config.models.simplifier }),
  tutor: new Tutor({ llm: model('tutor'), guard, model: config.models.tutor }),
  evaluator: new WritingCoachEvaluator({ llm: model('writing_coach'), guard, model: config.models.writingCoach }),
}, guard, quran);

const verifier = createSupabaseTokenVerifier(config.supabase.url, config.supabase.serviceRoleKey);
const users = createUserService(pool);
setFfmpegPath(config.stt.ffmpegPath); // G14: live audio is decoded by ffmpeg before the speech-to-text stream
const stt = createDeepgramAdapter({ ...config.stt.deepgram, language: config.stt.language });

const app = createApp(
  {
    verifier,
    users,
    accountAdmin: createSupabaseAccountAdmin(config.supabase.url, config.supabase.serviceRoleKey),
    workspaces: createWorkspaceService(pool),
    materials: createMaterialService(pool, storage),
    jobs,
    storage,
    maxUploadBytes: config.maxUploadBytes,
    enqueue: (input) => enqueueJob(boss, jobs, input),
    cleanupLater: (paths) => enqueueStorageCleanup(boss, paths),
    study: createStudyService(pool, quran),
    onDemand,
    transcripts: createTranscriptService(pool, llm, config.models.embedding),
    practice: createPracticeService(pool),
    rateLimits: createRateLimitService(pool, config.studentLimits),
    processing: createProcessingService(pool, jobs, {
      enqueueRun: (input, withJob) => enqueueJob(boss, jobs, { ...input, subjectId: null }, withJob),
      enqueueAgentRetry: (agentJobId) => enqueueAgentRetry(boss, agentJobId),
    }),
  },
  // NFR-13: HTTPS only in deployment (local development is plain http://localhost).
  { clientDistDir, requireHttps: process.env.NODE_ENV === 'production' },
);
const server = createServer(app);
attachStreamingGateway(server, {
  // FR-20, Arch §9.2: live lecture audio.
  '/api/live': liveSocketRoute({
    verifier,
    users,
    liveText: createLiveTextService(stt),
    maxBytes: config.maxUploadBytes,
    live: createLiveService({ pool, storage, enqueue: (input) => enqueueJob(boss, jobs, input) }),
  }),
});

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
