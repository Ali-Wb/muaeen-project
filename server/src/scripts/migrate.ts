import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadEnvFile } from '../config';
import { migrate } from '../db/migrator';

/** npm run db:migrate — applies supabase/migrations to DATABASE_URL. */
const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../supabase/migrations');

loadEnvFile();
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('[db:migrate] DATABASE_URL is missing. Set it in .env (SETUP.md §1.3).');
  process.exit(1);
}

const client = new pg.Client({ connectionString });
try {
  await client.connect();
  const applied = await migrate(client, MIGRATIONS_DIR, (line) => console.log(`[db:migrate] ${line}`));
  console.log(applied.length ? `[db:migrate] applied ${applied.length} migration(s)` : '[db:migrate] database is up to date');
} catch (err) {
  console.error(`[db:migrate] ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
