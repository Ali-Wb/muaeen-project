import { execFileSync } from 'node:child_process';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordingTranscript, TranscriptSegmentItem } from '@muaeen/shared';
import type { SpeechToTextAdapter, SttWord } from '../src/adapters/speechToText';
import type { TokenVerifier } from '../src/adapters/supabaseAuth';
import { LOW_CONFIDENCE, Transcriber, segmentWords } from '../src/agents/transcriber';
import { createTestDatabase, hasLocalTestDatabase, type TestDatabase } from '../src/db/testDatabase';
import { createApp } from '../src/interface/http/app';
import type { JobContext } from '../src/jobs/runner';
import { chunkSegments, createTranscriptionHandler } from '../src/services/transcription/transcribeRecording';
import { createTranscriptService } from '../src/services/transcription/transcriptService';
import { createUserService } from '../src/services/userService';
import { wordVector } from './helpers/wordVectors';

const SENTENCES = [
  'الحمد لله رب العالمين والصلاة والسلام على رسول الله.',
  'موضوع درسنا اليوم هو أقسام الحكم التكليفي عند الأصوليين.',
  'الواجب ما يثاب فاعله ويعاقب تاركه.',
  'والمندوب ما يثاب فاعله ولا يعاقب تاركه.',
];

/** Words of SENTENCES, one second each, the third sentence recognised badly. */
function words(): SttWord[] {
  const out: SttWord[] = [];
  let t = 0;
  SENTENCES.forEach((s, i) => {
    for (const w of s.split(' ')) {
      out.push({ text: w, start: t, end: t + 0.8, confidence: i === 2 ? 0.5 : 0.95 });
      t += 1;
    }
    t += 1; // a pause between sentences
  });
  return out;
}

describe('segmentWords and chunkSegments (FR-23, FR-26)', () => {
  it('splits at pauses and sentence ends and flags low confidence', () => {
    const segs = segmentWords(words());
    expect(segs.map((s) => s.text)).toEqual(SENTENCES);
    expect(segs.map((s) => s.lowConfidence)).toEqual([false, false, true, false]);
    expect(segs[2]!.confidence).toBeLessThan(LOW_CONFIDENCE);
    expect(segs[1]!.start).toBe(segs[0]!.end + 1.2);
  });

  it('a long monologue without pauses is split', () => {
    const long: SttWord[] = Array.from({ length: 70 }, (_, i) => ({ text: `كلمة${i}`, start: i * 0.3, end: i * 0.3 + 0.25, confidence: 0.9 }));
    const segs = segmentWords(long);
    expect(segs.length).toBeGreaterThanOrEqual(3);
    expect(segs.flatMap((s) => s.text.split(' '))).toHaveLength(70);
  });

  it('groups segments into chunks by time without splitting one', () => {
    const segs = Array.from({ length: 40 }, (_, i) => ({ start: i * 10, end: i * 10 + 9, text: 'ن'.repeat(100) }));
    const chunks = chunkSegments(segs);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0]!.start).toBe(0);
    expect(chunks.at(-1)!.end).toBe(399);
    for (let i = 1; i < chunks.length; i++) expect(chunks[i]!.start).toBe(chunks[i - 1]!.end + 1);
  });
});

const A = { id: '00000000-0000-4000-8000-0000000000a1', email: 'a@example.edu' };
const B = { id: '00000000-0000-4000-8000-0000000000b2', email: 'b@example.edu' };
const verifier: TokenVerifier = { verify: async (t) => (t === 'token-a' ? A : t === 'token-b' ? B : null) };
const embed = async (texts: string[]) => texts.map(wordVector);

