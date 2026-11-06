import { describe, expect, it } from 'vitest';
import request from 'supertest';
import type { InterfaceLanguage, Profile } from '@muaeen/shared';
import type { TokenVerifier } from '../../adapters/supabaseAuth';
import type { UserService } from '../../services/userService';
import { createApp } from './app';

const STUDENT = { id: '00000000-0000-4000-8000-000000000001', email: 'student@example.edu' };

/** Accepts only the token "valid-token". */
const verifier: TokenVerifier = {
  async verify(token) {
    return token === 'valid-token' ? STUDENT : null;
  },
};

function fakeUsers() {
  const rows = new Map<string, Profile>();
  const ensured: string[] = [];
  const service: UserService = {
    async ensure(id, email) {
      ensured.push(id);
      if (!rows.has(id)) rows.set(id, { id, email, displayName: null, interfaceLang: 'en' });
    },
    async getProfile(id) {
      return rows.get(id) ?? null;
    },
    async storagePaths() {
      return [];
    },
    async deleteData(id) {
      rows.delete(id);
    },
    async setInterfaceLanguage(id, lang: InterfaceLanguage) {
      const p = rows.get(id);
      if (!p) return null;
      p.interfaceLang = lang;
      return p;
    },
  };
  return { service, ensured };
}

describe('API app', () => {
  it('GET /api/health is public and returns ok', async () => {
    const res = await request(createApp({ verifier, users: fakeUsers().service })).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', service: 'api' });
    expect(Number.isNaN(Date.parse(res.body.time))).toBe(false);
  });

  it.each([
    ['no Authorization header', undefined],
    ['a malformed header', 'valid-token'],
    ['an invalid token', 'Bearer forged.token.value'],
    ['an empty bearer', 'Bearer '],
  ])('rejects a protected request with %s (401)', async (_label, header) => {
    const { service, ensured } = fakeUsers();
    const req = request(createApp({ verifier, users: service })).get('/api/me');
    if (header !== undefined) req.set('Authorization', header);
    const res = await req;
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: { code: 'unauthorized', message: 'Missing or invalid access token' } });
    expect(ensured).toEqual([]);
  });

  it('accepts a valid token, creates the users row on first request and returns the profile', async () => {
    const { service, ensured } = fakeUsers();
    const res = await request(createApp({ verifier, users: service })).get('/api/me').set('Authorization', 'Bearer valid-token');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: STUDENT.id, email: STUDENT.email, displayName: null, interfaceLang: 'en' });
    expect(ensured).toEqual([STUDENT.id]);
  });

  it('PATCH /api/me stores the interface language (FR-7) and validates the body (NFR-18)', async () => {
    const app = createApp({ verifier, users: fakeUsers().service });
    const ok = await request(app).patch('/api/me').set('Authorization', 'Bearer valid-token').send({ interfaceLang: 'ar' });
    expect(ok.status).toBe(200);
    expect(ok.body.interfaceLang).toBe('ar');

    for (const body of [{ interfaceLang: 'fr' }, {}, { interfaceLang: 'ar', role: 'admin' }]) {
      const bad = await request(app).patch('/api/me').set('Authorization', 'Bearer valid-token').send(body);
      expect(bad.status, JSON.stringify(body)).toBe(400);
      expect(bad.body.error.code).toBe('bad_request');
    }
  });

  it('unknown API routes return a JSON 404 for a signed-in student', async () => {
    const res = await request(createApp({ verifier, users: fakeUsers().service }))
      .get('/api/does-not-exist')
      .set('Authorization', 'Bearer valid-token');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'not_found', message: 'No such API endpoint' } });
  });
});

describe('HTTPS (NFR-13)', () => {
  const app = () => createApp({ verifier, users: fakeUsers().service }, { requireHttps: true });
  it('redirects plain HTTP to HTTPS behind the proxy', async () => {
    const res = await request(app()).get('/api/health?x=1').set('Host', 'muaeen.example').set('X-Forwarded-Proto', 'http');
    expect(res.status).toBe(308);
    expect(res.headers.location).toBe('https://muaeen.example/api/health?x=1');
  });
  it('serves HTTPS requests and tells the browser to keep using HTTPS', async () => {
    const res = await request(app()).get('/api/health').set('X-Forwarded-Proto', 'https');
    expect(res.status).toBe(200);
    expect(res.headers['strict-transport-security']).toBe('max-age=31536000');
  });
});
