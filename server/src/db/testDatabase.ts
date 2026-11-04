import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { migrate } from './migrator';

/**
 * Throw-away databases for integration tests. TEST_DATABASE_URL must point at
 * a LOCAL PostgreSQL with pgvector (an admin connection); each test file gets
 * its own new database with the Supabase shim and all migrations applied.
 */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
export const hasLocalTestDatabase = TEST_DATABASE_URL
  ? ['localhost', '127.0.0.1'].includes(new URL(TEST_DATABASE_URL).hostname)
  : false;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export interface TestDatabase {
  url: string;
  client: pg.Client;
  drop(): Promise<void>;
}

export async function createTestDatabase(name: string): Promise<TestDatabase> {
  if (!hasLocalTestDatabase) throw new Error('TEST_DATABASE_URL must point at localhost');
  const dbName = `muaeen_test_${name}_${process.pid}`;
  const admin = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await admin.connect();
  await admin.query(`drop database if exists ${dbName}`);
  await admin.query(`create database ${dbName}`);
  await admin.end();

  const url = new URL(TEST_DATABASE_URL!);
  url.pathname = `/${dbName}`;
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  // The real Supabase image already has auth/storage; the shim is only for a plain PostgreSQL.
  const hasAuth = (await client.query(`select 1 from pg_namespace where nspname = 'auth'`)).rowCount === 1;
  if (!hasAuth) await client.query(readFileSync(path.join(ROOT, 'supabase/local/supabase-shim.sql'), 'utf8'));
  await migrate(client, path.join(ROOT, 'supabase/migrations'), () => undefined);

  return {
    url: url.toString(),
    client,
    async drop() {
      await client.end();
      const a = new pg.Client({ connectionString: TEST_DATABASE_URL });
      await a.connect();
      await a.query(`drop database if exists ${dbName}`);
      await a.end();
    },
  };
}
