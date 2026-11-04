import { existsSync } from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import type { TokenVerifier } from '../../adapters/supabaseAuth';
import type { UserService } from '../../services/userService';
import { getHealth } from '../controllers/healthController';
import { meController } from '../controllers/meController';
import { requireAuth } from '../middleware/auth';
import { apiNotFound, errorHandler } from '../middleware/errors';

export interface AppDependencies {
  verifier: TokenVerifier;
  users: UserService;
}

export interface AppOptions {
  /** Folder with the built client (client/dist). When present, the API also serves the single-page app. */
  clientDistDir?: string;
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

  const api = express.Router();
  api.use(express.json({ limit: '1mb' }));

  // Public
  api.get('/health', getHealth);

  // Everything below requires a signed-in student.
  api.use(requireAuth(deps.verifier, deps.users));
  const me = meController(deps.users);
  api.get('/me', me.get);
  api.patch('/me', me.update);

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
