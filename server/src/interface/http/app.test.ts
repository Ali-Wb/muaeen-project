import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from './app';

describe('API app', () => {
  const app = createApp();

  it('GET /api/health returns ok', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', service: 'api' });
    expect(Number.isNaN(Date.parse(res.body.time))).toBe(false);
  });

  it('unknown API routes return a JSON 404', async () => {
    const res = await request(app).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'not_found', message: 'No such API endpoint' } });
  });
});
