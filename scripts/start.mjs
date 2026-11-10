// One build, two processes (Arch §11). `npm start` runs:
//   APP_ROLE unset or "api" → the API (pages, REST, live streams)
//   APP_ROLE=worker         → the worker (uploads, transcription, agents)
//   APP_ROLE=all            → both in the same container, for a single-app deployment
// If one of the two stops under APP_ROLE=all, the other is stopped too, so the
// host restarts the app with both running again. Unfinished jobs are kept in the
// database and resume when the worker is back (NFR-8).
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const role = process.env.APP_ROLE ?? 'api';
const roles = role === 'all' ? ['api', 'worker'] : role === 'worker' ? ['worker'] : ['api'];

// Node is started directly (not through npm) so a stop signal reaches the program itself.
const serverDir = fileURLToPath(new URL('../server/', import.meta.url));
const children = roles.map((r) => spawn(process.execPath, [`dist/${r}.js`], { cwd: serverDir, stdio: 'inherit' }));

let stopping = false;
const stopAll = (signal) => {
  stopping = true;
  for (const c of children) if (c.exitCode === null && c.signalCode === null) c.kill(signal);
};
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stopAll(signal));

let exitCode = 0;
let running = children.length;
for (const [i, child] of children.entries()) {
  child.on('exit', (code, signal) => {
    if (!stopping) {
      console.error(`[start] ${roles[i]} stopped (${signal ?? `code ${code}`}); stopping the rest`);
      exitCode = code || 1;
      stopAll('SIGTERM');
    }
    if (--running === 0) process.exit(exitCode);
  });
}
