import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, hasLocalTestDatabase, type TestDatabase } from '../src/db/testDatabase';
import { createMaterialService } from '../src/services/materials/materialService';
import { createUserService } from '../src/services/userService';

/**
 * FR-19: removing a file removes everything derived from it, while the
 * student's own history (attempts, completion) is kept (G5).
 */
const A = { id: '00000000-0000-4000-8000-0000000000a1', email: 'a@example.edu' };

describe.skipIf(!hasLocalTestDatabase)('removing a file (FR-19)', () => {
  let db: TestDatabase;
  let pool: pg.Pool;
  const ids: Record<string, string> = {};
  const one = async (sql: string, params: unknown[]) => (await pool.query<{ id: string }>(sql, params)).rows[0]!.id;
  const count = async (sql: string, params: unknown[]) => (await pool.query<{ n: number }>(sql, params)).rows[0]!.n;

  beforeAll(async () => {
    db = await createTestDatabase('removal');
    await db.client.query(`insert into auth.users (id, email) values ($1, $2)`, [A.id, A.email]);
    pool = new pg.Pool({ connectionString: db.url });
    await createUserService(pool).ensure(A.id, A.email);
    const u = A.id;
    ids.ws = await one(`insert into public.workspaces (user_id, course_title) values ($1, 'C') returning id`, [u]);
    await pool.query(`insert into public.study_configs (workspace_id, user_id, updated_at) values ($1, $2, now() - interval '1 day')`, [ids.ws, u]);
    ids.docA = await one(`insert into public.documents (user_id, workspace_id, file_name, file_type, storage_path) values ($1, $2, 'a.pdf', 'pdf', 'u/a.pdf') returning id`, [u, ids.ws]);
    ids.docB = await one(`insert into public.documents (user_id, workspace_id, file_name, file_type, storage_path) values ($1, $2, 'b.pdf', 'pdf', 'u/b.pdf') returning id`, [u, ids.ws]);
    const topic = (title: string, parent: string | null) => one(`insert into public.topics (user_id, workspace_id, parent_id, title, content_hash, summary_en) values ($1, $2, $3, $4, 'h', '[]') returning id`, [u, ids.ws, parent, title]);
    ids.chapter1 = await topic('Chapter 1', null);
    ids.t1 = await topic('Only from A, with an attempted quiz', ids.chapter1);
    ids.chapter3 = await topic('Chapter 3', null);
    ids.t3 = await topic('Only from A, no history', ids.chapter3);
    ids.t2 = await topic('From A and B', null);
    await pool.query(`update public.topics set content_hash = null where id in ($1, $2)`, [ids.chapter1, ids.chapter3]);
    const chunk = (doc: string, t: string, pos: number) => pool.query(`insert into public.chunks (user_id, workspace_id, document_id, topic_id, position, content, location) values ($1, $2, $3, $4, $5, $6, '{"kind":"page","value":1}')`, [u, ids.ws, doc, t, pos, `text ${pos}`]);
    await chunk(ids.docA, ids.t1, 0);
    await chunk(ids.docA, ids.t3, 1);
    await chunk(ids.docA, ids.t2, 2);
    await chunk(ids.docB, ids.t2, 3);
    for (const t of [ids.t1, ids.t3]) {
      await pool.query(`insert into public.glossary_terms (user_id, workspace_id, topic_id, term, source_location) values ($1, $2, $3, 'مصطلح', $4)`, [u, ids.ws, t, JSON.stringify({ documentId: ids.docA })]);
      await pool.query(`insert into public.resources (user_id, workspace_id, topic_id, kind, title, url, language, provider) values ($1, $2, $3, 'video', 'v', 'https://x', 'en', 'youtube')`, [u, ids.ws, t]);
    }
    await pool.query(`insert into public.glossary_terms (user_id, workspace_id, topic_id, term, source_location) values ($1, $2, $3, 'من أ', $4), ($1, $2, $3, 'من ب', $5)`, [u, ids.ws, ids.t2, JSON.stringify({ documentId: ids.docA }), JSON.stringify({ documentId: ids.docB })]);
    await pool.query(`insert into public.glossary_terms (user_id, workspace_id, topic_id, term, is_manual) values ($1, $2, $3, 'يدوي', true)`, [u, ids.ws, ids.t3]);
    await pool.query(`delete from public.glossary_terms where topic_id = $1 and is_manual`, [ids.t3]); // t3 has no history at all
    ids.quizUsed = await one(`insert into public.quizzes (user_id, workspace_id, topic_id, depth) values ($1, $2, $3, 'standard') returning id`, [u, ids.ws, ids.t1]);
    await pool.query(`insert into public.quiz_attempts (user_id, workspace_id, quiz_id, score, answers) values ($1, $2, $3, 1, '[]')`, [u, ids.ws, ids.quizUsed]);
    ids.quizUnused = await one(`insert into public.quizzes (user_id, workspace_id, topic_id, depth) values ($1, $2, $3, 'standard') returning id`, [u, ids.ws, ids.t1]);
    await pool.query(`insert into public.quizzes (user_id, workspace_id, topic_id, depth) values ($1, $2, $3, 'standard')`, [u, ids.ws, ids.t3]);
  });
  afterAll(async () => {
    await pool?.end();
    await db?.drop();
  });

  it('removes what came from the file and keeps the student history', async () => {
    const materials = createMaterialService(pool, { upload: async () => undefined, download: async () => Buffer.alloc(0), signedUrl: async () => '', remove: async () => undefined });
    expect(await materials.remove(A.id, ids.ws!, 'document', ids.docA!)).toBe('u/a.pdf');
    const t = async (id: string) => (await pool.query(`select content_hash, summary_en from public.topics where id = $1`, [id])).rows[0];
    // A topic whose only material was the file: generated content gone, kept for the attempted quiz, hidden (no content).
    expect(await t(ids.t1!)).toEqual({ content_hash: null, summary_en: null });
    expect(await count(`select count(*)::int as n from public.glossary_terms where topic_id = $1`, [ids.t1])).toBe(0);
    expect(await count(`select count(*)::int as n from public.resources where topic_id = $1`, [ids.t1])).toBe(0);
    expect(await count(`select count(*)::int as n from public.quizzes where id = $1`, [ids.quizUnused])).toBe(0);
    expect(await count(`select count(*)::int as n from public.quiz_attempts where quiz_id = $1`, [ids.quizUsed])).toBe(1);
    expect(await count(`select count(*)::int as n from public.topics where id = $1`, [ids.chapter1])).toBe(1); // its topic is kept
    // A topic with no history is deleted, and its chapter with it.
    expect(await count(`select count(*)::int as n from public.topics where id in ($1, $2)`, [ids.t3, ids.chapter3])).toBe(0);
    // A topic with material from both files keeps its content, re-hashed for the next build; only A's term goes.
    expect((await t(ids.t2!)).content_hash).not.toBeNull();
    expect((await t(ids.t2!)).content_hash).not.toBe('h');
    expect((await pool.query(`select term from public.glossary_terms where topic_id = $1 order by term`, [ids.t2])).rows.map((r) => r.term)).toEqual(['من ب']);
    // The plan is offered for regeneration (FR-56).
    expect((await pool.query(`select updated_at > now() - interval '1 minute' as fresh from public.study_configs where workspace_id = $1`, [ids.ws])).rows[0].fresh).toBe(true);
    expect(await materials.remove(A.id, ids.ws!, 'document', ids.docA!)).toBeNull();
  });
});
