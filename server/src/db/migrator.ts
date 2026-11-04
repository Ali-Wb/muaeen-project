import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Client } from 'pg';

export interface MigrationFile {
  name: string;
  sql: string;
  checksum: string;
  /** Files starting with `-- migrate:no-transaction` manage their own transaction. */
  ownTransaction: boolean;
}

export function readMigrations(dir: string): MigrationFile[] {
  return readdirSync(dir)
    .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f))
    .sort()
    .map((name) => {
      const sql = readFileSync(path.join(dir, name), 'utf8');
      return {
        name,
        sql,
        checksum: createHash('sha256').update(sql).digest('hex'),
        ownTransaction: sql.startsWith('-- migrate:no-transaction'),
      };
    });
}

/**
 * Applies every migration in `dir` that has not been applied yet, in file-name
 * order, each in its own transaction. Refuses to continue if an applied file
 * was edited afterwards: published migrations are never changed, a new file is
 * added instead.
 */
export async function migrate(client: Client, dir: string, log: (line: string) => void = console.log): Promise<string[]> {
  // One migrator at a time.
  await client.query('select pg_advisory_lock(hashtext($1))', ['muaeen.migrations']);
  try {
    await client.query(`
      create table if not exists public.schema_migrations (
        name text primary key,
        checksum text not null,
        applied_at timestamptz not null default now()
      );
      alter table public.schema_migrations enable row level security;
    `);
    const applied = new Map(
      (await client.query<{ name: string; checksum: string }>('select name, checksum from public.schema_migrations')).rows.map(
        (r) => [r.name, r.checksum],
      ),
    );

    const done: string[] = [];
    for (const file of readMigrations(dir)) {
      const previous = applied.get(file.name);
      if (previous !== undefined) {
        if (previous !== file.checksum) {
          throw new Error(`${file.name} was changed after it was applied. Add a new migration instead of editing it.`);
        }
        continue;
      }
      log(`applying ${file.name}`);
      if (file.ownTransaction) {
        await client.query(file.sql);
        await client.query('insert into public.schema_migrations (name, checksum) values ($1, $2)', [file.name, file.checksum]);
      } else {
        await client.query('begin');
        try {
          await client.query(file.sql);
          await client.query('insert into public.schema_migrations (name, checksum) values ($1, $2)', [file.name, file.checksum]);
          await client.query('commit');
        } catch (err) {
          await client.query('rollback');
          throw new Error(`${file.name} failed: ${(err as Error).message}`, { cause: err });
        }
      }
      done.push(file.name);
    }
    return done;
  } finally {
    await client.query('select pg_advisory_unlock(hashtext($1))', ['muaeen.migrations']);
  }
}
