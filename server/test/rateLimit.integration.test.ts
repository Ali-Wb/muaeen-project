import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TokenVerifier } from '../src/adapters/supabaseAuth';
import { createTestDatabase, hasLocalTestDatabase, type TestDatabase } from '../src/db/testDatabase';
import { createApp } from '../src/interface/http/app';
import { createRateLimitService } from '../src/services/limits/rateLimitService';
import { createUserService } from '../src/services/userService';

/** Audit E-5: costly actions are limited per student (Arch §5.1), counted in the database (NFR-34). */
const A = { id: '00000000-0000-4000-8000-0000000000a1', email: 'a@example.edu' };
const B = { id: '00000000-0000-4000-8000-0000000000b2', email: 'b@example.edu' };
const verifier: TokenVerifier = { verify: async (t) => (t === 'token-a' ? A : t === 'token-b' ? B : null) };
const WS = '00000000-0000-4000-8000-00000000c0de';

describe.skipIf(!hasLocalTestDatabase)('per-student rate limits', () => {
  let db: TestDatabase;
  let pool: pg.Pool;
  let app: ReturnType<typeof createApp>;
  const chat = (token: string) => request(app).post(`/api/workspaces/${WS}/chat`).set('Authorization', `Bearer ${token}`).send({ question: 'x' });

  beforeAll(async () => {
    db = await createTestDatabase('ratelimit');
    await db.client.query(`insert into auth.users (id, email) values ($1, $2), ($3, $4)`, [A.id, A.email, B.id, B.email]);
    pool = new pg.Pool({ connectionString: db.url });
    // No on-demand service is mounted: a request the limit lets through ends as 404.
    app = createApp({ verifier, users: createUserService(pool), rateLimits: createRateLimitService(pool, { ai: 2, upload: 2, build: 2 }) });
  });
  afterAll(async () => {
    await pool?.end();
    await db?.drop();
  });

  it('lets a student start N AI answers a minute, refuses the next with 429 and Retry-After, and does not affect others', async () => {
    expect((await chat('token-a')).status).toBe(404);
    expect((await chat('token-a')).status).toBe(404);
    const refused = await chat('token-a');
    expect(refused.status).toBe(429);
    expect(refused.body.error.code).toBe('rate_limited');
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    expect((await chat('token-b')).status).toBe(404); // another student has their own count
    expect((await request(app).get(`/api/workspaces/${WS}/chat`).set('Authorization', 'Bearer token-a')).status).toBe(404); // reading is not limited
  });

  it('opens again once the minute has passed', async () => {
    await pool.query(`update public.rate_limits set window_start = now() - interval '61 seconds' where user_id = $1`, [A.id]);
    expect((await chat('token-a')).status).toBe(404);
  });
});
