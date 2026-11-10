// One build, two processes (Arch §11): `npm start` runs the API, or the worker
// when APP_ROLE=worker. Hosts that always run `npm start` (Dokploy, Railway,
// Nixpacks) can then run the worker as a second app with only a variable set.
import { spawn } from 'node:child_process';

const role = process.env.APP_ROLE === 'worker' ? 'worker' : 'api';
const child = spawn('npm', ['run', `start:${role}`, '-w', 'server'], { stdio: 'inherit', shell: process.platform === 'win32' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
