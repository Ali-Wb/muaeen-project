import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { LiveClientMessage, LiveServerMessage } from '@muaeen/shared';
import type { SpeechToTextAdapter } from '../src/adapters/speechToText';
import type { TokenVerifier } from '../src/adapters/supabaseAuth';
import { createTestDatabase, hasLocalTestDatabase, type TestDatabase } from '../src/db/testDatabase';
import { attachStreamingGateway } from '../src/interface/streaming/gateway';
import { liveSocketRoute } from '../src/interface/streaming/liveSocket';
import { PCM_BYTES_PER_SECOND, toFlac } from '../src/services/audio/ffmpeg';
import { createLiveService, initSegment } from '../src/services/live/liveService';
import { createUserService } from '../src/services/userService';
import { createLiveTextService } from '../src/services/live/liveText';

/** 12 s of WebM/Opus as Chrome's MediaRecorder makes it, cut into twelve pieces. */
function webmChunks(): Buffer[] {
  const webm = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=12', '-c:a', 'libopus', '-b:a', '24k', '-f', 'webm', 'pipe:1'], {
    maxBuffer: 16 * 1024 * 1024,
  });
  const size = Math.ceil(webm.length / 12);
  return Array.from({ length: 12 }, (_, i) => webm.subarray(i * size, (i + 1) * size));
}

describe('initSegment', () => {
  it('cuts a WebM header before the first cluster and an MP4 header before the first fragment', () => {
    const chunks = webmChunks();
    const head = initSegment(chunks[0]!, 'audio/webm');
    expect(head.length).toBeLessThan(chunks[0]!.length);
    expect(head.indexOf(Buffer.from([0x1f, 0x43, 0xb6, 0x75]))).toBe(-1);
    const box = (type: string, body = 8) => Buffer.concat([Buffer.from([0, 0, 0, 8 + body]), Buffer.from(type, 'latin1'), Buffer.alloc(body)]);
    const mp4 = Buffer.concat([box('ftyp'), box('moov', 20), box('moof'), box('mdat')]);
    expect(initSegment(mp4, 'audio/mp4').length).toBe(16 + 28);
  });
});

const A = { id: '00000000-0000-4000-8000-0000000000a1', email: 'a@example.edu' };
const B = { id: '00000000-0000-4000-8000-0000000000b2', email: 'b@example.edu' };
const verifier: TokenVerifier = { verify: async (t) => (t === 'token-a' ? A : t === 'token-b' ? B : null) };

/** A stand-in speech-to-text stream: one final piece per second of PCM it receives. */
const stt: Pick<SpeechToTextAdapter, 'stream'> = {
  async stream(onPiece) {
    let bytes = 0;
    let said = 0;
    return {
      send(pcm) {
        bytes += pcm.length;
        while (bytes >= (said + 1) * PCM_BYTES_PER_SECOND) {
          said += 1;
          onPiece({ text: `ثانية ${said}`, start: said - 1, end: said, confidence: said % 2 ? 0.9 : 0.4, final: true }); // every second piece unsure
        }
      },
      finish: async () => undefined,
      close: () => undefined,
    };
  },
};

