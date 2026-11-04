import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from './migrator';
import { STUDENT_TABLES } from './schema';

/**
 * Behaviour of the schema on a throw-away local database: Row Level Security
 * (NFR-15), ownership consistency (FR-5), cascading deletes (FR-6, FR-10),
 * match_chunks, and the job queue. Runs only when TEST_DATABASE_URL points at a
 * local PostgreSQL with pgvector (it creates and drops its own database).
 */
const adminUrl = process.env.TEST_DATABASE_URL;
const isLocal = adminUrl ? ['localhost', '127.0.0.1'].includes(new URL(adminUrl).hostname) : false;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';

function vec(hot: number): string {
  const v = new Array(1536).fill(0);
  v[hot] = 1;
  return `[${v.join(',')}]`;
}

describe.skipIf(!isLocal)('database schema (local PostgreSQL)', () => {
  const dbName = `muaeen_test_${process.pid}`;
  let db: pg.Client;
  let dbUrl: string;

  /** Runs `fn` as the Supabase `authenticated` role for the given user, inside a rolled-back transaction. */
  async function asUser<T>(userId: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
    await db.query('begin');
    try {
      await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
      await db.query('set local role authenticated');
      return await fn(db);
    } finally {
      await db.query('rollback');
    }
  }

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`drop database if exists ${dbName}`);
    await admin.query(`create database ${dbName}`);
    await admin.end();

    const url = new URL(adminUrl!);
    url.pathname = `/${dbName}`;
    dbUrl = url.toString();
    db = new pg.Client({ connectionString: dbUrl });
    await db.connect();
    await db.query(readFileSync(path.join(root, 'supabase/local/supabase-shim.sql'), 'utf8'));
    await migrate(db, path.join(root, 'supabase/migrations'), () => undefined);

    // Two students register; the trigger creates their users rows.
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, 'a@example.edu', '{"full_name":"Student A"}'), ($2, 'b@example.edu', '{}')`, [A, B]);
    for (const [user, title] of [[A, 'الفقه ١'], [B, 'أصول الفقه']] as const) {
      const ws = await db.query<{ id: string }>(`insert into workspaces (user_id, course_title) values ($1, $2) returning id`, [user, title]);
      const w = ws.rows[0]!.id;
      await db.query(`insert into study_configs (workspace_id, user_id) values ($1, $2)`, [w, user]);
      const topic = await db.query<{ id: string }>(`insert into topics (user_id, workspace_id, title) values ($1, $2, 'الطهارة') returning id`, [user, w]);
      const doc = await db.query<{ id: string }>(
        `insert into documents (user_id, workspace_id, file_name, file_type, storage_path) values ($1, $2, 'notes.pdf', 'pdf', $3) returning id`,
        [user, w, `${user}/${w}/notes.pdf`],
      );
      for (const [i, hot] of [[0, 0], [1, 1], [2, 2]] as const) {
        await db.query(
          `insert into chunks (user_id, workspace_id, document_id, topic_id, position, content, location, embedding)
           values ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [user, w, doc.rows[0]!.id, i === 2 ? null : topic.rows[0]!.id, i, `chunk ${i}`, { kind: 'page', value: i + 1 }, vec(hot)],
        );
      }
      await db.query(`insert into chat_messages (user_id, workspace_id, role, content) values ($1, $2, 'student', '[]')`, [user, w]);
    }
  });

  afterAll(async () => {
    await db?.end();
    if (!isLocal) return;
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`drop database if exists ${dbName}`);
    await admin.end();
  });

  it('creates a users row when a student registers', async () => {
    const r = await db.query(`select id, email, display_name from users order by email`);
    expect(r.rows).toEqual([
      { id: A, email: 'a@example.edu', display_name: 'Student A' },
      { id: B, email: 'b@example.edu', display_name: null },
    ]);
  });

  it('RLS shows a student only their own rows (NFR-15)', async () => {
    await asUser(A, async (c) => {
      expect((await c.query('select user_id from workspaces')).rows).toEqual([{ user_id: A }]);
      expect((await c.query('select count(*)::int as n from chunks')).rows[0].n).toBe(3);
      expect((await c.query('select id from users')).rows).toEqual([{ id: A }]);
      expect((await c.query(`select count(*)::int as n from chunks where user_id = $1`, [B])).rows[0].n).toBe(0);
    });
  });

  it('RLS refuses writing a row owned by another student', async () => {
    await expect(
      asUser(A, (c) => c.query(`insert into workspaces (user_id, course_title) values ($1, 'x')`, [B])),
    ).rejects.toThrow(/row-level security/);
  });

  it("refuses a row in one student's workspace carrying another student's id (FR-5)", async () => {
    const wa = (await db.query<{ id: string }>(`select id from workspaces where user_id = $1`, [A])).rows[0]!.id;
    await expect(
      db.query(`insert into documents (user_id, workspace_id, file_name, file_type, storage_path) values ($1, $2, 'x.pdf', 'pdf', 'x')`, [B, wa]),
    ).rejects.toThrow(/foreign key/);
  });

  it('refuses a live recording without the lecturer-permission confirmation (FR-21)', async () => {
    const wa = (await db.query<{ id: string }>(`select id from workspaces where user_id = $1`, [A])).rows[0]!.id;
    await expect(
      db.query(`insert into recordings (user_id, workspace_id, file_name, mode) values ($1, $2, 'lecture', 'live')`, [A, wa]),
    ).rejects.toThrow(/check constraint/);
  });

  it('match_chunks ranks by similarity, honours the topic scope and the owner', async () => {
    const wa = (await db.query<{ id: string }>(`select id from workspaces where user_id = $1`, [A])).rows[0]!.id;
    const topic = (await db.query<{ id: string }>(`select id from topics where workspace_id = $1`, [wa])).rows[0]!.id;

    const all = await db.query(`select content, similarity from match_chunks($1, $2, $3, 5)`, [wa, A, vec(2)]);
    expect(all.rows.map((r) => r.content)).toEqual(['chunk 2', 'chunk 0', 'chunk 1']);
    expect(all.rows[0].similarity).toBeCloseTo(1);

    const scoped = await db.query(`select content from match_chunks($1, $2, $3, 5, $4)`, [wa, A, vec(2), topic]);
    expect(scoped.rows.map((r) => r.content).sort()).toEqual(['chunk 0', 'chunk 1']);

    const wrongOwner = await db.query(`select 1 from match_chunks($1, $2, $3, 5)`, [wa, B, vec(0)]);
    expect(wrongOwner.rowCount).toBe(0);
  });

  it('keeps the Quran text read-only for API roles', async () => {
    await expect(
      asUser(A, (c) => c.query(`insert into quran_verses values (1, 1, 'x', 'x')`)),
    ).rejects.toThrow(/permission denied/);
  });

  it('the job queue schema works with pg-boss', async () => {
    const boss = new PgBoss({ connectionString: dbUrl, schema: 'pgboss', migrate: false, schedule: false, supervise: false });
    await boss.start();
    await boss.createQueue('smoke');
    const id = await boss.send('smoke', { ok: true });
    const [job] = await boss.fetch<{ ok: boolean }>('smoke');
    expect(job?.id).toBe(id);
    expect(job?.data).toEqual({ ok: true });
    await boss.stop({ graceful: false });
  });

  it('deleting a workspace removes everything in it (FR-10)', async () => {
    const wb = (await db.query<{ id: string }>(`select id from workspaces where user_id = $1`, [B])).rows[0]!.id;
    await db.query(`delete from workspaces where id = $1`, [wb]);
    for (const t of STUDENT_TABLES) {
      const r = await db.query(`select count(*)::int as n from ${t} where user_id = $1`, [B]);
      expect(r.rows[0].n, t).toBe(0);
    }
  });

  it('deleting the account removes the student and all their data (FR-6)', async () => {
    await db.query(`delete from auth.users where id = $1`, [A]);
    expect((await db.query(`select count(*)::int as n from users where id = $1`, [A])).rows[0].n).toBe(0);
    for (const t of STUDENT_TABLES) {
      const r = await db.query(`select count(*)::int as n from ${t} where user_id = $1`, [A]);
      expect(r.rows[0].n, t).toBe(0);
    }
  });
});
