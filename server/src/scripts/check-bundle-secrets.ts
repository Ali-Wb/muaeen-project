import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from '../config';

/**
 * npm run check:secrets — NFR-17: fails if the value of any server secret in
 * the environment appears anywhere in the built client (client/dist). Run after
 * `npm run build`.
 */
const SECRETS = ['SUPABASE_SERVICE_ROLE_KEY', 'DATABASE_URL', 'OPENROUTER_API_KEY', 'YOUTUBE_API_KEY', 'TAVILY_API_KEY', 'DEEPGRAM_API_KEY'];
const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../client/dist');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

loadEnvFile();
let all: string[];
try {
  all = files(DIST);
} catch {
  console.error('[check:secrets] client/dist not found. Run npm run build first.');
  process.exit(1);
}
const contents = all.map((f) => ({ f, text: readFileSync(f, 'latin1') }));

let leaks = 0;
for (const name of SECRETS) {
  const value = process.env[name];
  if (!value) {
    console.log(`skip  ${name} (not set)`);
    continue;
  }
  const hits = contents.filter((c) => c.text.includes(value)).map((c) => path.relative(DIST, c.f));
  if (hits.length) {
    leaks++;
    console.log(`LEAK  ${name} found in ${hits.join(', ')}`);
  } else console.log(`ok    ${name} not in the client bundle`);
}
console.log(leaks ? `\n${leaks} secret(s) leaked into the client bundle` : `\nchecked ${all.length} built files: no server secret found`);
process.exitCode = leaks ? 1 : 0;