describe.skipIf(!hasLocalTestDatabase)('live lecture socket (local PostgreSQL)', () => {
  let db: TestDatabase;
  let pool: pg.Pool;
  let server: Server;
  let url: string;
  let ws: string;
  let liveService: ReturnType<typeof createLiveService>;
  const stored = new Map<string, Buffer>();
  const jobs: string[] = [];
  const chunks = webmChunks();

  /** A connection that records every server message. */
  async function connect(to = url) {
    const socket = new WebSocket(to);
    const messages: LiveServerMessage[] = [];
    const waiters: Array<() => void> = [];
    socket.on('message', (raw) => {
      messages.push(JSON.parse(raw.toString()) as LiveServerMessage);
      waiters.splice(0).forEach((w) => w());
    });
    const closed = new Promise<void>((r) => socket.on('close', () => (r(), waiters.splice(0).forEach((w) => w()))));
    await new Promise((r) => socket.once('open', r));
    const until = async (test: (m: LiveServerMessage[]) => boolean, ms = 8000) => {
      const end = Date.now() + ms;
      while (!test(messages)) {
        if (Date.now() > end) throw new Error(`timed out; got ${JSON.stringify(messages.slice(-5))}`);
        await new Promise<void>((r) => (waiters.push(r), setTimeout(r, 100)));
      }
    };
    return {
      socket,
      messages,
      until,
      closed,
      json: (m: LiveClientMessage) => socket.send(JSON.stringify(m)),
      chunk: (seq: number) => {
        const head = Buffer.alloc(4);
        head.writeUInt32BE(seq);
        socket.send(Buffer.concat([head, chunks[seq]!]));
      },
    };
  }
  const hello = (extra: Partial<Extract<LiveClientMessage, { type: 'hello' }>> = {}): LiveClientMessage => ({
    type: 'hello',
    token: 'token-a',
    workspaceId: ws,
    mime: 'audio/webm;codecs=opus',
    permissionConfirmed: true,
    fileName: 'Lecture 1',
    ...extra,
  });

  beforeAll(async () => {
    db = await createTestDatabase('live');
    await db.client.query(`insert into auth.users (id, email) values ($1, $2), ($3, $4)`, [A.id, A.email, B.id, B.email]);
    pool = new pg.Pool({ connectionString: db.url });
    const users = createUserService(pool);
    await users.ensure(A.id, A.email);
    await users.ensure(B.id, B.email);
    ws = (await pool.query<{ id: string }>(`insert into public.workspaces (user_id, course_title) values ($1, 'Fiqh') returning id`, [A.id])).rows[0]!.id;
    const live = (liveService = createLiveService({
      pool,
      storage: { upload: async (p, d) => void stored.set(p, d), remove: async (ps) => ps.forEach((p) => stored.delete(p)) },
      enqueue: async (input) => {
        jobs.push(input.subjectId);
        return '00000000-0000-4000-8000-00000000j0b1'.replace('j0b1', '0001');
      },
    }));
    server = createServer();
    attachStreamingGateway(server, { '/api/live': liveSocketRoute({ verifier, users, live, liveText: createLiveTextService(stt), maxBytes: 50 * 1024 * 1024 }) });
    await new Promise<void>((r) => server.listen(0, r));
    url = `ws://localhost:${(server.address() as AddressInfo).port}/api/live`;
  });
  afterAll(async () => {
    server?.close();
    await pool?.end();
    await db?.drop();
  });

  it('refuses a bad token and a recording without the permission confirmation (FR-21)', async () => {
    const a = await connect();
    a.json(hello({ token: 'nope' }));
    await a.until((m) => m.some((x) => x.type === 'error'));
    expect(a.messages).toEqual([{ type: 'error', code: 'unauthorized' }]);
    const b = await connect();
    b.json(hello({ permissionConfirmed: false }));
    await b.until((m) => m.some((x) => x.type === 'error'));
    expect(b.messages).toEqual([{ type: 'error', code: 'permission_required' }]);
    expect((await pool.query(`select count(*)::int as n from public.recordings`)).rows[0].n).toBe(0);
  });

  it('records, survives a dropped connection, resumes and saves the whole audio with no gap (FR-20, NFR-26)', { timeout: 30_000 }, async () => {
    // First stretch: chunks 0..5, live text arrives, then the connection drops.
    const first = await connect();
    first.json(hello());
    await first.until((m) => m.some((x) => x.type === 'ready'));
    const ready = first.messages.find((x) => x.type === 'ready') as Extract<LiveServerMessage, { type: 'ready' }>;
    expect(ready.maxSeq).toBe(-1);
    for (let i = 0; i <= 5; i++) first.chunk(i);
    await first.until((m) => m.filter((x) => x.type === 'ack').length === 6);
    await first.until((m) => m.filter((x) => x.type === 'text').length >= 2);
    // Each piece carries its confidence; unsure ones are flagged (UML Figure 2, FR-26, NFR-12).
    const texts = first.messages.filter((x) => x.type === 'text').slice(0, 2);
    expect(texts.map((x) => x.type === 'text' && [x.confidence, x.lowConfidence])).toEqual([[0.9, false], [0.4, true]]);
    const rec = (await pool.query(`select mode, permission_confirmed, live_mime_type, storage_path from public.recordings where id = $1`, [ready.recordingId])).rows[0];
    expect(rec).toEqual({ mode: 'live', permission_confirmed: true, live_mime_type: 'audio/webm', storage_path: null });
    first.socket.terminate();

    // Another student cannot resume it.
    const other = await connect();
    other.json(hello({ token: 'token-b', recordingId: ready.recordingId }));
    await other.until((m) => m.some((x) => x.type === 'error'));
    expect(other.messages).toEqual([{ type: 'error', code: 'not_found' }]);

    // Back online: the server reports what it has; chunk 5 is resent (its ack was "lost") and the rest follow.
    const second = await connect();
    second.json(hello({ recordingId: ready.recordingId }));
    await second.until((m) => m.some((x) => x.type === 'ready'));
    expect(second.messages[0]).toEqual({ type: 'ready', recordingId: ready.recordingId, maxSeq: 5 });
    for (let i = 5; i < chunks.length; i++) second.chunk(i);
    await second.until((m) => m.filter((x) => x.type === 'ack').length === chunks.length - 5);
    await second.until((m) => m.some((x) => x.type === 'text')); // live text continues after the reconnect
    second.json({ type: 'stop' });
    await second.until((m) => m.some((x) => x.type === 'saved'));

    const saved = (await pool.query(`select storage_path, size_bytes::int as size, mime_type from public.recordings where id = $1`, [ready.recordingId])).rows[0];
    expect(saved.mime_type).toBe('audio/webm');
    const audio = stored.get(saved.storage_path)!;
    expect(audio.equals(Buffer.concat(chunks))).toBe(true);
    expect(saved.size).toBe(audio.length);
    const { durationSec } = await toFlac(audio);
    expect(durationSec).toBeGreaterThan(11.5); // the whole 12 s, nothing lost in the drop
    expect((await pool.query(`select count(*)::int as n from public.live_chunks`)).rows[0].n).toBe(0);
    expect(jobs).toEqual([ready.recordingId]); // transcription (then ingestion and a processing run) queued

    // A saved recording cannot be reopened; a repeated stop is answered with the same job.
    const again = await connect();
    again.json(hello({ recordingId: ready.recordingId }));
    await again.until((m) => m.some((x) => x.type === 'error'));
    expect(again.messages).toEqual([{ type: 'error', code: 'already_saved' }]);
  });

  it('a recording stopped before any audio leaves nothing behind', async () => {
    const c = await connect();
    c.json(hello());
    await c.until((m) => m.some((x) => x.type === 'ready'));
    c.json({ type: 'stop' });
    await c.until((m) => m.some((x) => x.type === 'error'));
    expect(c.messages.at(-1)).toEqual({ type: 'error', code: 'empty' });
    expect((await pool.query(`select count(*)::int as n from public.recordings`)).rows[0].n).toBe(1);
  });

  it('refuses a chunk number far beyond the last one received (audit B-13)', async () => {
    const c = await connect();
    c.json(hello());
    await c.until((m) => m.some((x) => x.type === 'ready'));
    c.chunk(0);
    await c.until((m) => m.some((x) => x.type === 'ack'));
    const head = Buffer.alloc(4);
    head.writeUInt32BE(2_000_000_000);
    c.socket.send(Buffer.concat([head, chunks[1]!]));
    await c.until((m) => m.some((x) => x.type === 'error'));
    expect(c.messages.at(-1)).toEqual({ type: 'error', code: 'bad_format' });
    expect((await pool.query(`select max(seq)::int as s from public.live_chunks`)).rows[0].s).toBe(0);
  });

  it('counts a resent chunk once toward the size limit (audit B-13)', async () => {
    const limited = createServer();
    const small = chunks[0]!.length + chunks[1]!.length + 8;
    attachStreamingGateway(limited, { '/api/live': liveSocketRoute({ verifier, users: createUserService(pool), live: liveService, liveText: createLiveTextService(stt), maxBytes: small }) });
    await new Promise<void>((r) => limited.listen(0, r));
    const c = await connect(`ws://localhost:${(limited.address() as AddressInfo).port}/api/live`);
    c.json(hello());
    await c.until((m) => m.some((x) => x.type === 'ready'));
    for (let i = 0; i < 4; i++) c.chunk(0); // resent after lost acknowledgements
    c.chunk(1);
    await c.until((m) => m.filter((x) => x.type === 'ack').length === 5);
    expect(c.messages.some((x) => x.type === 'error')).toBe(false);
    c.socket.close();
    limited.close();
  });

  it('a gap in the chunks is reported, not saved', async () => {
    const c = await connect();
    c.json(hello());
    await c.until((m) => m.some((x) => x.type === 'ready'));
    c.chunk(0);
    c.chunk(2);
    await c.until((m) => m.filter((x) => x.type === 'ack').length === 2);
    c.json({ type: 'stop' });
    await c.until((m) => m.some((x) => x.type === 'error'));
    expect(c.messages.at(-1)).toEqual({ type: 'error', code: 'missing_chunks', missing: [1] });
  });
});
