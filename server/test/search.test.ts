import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QuotaExceededError, ServiceUnavailableError } from '../src/adapters/errors';
import { createTavilyAdapter, createYouTubeAdapter, languageOf } from '../src/adapters/search';

/** The YouTube and Tavily adapters against a local stand-in server (NFR-27, CON-6). */
type Handler = (req: IncomingMessage, body: string, res: ServerResponse) => void;
let handler: Handler = () => undefined;
const seen: Array<{ url: string; body: string; auth?: string }> = [];
let server: Server;
let base = '';

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ url: req.url ?? '', body, auth: req.headers.authorization });
      handler(req, body, res);
    });
  });
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

describe('languageOf', () => {
  it('labels results by their own text', () => {
    expect(languageOf('شرح باب الطهارة', 'en')).toBe('ar');
    expect(languageOf('Purification in Islamic law', 'ar')).toBe('en');
    expect(languageOf('Fiqh of الطهارة explained', 'ar')).toBe('en');
    expect(languageOf('الطهارة والصلاة — Fiqh', 'en')).toBe('ar');
    expect(languageOf('2024 — 1', 'ar')).toBe('ar');
  });
});

describe('YouTube adapter', () => {
  it('searches videos with the language and maps results', async () => {
    seen.length = 0;
    handler = (_req, _b, res) =>
      json(res, 200, {
        items: [
          { id: { videoId: 'abc123' }, snippet: { title: 'شرح &quot;الطهارة&quot;', description: 'درس' } },
          { id: { videoId: 'def456' }, snippet: { title: 'Purification explained', description: 'A lesson' } },
          { id: { channelId: 'x' }, snippet: { title: 'not a video' } },
        ],
      });
    const yt = createYouTubeAdapter({ apiKey: 'k', baseUrl: base, requestsPerMinute: 1000 });
    const r = await yt.search('الطهارة', 'ar');
    expect(r).toEqual([
      { kind: 'video', title: 'شرح "الطهارة"', url: 'https://www.youtube.com/watch?v=abc123', snippet: 'درس', language: 'ar', provider: 'youtube' },
      { kind: 'video', title: 'Purification explained', url: 'https://www.youtube.com/watch?v=def456', snippet: 'A lesson', language: 'en', provider: 'youtube' },
    ]);
    const q = new URL(seen[0]!.url, base).searchParams;
    expect(q.get('relevanceLanguage')).toBe('ar');
    expect(q.get('type')).toBe('video');
    expect(q.get('q')).toBe('الطهارة');
    expect(seen).toHaveLength(1); // one search call (100 units)
  });

  it('reports the daily quota clearly and stops calling', async () => {
    seen.length = 0;
    handler = (_req, _b, res) => json(res, 403, { error: { code: 403, errors: [{ reason: 'quotaExceeded', domain: 'youtube.quota' }] } });
    const yt = createYouTubeAdapter({ apiKey: 'k', baseUrl: base, requestsPerMinute: 1000 });
    await expect(yt.search('x', 'en')).rejects.toBeInstanceOf(QuotaExceededError);
    await expect(yt.search('y', 'en')).rejects.toMatchObject({ code: 'quota_exceeded', retryable: false });
    expect(seen).toHaveLength(1); // the second search was not sent
  });

  it('retries temporary errors and gives up on a bad key', async () => {
    seen.length = 0;
    let n = 0;
    handler = (_req, _b, res) => (++n < 3 ? json(res, 503, { error: {} }) : json(res, 200, { items: [] }));
    expect(await createYouTubeAdapter({ apiKey: 'k', baseUrl: base, requestsPerMinute: 1000 }).search('x', 'en')).toEqual([]);
    expect(n).toBe(3);
    handler = (_req, _b, res) => json(res, 400, { error: { errors: [{ reason: 'keyInvalid' }] } });
    const err = await createYouTubeAdapter({ apiKey: 'bad', baseUrl: base, requestsPerMinute: 1000 }).search('x', 'en').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableError);
    expect(err).toMatchObject({ retryable: false, code: 'service_unavailable' });
  });

  it('times out', async () => {
    handler = () => undefined; // never answers
    const err = await createYouTubeAdapter({ apiKey: 'k', baseUrl: base, timeoutMs: 100, requestsPerMinute: 1000 }).search('x', 'en').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableError);
  }, 10_000);
});

describe('Tavily adapter', () => {
  it('searches with the key in the header and maps results', async () => {
    seen.length = 0;
    handler = (_req, _b, res) =>
      json(res, 200, {
        results: [
          { title: 'Tahara in Hanafi fiqh', url: 'https://example.org/tahara', content: 'Purification is a condition of prayer.', score: 0.9 },
          { title: 'الطهارة في الفقه', url: 'https://example.net/ar', content: 'الطهارة شرط الصلاة' },
          { title: 'bad', url: 'javascript:alert(1)' },
        ],
      });
    const r = await createTavilyAdapter({ apiKey: 'tv', baseUrl: base, requestsPerMinute: 1000 }).search('purification fiqh', 'en');
    expect(r.map((x) => [x.kind, x.language, x.url])).toEqual([
      ['article', 'en', 'https://example.org/tahara'],
      ['article', 'ar', 'https://example.net/ar'],
    ]);
    expect(seen[0]!.auth).toBe('Bearer tv');
    expect(JSON.parse(seen[0]!.body)).toMatchObject({ query: 'purification fiqh', search_depth: 'basic' });
  });

  it('432/433 are quota errors; 429 is retried', async () => {
    handler = (_req, _b, res) => json(res, 432, { detail: { error: 'plan limit' } });
    await expect(createTavilyAdapter({ apiKey: 'k', baseUrl: base, requestsPerMinute: 1000 }).search('x', 'en')).rejects.toBeInstanceOf(QuotaExceededError);
    let n = 0;
    handler = (_req, _b, res) => (++n < 2 ? json(res, 429, {}) : json(res, 200, { results: [] }));
    expect(await createTavilyAdapter({ apiKey: 'k', baseUrl: base, requestsPerMinute: 1000 }).search('x', 'en')).toEqual([]);
    expect(n).toBe(2);
  });
});
