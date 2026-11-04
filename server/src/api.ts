import { createServer } from 'node:http';
import { createSupabaseTokenVerifier } from './adapters/supabaseAuth';
import { loadConfigOrExit } from './config';
import { createPool } from './db/pool';
import { createApp, findClientDist } from './interface/http/app';
import { attachStreamingGateway } from './interface/streaming/gateway';
import { createUserService } from './services/userService';

/**
 * API process (web service): serves the built client, the REST API, Server-Sent
 * Events and WebSocket, and runs on-demand agents. Long work goes to the worker
 * through the job queue (NFR-8).
 */
const config = loadConfigOrExit('api');
const pool = createPool(config.databaseUrl);
const clientDistDir = findClientDist();
const app = createApp(
  {
    verifier: createSupabaseTokenVerifier(config.supabase.url, config.supabase.serviceRoleKey),
    users: createUserService(pool),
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
  server.close(() => void pool.end().finally(() => process.exit(0)));
  setTimeout(() => process.exit(0), 5_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
