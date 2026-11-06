import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ServiceUnavailableError } from '../src/adapters/errors';
import type { AccountAdmin, TokenVerifier } from '../src/adapters/supabaseAuth';
import { createTestDatabase, hasLocalTestDatabase, type TestDatabase } from '../src/db/testDatabase';
import { createApp } from '../src/interface/http/app';
import { createUserService } from '../src/services/userService';

/**
 * FR-6: deleting an account, confirmed with the email address, deletes the
 * Auth user and with it every row of the student's data, then their files;
 * another student's data is untouched; a failure deletes nothing.
 */
const A = { id: '00000000-0000-4000-8000-0000000000a1', email: 'A@example.edu' };
const B = { id: '00000000-0000-4000-8000-0000000000b2', email: 'b@example.edu' };
const verifier: TokenVerifier = { verify: async (t) => (t === 'token-a' ? A : t === 'token-b' ? B : null) };
const STUDENT_TABLES = ['workspaces', 'study_configs', 'documents', 'recordings', 'topics', 'chunks', 'quizzes', 'questions', 'quiz_attempts', 'study_plans', 'study_sessions', 'glossary_terms', 'chat_messages', 'jobs'];

describe.skipIf(!hasLocalTestDatabase)('account deletion (local PostgreSQL)', () => {
  let db: TestDatabase;
  let pool: pg.Pool;
  const removed: string[][] = [];
  const later: string[][] = [];
  let failAuth = false;
  let storageDown = false;
  const admin: AccountAdmin = {
    async deleteUser(id) {
      if (failAuth) throw new ServiceUnavailableError('supabase-auth', 'down');
      await db.client.query(`delete from auth.users where id = $1`, [id]); // as Supabase does
    },
  };
  const app = () =>
    createApp({
      verifier,
      users: createUserService(pool),
      accountAdmin: admin,
      storage: { remove: async (p) => (storageDown ? Promise.reject(new Error('down')) : void removed.push(p)) },
      cleanupLater: async (p) => void later.push(p),
    });
  const count = async (userId: string) => {
    const out: Record<string, number> = {};
    for (const t of STUDENT_TABLES) out[t] = (await pool.query(`select count(*)::int as n from public.${t} where user_id = $1`, [userId])).rows[0].n;
    return out;
  };
  async function seed(u: { id: string; email: string }) {
    await createUserService(pool).ensure(u.id, u.email);
    const q = async (sql: string, params: unknown[]) => (await pool.query<{ id: string }>(sql, params)).rows[0]?.id as string;
    const ws = await q(`insert into public.workspaces (user_id, course_title) values ($1, 'C') returning id`, [u.id]);
    await pool.query(`insert into public.study_configs (workspace_id, user_id) values ($1, $2)`, [ws, u.id]);
    const doc = await q(`insert into public.documents (user_id, workspace_id, file_name, file_type, storage_path) values ($1, $2, 'a.pdf', 'pdf', $3) returning id`, [u.id, ws, `${u.id}/${ws}/a.pdf`]);
    await pool.query(`insert into public.recordings (user_id, workspace_id, file_name, storage_path, mode) values ($1, $2, 'r.mp3', $3, 'uploaded')`, [u.id, ws, `${u.id}/${ws}/r.mp3`]);
    const topic = await q(`insert into public.topics (user_id, workspace_id, title) values ($1, $2, 'T') returning id`, [u.id, ws]);
    await pool.query(`insert into public.chunks (user_id, workspace_id, document_id, topic_id, position, content, location) values ($1, $2, $3, $4, 0, 'x', '{"kind":"page","value":1}')`, [u.id, ws, doc, topic]);
    const quiz = await q(`insert into public.quizzes (user_id, workspace_id, topic_id, depth) values ($1, $2, $3, 'standard') returning id`, [u.id, ws, topic]);
    await pool.query(`insert into public.questions (user_id, workspace_id, quiz_id, kind, prompt, answer, explanation_ar, explanation_en) values ($1, $2, $3, 'flashcard', '[]', '[]', '[]', '[]')`, [u.id, ws, quiz]);
    await pool.query(`insert into public.quiz_attempts (user_id, workspace_id, quiz_id, score, answers) values ($1, $2, $3, 1, '[]')`, [u.id, ws, quiz]);
    const plan = await q(`insert into public.study_plans (user_id, workspace_id, version, is_current) values ($1, $2, 1, true) returning id`, [u.id, ws]);
    await pool.query(`insert into public.study_sessions (user_id, workspace_id, plan_id, scheduled_date, duration_minutes) values ($1, $2, $3, current_date, 30)`, [u.id, ws, plan]);
    await pool.query(`insert into public.glossary_terms (user_id, workspace_id, term) values ($1, $2, 'مصطلح')`, [u.id, ws]);
    await pool.query(`insert into public.chat_messages (user_id, workspace_id, role, content) values ($1, $2, 'student', '{}')`, [u.id, ws]);
    await pool.query(`insert into public.jobs (user_id, workspace_id, kind) values ($1, $2, 'demo')`, [u.id, ws]);
  }

  beforeAll(async () => {
    db = await createTestDatabase('account');
    await db.client.query(`insert into auth.users (id, email) values ($1, $2), ($3, $4)`, [A.id, A.email, B.id, B.email]);
    pool = new pg.Pool({ connectionString: db.url });
    await seed(A);
    await seed(B);
  });
  afterAll(async () => {
    await pool?.end();
    await db?.drop();
  });

  it('needs the student to type their own email', async () => {
    await request(app()).delete('/api/me').set('Authorization', 'Bearer token-a').send({ email: 'b@example.edu' }).expect(400);
    await request(app()).delete('/api/me').set('Authorization', 'Bearer token-a').send({}).expect(400);
    expect(Object.values(await count(A.id)).every((n) => n > 0)).toBe(true);
  });

  it('a failure at Supabase Auth deletes nothing', async () => {
    failAuth = true;
    const res = await request(app()).delete('/api/me').set('Authorization', 'Bearer token-a').send({ email: 'a@example.edu' }).expect(503);
    expect(res.body.error.code).toBe('service_unavailable');
    failAuth = false;
    expect(Object.values(await count(A.id)).every((n) => n > 0)).toBe(true);
    expect(removed).toEqual([]);
  });

  it('deletes the Auth user, every row of the student and their files; another student keeps everything (FR-6)', async () => {
    const before = await count(B.id);
    await request(app()).delete('/api/me').set('Authorization', 'Bearer token-a').send({ email: 'a@example.edu' }).expect(204);
    expect((await db.client.query(`select count(*)::int as n from auth.users where id = $1`, [A.id])).rows[0].n).toBe(0);
    expect((await pool.query(`select count(*)::int as n from public.users where id = $1`, [A.id])).rows[0].n).toBe(0);
    expect(Object.values(await count(A.id)).every((n) => n === 0)).toBe(true);
    expect(removed.flat().sort()).toEqual([expect.stringMatching(new RegExp(`^${A.id}/.*a\\.pdf$`)), expect.stringMatching(new RegExp(`^${A.id}/.*r\\.mp3$`))]);
    expect(await count(B.id)).toEqual(before);
  });

  it('files that Storage cannot remove now are queued for removal', async () => {
    storageDown = true;
    await request(app()).delete('/api/me').set('Authorization', 'Bearer token-b').send({ email: 'B@EXAMPLE.edu' }).expect(204);
    expect(later.flat()).toHaveLength(2);
    expect(Object.values(await count(B.id)).every((n) => n === 0)).toBe(true);
  });
});
