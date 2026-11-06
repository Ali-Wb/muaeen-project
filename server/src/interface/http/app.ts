import { existsSync } from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import type { TokenVerifier } from '../../adapters/supabaseAuth';
import type { FileStorage } from '../../adapters/storage';
import type { RunnableKind } from '../../jobs/definitions';
import type { JobStore } from '../../jobs/jobStore';
import type { ProcessingService } from '../../services/orchestrator/processingService';
import type { StudyService } from '../../services/studyService';
import type { OnDemandService } from '../../services/onDemandService';
import type { MaterialService } from '../../services/materials/materialService';
import type { TranscriptService } from '../../services/transcription/transcriptService';
import type { PracticeService } from '../../services/practice/practiceService';
import type { UserService } from '../../services/userService';
import type { WorkspaceService } from '../../services/workspaceService';
import { getHealth } from '../controllers/healthController';
import { jobRoutes, workspaceJobsRoute } from '../controllers/jobsController';
import { agentRetryRoute, sessionRoutes, workspaceProcessRoute } from '../controllers/processingController';
import { topicRoutes, workspaceStudyRoutes } from '../controllers/studyController';
import { topicOnDemandRoutes, workspaceOnDemandRoutes, writingRoutes } from '../controllers/onDemandController';
import { materialRoutes } from '../controllers/materialsController';
import { exportRoutes } from '../controllers/exportController';
import { transcriptRoutes } from '../controllers/transcriptController';
import { quizRoutes, topicPracticeRoutes } from '../controllers/practiceController';
import { deleteMeHandler, meController } from '../controllers/meController';
import type { AccountAdmin } from '../../adapters/supabaseAuth';
import { workspaceRoutes } from '../controllers/workspacesController';
import { requireAuth } from '../middleware/auth';
import { apiNotFound, errorHandler } from '../middleware/errors';
import { limitRate } from '../middleware/rateLimit';
import type { RateLimitService } from '../../services/limits/rateLimitService';

export interface AppDependencies {
  verifier: TokenVerifier;
  users: UserService;
  /** The rest are optional so tests can build only the part they exercise. */
  workspaces?: WorkspaceService;
  materials?: MaterialService;
  jobs?: JobStore;
  storage?: Pick<FileStorage, 'remove'>;
  maxUploadBytes?: number;
  enqueue?(input: { userId: string; workspaceId: string; kind: RunnableKind; subjectId: string | null }): Promise<string>;
  cleanupLater?(paths: string[]): Promise<void>;
  processing?: ProcessingService;
  study?: StudyService;
  onDemand?: OnDemandService;
  rateLimits?: RateLimitService;
  transcripts?: TranscriptService;
  practice?: PracticeService;
  /** FR-6: deleting the Supabase Auth user. */
  accountAdmin?: AccountAdmin;
}

export interface AppOptions {
  /** Folder with the built client (client/dist). When present, the API also serves the single-page app. */
  clientDistDir?: string;
  /** NFR-13: behind the hosting proxy, a plain-HTTP request is redirected to HTTPS and browsers are told to keep using it. */
  requireHttps?: boolean;
}

/**
 * Builds the Express app for the API process.
 * Stateless (NFR-34): no session store, nothing per user kept in memory; identity
 * comes from the Supabase token sent with each request (requireAuth, FR-3).
 */
export function createApp(deps: AppDependencies, options: AppOptions = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Railway terminates HTTPS in front of the app (NFR-13).
  if (options.requireHttps) {
    app.use((req, res, next) => {
      if (req.secure) {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000');
        return next();
      }
      res.redirect(308, `https://${req.get('host') ?? ''}${req.originalUrl}`);
    });
  }

  const api = express.Router();
  api.use(express.json({ limit: '1mb' }));

  // Public
  api.get('/health', getHealth);

  // Everything below requires a signed-in student.
  api.use(requireAuth(deps.verifier, deps.users));
  if (deps.rateLimits) {
    // Arch §5.1: costly actions are limited per student (AI answers, uploads, starting a build).
    api.post(['/workspaces/:id/explain', '/workspaces/:id/chat', '/writing/:id/attempts'], limitRate(deps.rateLimits, 'ai'));
    api.post(['/workspaces/:id/documents', '/workspaces/:id/recordings'], limitRate(deps.rateLimits, 'upload'));
    api.post(['/workspaces/:id/process', '/workspaces/:id/plan', '/jobs/:id/retry'], limitRate(deps.rateLimits, 'build'));
  }
  const me = meController(deps.users);
  api.get('/me', me.get);
  api.patch('/me', me.update);
  if (deps.accountAdmin && deps.storage) {
    api.delete('/me', deleteMeHandler(deps.users, { admin: deps.accountAdmin, storage: deps.storage, cleanupLater: deps.cleanupLater ?? (async () => undefined) }));
  }

  const cleanupLater = deps.cleanupLater ?? (async () => undefined);
  if (deps.workspaces && deps.storage) {
    api.use('/workspaces', workspaceRoutes({ workspaces: deps.workspaces, storage: deps.storage, cleanupLater }));
  }
  if (deps.materials && deps.storage && deps.enqueue && deps.maxUploadBytes !== undefined) {
    const maxUploadBytes = deps.maxUploadBytes;
    // G10: the configured upload limit (MAX_UPLOAD_MB), shown before uploading.
    api.get('/limits', (_req, res) => {
      res.json({ maxUploadMb: Math.round(maxUploadBytes / (1024 * 1024)) });
    });
    api.use('/workspaces/:id', materialRoutes({ materials: deps.materials, storage: deps.storage, maxUploadBytes, enqueue: deps.enqueue, cleanupLater }));
  }
  if (deps.jobs && deps.materials) {
    api.use('/workspaces/:id', workspaceJobsRoute(deps.jobs, deps.materials.ownsWorkspace));
    api.use('/jobs', jobRoutes(deps.jobs));
  }
  if (deps.study) {
    api.use('/workspaces/:id', workspaceStudyRoutes(deps.study));
    api.use('/topics', topicRoutes(deps.study));
  }
  if (deps.onDemand) {
    api.use('/workspaces/:id', workspaceOnDemandRoutes(deps.onDemand));
    api.use('/topics', topicOnDemandRoutes(deps.onDemand));
    api.use('/writing', writingRoutes(deps.onDemand));
  }
  if (deps.transcripts) api.use('/recordings', transcriptRoutes(deps.transcripts));
  if (deps.practice) {
    api.use('/topics', topicPracticeRoutes(deps.practice));
    api.use('/quizzes', quizRoutes(deps.practice));
  }
  if (deps.processing) {
    api.use('/workspaces/:id', workspaceProcessRoute(deps.processing));
    api.use('/jobs', agentRetryRoute(deps.processing));
    api.use('/sessions', sessionRoutes(deps.processing));
    if (deps.workspaces) api.use('/workspaces/:id', exportRoutes({ workspaces: deps.workspaces, processing: deps.processing }));
  }

  api.use(apiNotFound);
  app.use('/api', api);

  const dist = options.clientDistDir;
  if (dist && existsSync(path.join(dist, 'index.html'))) {
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    // Single-page app: every non-API route returns index.html; React Router takes over.
    app.get(/^(?!\/api(\/|$)).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  app.use(errorHandler);
  return app;
}

/** Locates client/dist whether the API runs from the repository root or from server/. */
export function findClientDist(): string | undefined {
  return [path.resolve(process.cwd(), 'client/dist'), path.resolve(process.cwd(), '../client/dist')].find((dir) =>
    existsSync(path.join(dir, 'index.html')),
  );
}
