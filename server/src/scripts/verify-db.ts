import pg from 'pg';
import { loadEnvFile } from '../config';
import { EXPECTED_TABLES, STORAGE_BUCKET, STUDENT_TABLES } from '../db/schema';

/**
 * npm run db:verify — read-only check that the database matches the migrations:
 * every table exists, student tables have RLS with an owner policy, and the
 * vector index, match_chunks, the Storage bucket and the job queue are present.
 */
loadEnvFile();
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('[db:verify] DATABASE_URL is missing. Set it in .env (SETUP.md §1.3).');
  process.exit(1);
}

const client = new pg.Client({ connectionString });
const failures: string[] = [];
const check = (ok: boolean, label: string) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

try {
  await client.connect();
  const tables = await client.query<{ name: string; rls: boolean; policies: number }>(`
    select c.relname as name, c.relrowsecurity as rls,
           (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'`);
  const byName = new Map(tables.rows.map((r) => [r.name, r]));

  for (const name of EXPECTED_TABLES) {
    const t = byName.get(name);
    check(Boolean(t), `table public.${name} exists`);
    if (t) check(t.rls && t.policies > 0, `table public.${name} has RLS enabled with a policy`);
  }

  const userIdColumns = await client.query<{ table_name: string }>(
    `select table_name from information_schema.columns where table_schema = 'public' and column_name = 'user_id'`,
  );
  const withUserId = new Set(userIdColumns.rows.map((r) => r.table_name));
  for (const name of STUDENT_TABLES) check(withUserId.has(name), `table public.${name} has a user_id column`);

  const vectorIndex = await client.query(
    `select 1 from pg_indexes where schemaname = 'public' and tablename = 'chunks' and indexdef ilike '%using hnsw%'`,
  );
  check(vectorIndex.rowCount === 1, 'HNSW index on chunks.embedding');

  const fn = await client.query(`select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'match_chunks'`);
  check(fn.rowCount === 1, 'function public.match_chunks');

  // `public` exists once the Storage service has migrated its schema (always on hosted Supabase).
  const bucket = await client.query<{ is_public: boolean | null }>(
    `select (to_jsonb(b) ->> 'public')::boolean as is_public from storage.buckets b where id = $1`,
    [STORAGE_BUCKET],
  );
  check(bucket.rowCount === 1 && bucket.rows[0]?.is_public !== true, `private Storage bucket "${STORAGE_BUCKET}"`);

  const queue = await client.query(`select 1 from information_schema.tables where table_schema = 'pgboss' and table_name = 'version'`);
  check(queue.rowCount === 1, 'job queue schema pgboss');
} catch (err) {
  console.error(`[db:verify] ${(err as Error).message}`);
  failures.push('connection or query error');
} finally {
  await client.end();
}

console.log(failures.length ? `\n${failures.length} check(s) failed` : '\nall checks passed');
process.exitCode = failures.length ? 1 : 0;
