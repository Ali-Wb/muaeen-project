import { loadConfigOrExit } from './config';

/**
 * Worker process (background jobs): job queue, ingestion, batch transcription,
 * agent orchestrator and batch agents (Arch §3, §11). It shares the server code
 * with the API process but never receives HTTP requests; the two processes
 * communicate only through the job queue in PostgreSQL (DECISIONS.md D8).
 *
 * The job queue is connected in a later step. Until then the worker validates
 * its configuration and stays idle so that `npm run dev` runs all three processes.
 */
loadConfigOrExit('worker');
console.log('[worker] started; waiting for jobs');

const idle = setInterval(() => undefined, 60_000);

function shutdown(signal: string): void {
  console.log(`[worker] ${signal} received, stopping`);
  clearInterval(idle);
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