describe.skipIf(!hasLocalTestDatabase)('transcription job and transcript API (local PostgreSQL)', () => {
  let db: TestDatabase;
  let pool: pg.Pool;
  let app: ReturnType<typeof createApp>;
  let ws: string;
  let rec: string;
  const processing: string[] = [];
  const wav = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=20', '-ar', '16000', '-f', 'wav', 'pipe:1'], { maxBuffer: 16 * 1024 * 1024 });
  const stt: SpeechToTextAdapter = {
    transcribeFile: async (audio, mime) => {
      expect(mime).toBe('audio/flac'); // G14: the provider only ever gets ffmpeg's FLAC
      expect(audio.subarray(0, 4).toString()).toBe('fLaC');
      return { words: words(), durationSec: 20 };
    },
    stream: async () => {
      throw new Error('not used');
    },
  };
  const ctx = (subjectId: string): JobContext => ({ jobId: 'j', userId: A.id, workspaceId: ws, subjectId, step: async (_k, fn) => fn() });
  const handler = () =>
    createTranscriptionHandler({
      pool,
      storage: { download: async () => wav },
      llm: { embed } as never,
      transcriber: new Transcriber(stt, 'test'),
      embeddingModel: 'test',
      requestProcessing: async (_u, w) => void processing.push(w),
    });
  const as = (token: string) => ({
    get: (u: string) => request(app).get(u).set('Authorization', `Bearer ${token}`),
    patch: (u: string) => request(app).patch(u).set('Authorization', `Bearer ${token}`),
  });

  beforeAll(async () => {
    db = await createTestDatabase('transcription');
    await db.client.query(`insert into auth.users (id, email) values ($1, $2), ($3, $4)`, [A.id, A.email, B.id, B.email]);
    pool = new pg.Pool({ connectionString: db.url });
    app = createApp({ verifier, users: createUserService(pool), transcripts: createTranscriptService(pool, { embed }, 'test') });
    await as('token-a').get('/api/me');
    await as('token-b').get('/api/me');
    ws = (await pool.query<{ id: string }>(`insert into public.workspaces (user_id, course_title) values ($1, 'Usul') returning id`, [A.id])).rows[0]!.id;
    rec = (
      await pool.query<{ id: string }>(
        `insert into public.recordings (user_id, workspace_id, file_name, storage_path, mode) values ($1, $2, 'lecture.wav', 'p/lecture.wav', 'uploaded') returning id`,
        [A.id, ws],
      )
    ).rows[0]!.id;
  });
  afterAll(async () => {
    await pool?.end();
    await db?.drop();
  });

  it('transcribes, stores segments, makes time-located embedded chunks and starts processing (FR-22, FR-23, G6)', async () => {
    await handler().run(ctx(rec));
    const r = (await pool.query(`select transcription_status, duration_sec::float8 as d from public.recordings where id = $1`, [rec])).rows[0];
    expect(r).toEqual({ transcription_status: 'completed', d: 20 });
    const segs = await pool.query(`select text, is_low_confidence from public.transcript_segments where recording_id = $1 order by position`, [rec]);
    expect(segs.rows.map((s) => s.text)).toEqual(SENTENCES);
    expect(segs.rows.map((s) => s.is_low_confidence)).toEqual([false, false, true, false]);
    const chunks = await pool.query(`select content, location, embedding is not null as embedded from public.chunks where recording_id = $1 order by position`, [rec]);
    expect(chunks.rows.map((c) => c.content).join('\n')).toBe(SENTENCES.join('\n'));
    expect(chunks.rows.every((c) => c.embedded)).toBe(true);
    expect(chunks.rows[0].location).toMatchObject({ kind: 'time', value: 0 });
    expect(processing).toEqual([ws]);
  });

  it('running again (a retried job) replaces rather than duplicates', async () => {
    await handler().run(ctx(rec));
    expect((await pool.query(`select count(*)::int as n from public.transcript_segments where recording_id = $1`, [rec])).rows[0].n).toBe(4);
  });

  it('unreadable audio fails with a reason the student is shown', async () => {
    const bad = (
      await pool.query<{ id: string }>(
        `insert into public.recordings (user_id, workspace_id, file_name, storage_path, mode) values ($1, $2, 'x.mp3', 'p/x.mp3', 'uploaded') returning id`,
        [A.id, ws],
      )
    ).rows[0]!.id;
    const h = createTranscriptionHandler({ ...{ pool, llm: { embed } as never, transcriber: new Transcriber(stt, 't'), embeddingModel: 't', requestProcessing: async () => undefined }, storage: { download: async () => Buffer.from('not audio at all') } });
    await expect(h.run(ctx(bad))).rejects.toMatchObject({ code: 'unreadable_audio' });
    await h.onFailed!(ctx(bad), 'unreadable_audio');
    expect((await pool.query(`select transcription_status, transcription_error from public.recordings where id = $1`, [bad])).rows[0]).toEqual({
      transcription_status: 'failed',
      transcription_error: 'unreadable_audio',
    });
  });

  it('GET transcript returns timed segments; another student gets 404 (FR-24, FR-26, FR-5)', async () => {
    const res = await as('token-a').get(`/api/recordings/${rec}/transcript`).expect(200);
    const t = res.body as RecordingTranscript;
    expect(t.status).toBe('completed');
    expect(t.segments).toHaveLength(4);
    expect(t.segments[2]).toMatchObject({ lowConfidence: true, edited: false });
    expect(t.segments.every((s) => s.chunkId)).toBe(true);
    expect(t.segments[1]!.start).toBeGreaterThan(t.segments[0]!.end);
    await as('token-b').get(`/api/recordings/${rec}/transcript`).expect(404);
  });

  it('correcting a segment updates it, its chunk and the embedding (FR-25, G9)', async () => {
    const t = (await as('token-a').get(`/api/recordings/${rec}/transcript`)).body as RecordingTranscript;
    const target = t.segments[2]!;
    const before = (await pool.query(`select id, embedding::text as e from public.chunks where recording_id = $1`, [rec])).rows;
    const fixed = 'الواجب ما يثاب فاعله امتثالا ويستحق العقاب تاركه.';
    await as('token-b').patch(`/api/recordings/${rec}/segments/${target.id}`).send({ text: fixed }).expect(404);
    await as('token-a').patch(`/api/recordings/${rec}/segments/${target.id}`).send({ text: '  ' }).expect(400);
    const res = await as('token-a').patch(`/api/recordings/${rec}/segments/${target.id}`).send({ text: fixed }).expect(200);
    expect(res.body as TranscriptSegmentItem).toMatchObject({ id: target.id, text: fixed, edited: true });
    const after = (await pool.query(`select id, content, embedding::text as e from public.chunks where recording_id = $1`, [rec])).rows;
    expect(after.map((c) => c.id)).toEqual(before.map((c) => c.id)); // the chunk keeps its id (and topic link)
    const changed = after.find((c) => c.content.includes(fixed))!;
    expect(changed).toBeDefined();
    expect(changed.content).not.toContain(SENTENCES[2]);
    expect(changed.e).not.toBe(before.find((c) => c.id === changed.id)!.e);
  });

  it('a failed embedding changes nothing', async () => {
    const failing = createApp({
      verifier,
      users: createUserService(pool),
      transcripts: createTranscriptService(pool, { embed: async () => { const { ServiceUnavailableError } = await import('../src/adapters/errors'); throw new ServiceUnavailableError('openrouter', 'down'); } }, 'test'),
    });
    const seg = (await pool.query(`select id, text from public.transcript_segments where recording_id = $1 and position = 0`, [rec])).rows[0];
    await request(failing).patch(`/api/recordings/${rec}/segments/${seg.id}`).set('Authorization', 'Bearer token-a').send({ text: 'نص جديد' }).expect(503);
    expect((await pool.query(`select text from public.transcript_segments where id = $1`, [seg.id])).rows[0].text).toBe(seg.text);
  });
});
