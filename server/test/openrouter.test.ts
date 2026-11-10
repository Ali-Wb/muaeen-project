import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QuotaExceededError, ServiceUnavailableError } from '../src/adapters/errors';
import { createOpenRouterAdapter, EMBEDDING_DIMENSIONS } from '../src/adapters/openrouter';

/**
 * The OpenRouter adapter against a local stand-in server (NFR-27): batching,
 * dimension check, retries on temporary errors, no retry on permanent ones,
 * timeouts. No real key or network is used.
 */
let server: Server;
let baseUrl: string;
const seen: Array<{ path: string; auth: string | undefined; body: unknown }> = [];
let script: Array<(body: { input?: string[] }) => { status: number; json: unknown } | 'hang'> = [];

function embeddingResponse(inputs: string[], dims = EMBEDDING_DIMENSIONS) {
  return { status: 200, json: { data: inputs.map((_, index) => ({ index, embedding: new Array(dims).fill(index / 10) })) } };
}

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ path: req.url ?? '', auth: req.headers.authorization, body });
      const next = script.shift() ?? ((b: { input?: string[] }) => embeddingResponse(b.input ?? []));
      const r = next(body);
      if (r === 'hang') return; // never answers
      res.writeHead(r.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(r.json));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const adapter = (timeoutMs = 2000) => createOpenRouterAdapter({ apiKey: 'test-key', baseUrl, timeoutMs, requestsPerMinute: 1000 });

describe('OpenRouter adapter', () => {
  it('asks for a JSON object when told to', async () => {
    seen.length = 0;
    script = [() => ({ status: 200, json: { choices: [{ message: { content: '{}' } }] } })];
    await adapter().complete('p', 'm', { json: true });
    expect((seen[0]!.body as { response_format?: unknown }).response_format).toEqual({ type: 'json_object' });
    expect((seen[0]!.body as { reasoning?: unknown }).reasoning).toEqual({ enabled: false });
  });

  it('embeds in batches of 64, in order, sending the key only to the server', async () => {
    seen.length = 0;
    script = [];
    const inputs = Array.from({ length: 70 }, (_, i) => `نص ${i}`);
    const out = await adapter().embed(inputs, 'openai/text-embedding-3-small');
    expect(out).toHaveLength(70);
    expect(out.every((v) => v.length === EMBEDDING_DIMENSIONS)).toBe(true);
    expect(seen.map((s) => (s.body as { input: string[] }).input.length)).toEqual([64, 6]);
    expect(seen[0]!.auth).toBe('Bearer test-key');
    expect((seen[0]!.body as { model: string }).model).toBe('openai/text-embedding-3-small');
    // Models that return several sizes are asked for the size the database stores.
    expect((seen[0]!.body as { dimensions: number }).dimensions).toBe(EMBEDDING_DIMENSIONS);
  });

  it('asks again without the reasoning switch when a model requires reasoning, and remembers it', async () => {
    seen.length = 0;
    const mandatory = () => ({ status: 400, json: { error: { message: 'Reasoning is mandatory for this endpoint and cannot be disabled.', code: 400 } } });
    const ok = () => ({ status: 200, json: { choices: [{ message: { content: 'ok' } }] } });
    script = [mandatory, ok, ok];
    const a = adapter();
    expect(await a.complete('p', 'thinking-model')).toBe('ok');
    expect(await a.complete('p', 'thinking-model')).toBe('ok');
    const bodies = seen.map((x) => x.body as { reasoning?: unknown });
    expect(bodies.map((b) => b.reasoning)).toEqual([{ enabled: false }, undefined, undefined]);
  });

  it('a streamed answer also asks again without the reasoning switch', async () => {
    seen.length = 0;
    script = [() => ({ status: 400, json: { error: { message: 'Reasoning is mandatory for this endpoint and cannot be disabled.' } } })];
    const a = adapter();
    const parts: string[] = [];
    const err = await (async () => {
      for await (const p of a.stream('p', 'thinking-model')) parts.push(p);
    })().catch((e) => e);
    // The stand-in server answers the second request with JSON, not a stream; what matters is that it was sent without the switch.
    void err;
    expect(seen).toHaveLength(2);
    expect((seen[1]!.body as { reasoning?: unknown }).reasoning).toBeUndefined();
  });

  it('reports the daily free-model limit (429 free-models-per-day) as a quota error, without retrying', async () => {
    seen.length = 0;
    script = [() => ({ status: 429, json: { error: { message: 'Rate limit exceeded: free-models-per-day', code: 429 } } })];
    const err = await adapter().complete('p', 'm').catch((e) => e);
    expect(err).toBeInstanceOf(QuotaExceededError);
    expect(seen).toHaveLength(1);
  });

  it('reports a used-up credit (402) as a quota error, without retrying', async () => {
    seen.length = 0;
    script = [() => ({ status: 402, json: { error: { message: 'Insufficient credits', code: 402 } } })];
    const err = await adapter().embed(['a'], 'm').catch((e) => e);
    expect(err).toBeInstanceOf(QuotaExceededError);
    expect(err.code).toBe('quota_exceeded');
    expect(err.retryable).toBe(false);
    expect(seen).toHaveLength(1);
  });

  it('retries a temporary failure (429, 503) and then succeeds', async () => {
    seen.length = 0;
    script = [() => ({ status: 429, json: { error: 'rate' } }), () => ({ status: 503, json: { error: 'busy' } })];
    const out = await adapter().embed(['a', 'b'], 'm');
    expect(out).toHaveLength(2);
    expect(seen).toHaveLength(3);
  });

  it('does not retry a permanent failure (401) and reports it as a service error', async () => {
    seen.length = 0;
    script = [() => ({ status: 401, json: { error: 'bad key' } })];
    const err = await adapter().embed(['a'], 'm').catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableError);
    expect(err.retryable).toBe(false);
    expect(seen).toHaveLength(1);
  });

  it('rejects embeddings of the wrong size (Vector(1536))', async () => {
    script = [(b) => embeddingResponse(b.input ?? [], 3072)];
    const err = await adapter().embed(['a'], 'm').catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableError);
    expect(String(err.message)).toContain('3072');
  });

  it('times out a request that never answers', async () => {
    script = ['hang', 'hang', 'hang'].map(() => () => 'hang' as const);
    const err = await adapter(200).embed(['a'], 'm').catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableError);
  }, 10_000);

  it('sends images to a vision model and returns the text', async () => {
    seen.length = 0;
    script = [() => ({ status: 200, json: { choices: [{ message: { content: 'العِلْمُ نُورٌ' } }] } })];
    const text = await adapter().complete('Transcribe', 'google/gemini-3.8-flash', { images: [{ data: Buffer.from([1, 2, 3]), mimeType: 'image/png' }] });
    expect(text).toBe('العِلْمُ نُورٌ');
    const content = (seen[0]!.body as { messages: Array<{ content: Array<{ type: string; image_url?: { url: string } }> }> }).messages[0]!.content;
    expect(content[1]!.image_url!.url).toBe('data:image/png;base64,AQID');
  });
});
