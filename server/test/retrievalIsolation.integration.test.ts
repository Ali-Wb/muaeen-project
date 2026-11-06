import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, hasLocalTestDatabase, type TestDatabase } from '../src/db/testDatabase';
import { createUserService } from '../src/services/userService';

/**
 * Audit B-4: a student's search must find their own chunks however many
 * similar chunks other students have (an approximate index filtered after the
 * scan returned too few or none).
 */
const A = { id: '00000000-0000-4000-8000-0000000000a1', email: 'a@example.edu' };
const B = { id: '00000000-0000-4000-8000-0000000000b2', email: 'b@example.edu' };
const vec = (x: number) => `[${Array.from({ length: 1536 }, (_, i) => (i === 0 ? 1 : i === 1 ? x : 0)).join(',')}]`;

describe.skipIf(!hasLocalTestDatabase)('match_chunks with many students', () => {
  let db: TestDatabase;
  let pool: pg.Pool;
  let wsA: string;
  beforeAll(async () => {
    db = await createTestDatabase('retrieval');
    await db.client.query(`insert into auth.users (id, email) values ($1, $2), ($3, $4)`, [A.id, A.email, B.id, B.email]);
    pool = new pg.Pool({ connectionString: db.url });
    for (const u of [A, B]) await createUserService(pool).ensure(u.id, u.email);
    wsA = (await pool.query(`insert into public.workspaces (user_id, course_title) values ($1, 'A') returning id`, [A.id])).rows[0].id;
    const wsB = (await pool.query(`insert into public.workspaces (user_id, course_title) values ($1, 'B') returning id`, [B.id])).rows[0].id;
    const docA = (await pool.query(`insert into public.documents (user_id, workspace_id, file_name, file_type, storage_path) values ($1, $2, 'a', 'pdf', 'pa') returning id`, [A.id, wsA])).rows[0].id;
    const docB = (await pool.query(`insert into public.documents (user_id, workspace_id, file_name, file_type, storage_path) values ($1, $2, 'b', 'pdf', 'pb') returning id`, [B.id, wsB])).rows[0].id;
    // B has 400 chunks right next to the query; A has 3 a little further away.
    await pool.query(
      `insert into public.chunks (user_id, workspace_id, document_id, position, content, location, embedding)
       select $1, $2, $3, g, 'b', '{"kind":"page","value":1}', $4::extensions.vector from generate_series(1, 400) g`,
      [B.id, wsB, docB, vec(0.01)],
    );
    for (let i = 0; i < 3; i++) {
      await pool.query(`insert into public.chunks (user_id, workspace_id, document_id, position, content, location, embedding) values ($1, $2, $3, $4, 'a', '{"kind":"page","value":1}', $5::extensions.vector)`, [
        A.id,
        wsA,
        docA,
        i,
        vec(0.5 + i * 0.1),
      ]);
    }
    await pool.query('analyze public.chunks');
  });
  afterAll(async () => {
    await pool?.end();
    await db?.drop();
  });

  it('uses no approximate (post-filtered) index on the embeddings', async () => {
    const r = await pool.query(`select indexdef from pg_indexes where schemaname = 'public' and tablename = 'chunks' and indexdef ilike '%embedding%'`);
    expect(r.rows).toEqual([]);
  });

  it('returns all of the student’s own nearest chunks, also when the planner prefers an index (as on a large table)', async () => {
    const c = await pool.connect();
    try {
      for (const forceIndex of [false, true]) {
        await c.query(`set enable_seqscan = ${forceIndex ? 'off' : 'on'}`);
        const r = await c.query(`select content from public.match_chunks($1, $2, $3::extensions.vector, 5)`, [wsA, A.id, vec(0)]);
        expect(r.rows.map((x) => x.content)).toEqual(['a', 'a', 'a']);
      }
    } finally {
      await c.query('reset enable_seqscan');
      c.release();
    }
  });
});
