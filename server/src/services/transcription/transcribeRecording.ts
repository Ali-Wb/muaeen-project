import type { Pool } from 'pg';
import type { LLMAdapter } from '../../adapters/openrouter';
import type { FileStorage } from '../../adapters/storage';
import type { Agent } from '../../agents/agent';
import type { Transcript, TranscriptSegment, TranscriberInput } from '../../agents/transcriber';
import { JobFailure, type JobHandler } from '../../jobs/runner';
import { CHUNKING } from '../ingestion/chunker';
import { AudioUnreadable, toFlac } from '../audio/ffmpeg';

/**
 * The transcription job (Arch §9.1–9.2; FR-22, FR-23, G6, G14), for uploaded
 * recordings and for live ones once the student stops:
 *  - transcribe: the audio from Storage, through ffmpeg, to the Transcriber;
 *    the segments are stored (replacing any earlier ones);
 *  - chunk: consecutive segments become chunks whose location is their time
 *    range, so the transcript is material like any other (FR-23);
 *  - embed: the chunks' embeddings (resumable);
 *  - finish: the recording is ready, and a processing run starts (G6).
 * Each step's results are stored, so a job retried after a crash resumes.
 */
const EMBED_BATCH = 64;

/** Groups segments into chunks of about CHUNKING.targetChars, never splitting a segment. */
export function chunkSegments(segments: Array<Pick<TranscriptSegment, 'start' | 'end' | 'text'>>): Array<{ start: number; end: number; content: string }> {
  const out: Array<{ start: number; end: number; content: string }> = [];
  let cur: typeof segments = [];
  const flush = () => {
    if (!cur.length) return;
    out.push({ start: cur[0]!.start, end: cur.at(-1)!.end, content: cur.map((s) => s.text).join('\n') });
    cur = [];
  };
  let size = 0;
  for (const s of segments) {
    if (cur.length && size + s.text.length > CHUNKING.targetChars) {
      flush();
      size = 0;
    }
    cur.push(s);
    size += s.text.length + 1;
  }
  flush();
  return out;
}

export interface TranscriptionDeps {
  pool: Pool;
  storage: Pick<FileStorage, 'download'>;
  llm: LLMAdapter;
  transcriber: Agent<TranscriberInput, Transcript>;
  embeddingModel: string;
  /** G6: starts a processing run after the transcript is saved. */
  requestProcessing(userId: string, workspaceId: string): Promise<unknown>;
}

export function createTranscriptionHandler(deps: TranscriptionDeps): JobHandler {
  const { pool } = deps;
  return {
    async run(ctx) {
      const recordingId = ctx.subjectId!;
      const rec = await pool.query<{ storagePath: string | null }>(`select storage_path as "storagePath" from public.recordings where id = $1 and user_id = $2`, [recordingId, ctx.userId]);
      if (!rec.rows[0]) return; // deleted meanwhile
      if (!rec.rows[0].storagePath) throw new JobFailure('no_audio', 'the recording has no audio');
      await pool.query(`update public.recordings set transcription_status = 'processing', transcription_error = null where id = $1`, [recordingId]);

      await ctx.step('transcribe', async () => {
        const original = await deps.storage.download(rec.rows[0]!.storagePath!);
        let flac: { data: Buffer; durationSec: number };
        try {
          flac = await toFlac(original);
        } catch (err) {
          if (err instanceof AudioUnreadable) throw new JobFailure('unreadable_audio', err.message);
          throw err;
        }
        const r = await deps.transcriber.run({ data: { audio: flac.data, mimeType: 'audio/flac' }, context: { chunks: [] } });
        if (r.status !== 'ok') throw new JobFailure('internal', 'transcriber failed');
        const { segments } = r.output;
        if (!segments.length) throw new JobFailure('no_speech', 'no speech was recognised in the recording');
        const client = await pool.connect();
        try {
          await client.query('begin');
          await client.query(`delete from public.transcript_segments where recording_id = $1`, [recordingId]);
          await client.query(
            `insert into public.transcript_segments (user_id, workspace_id, recording_id, position, start_sec, end_sec, text, confidence, is_low_confidence)
             select $1, $2, $3, s.position, s.start_sec, s.end_sec, s.text, s.confidence, s.low
               from unnest($4::int[], $5::numeric[], $6::numeric[], $7::text[], $8::real[], $9::boolean[]) as s(position, start_sec, end_sec, text, confidence, low)`,
            [
              ctx.userId,
              ctx.workspaceId,
              recordingId,
              segments.map((s) => s.position),
              segments.map((s) => s.start),
              segments.map((s) => s.end),
              segments.map((s) => s.text),
              segments.map((s) => s.confidence),
              segments.map((s) => s.lowConfidence),
            ],
          );
          await client.query(`update public.recordings set duration_sec = $2 where id = $1`, [recordingId, Math.round(flac.durationSec * 1000) / 1000]);
          await client.query('commit');
        } catch (err) {
          await client.query('rollback');
          throw err;
        } finally {
          client.release();
        }
      });

      await ctx.step('chunk', async () => {
        const segs = await pool.query<{ start: number; end: number; text: string }>(
          `select start_sec::float as start, end_sec::float as "end", text from public.transcript_segments where recording_id = $1 order by position`,
          [recordingId],
        );
        const chunks = chunkSegments(segs.rows);
        const client = await pool.connect();
        try {
          await client.query('begin');
          await client.query(`delete from public.chunks where recording_id = $1`, [recordingId]);
          for (const [position, c] of chunks.entries()) {
            await client.query(`insert into public.chunks (user_id, workspace_id, recording_id, position, content, location) values ($1, $2, $3, $4, $5, $6)`, [
              ctx.userId,
              ctx.workspaceId,
              recordingId,
              position,
              c.content,
              JSON.stringify({ kind: 'time', value: Math.floor(c.start * 10) / 10, to: Math.ceil(c.end * 10) / 10 }),
            ]);
          }
          await client.query('commit');
        } catch (err) {
          await client.query('rollback');
          throw err;
        } finally {
          client.release();
        }
      });

      await ctx.step('embed', async () => {
        for (;;) {
          const pending = await pool.query<{ id: string; content: string }>(
            `select id, content from public.chunks where recording_id = $1 and embedding is null order by position limit $2`,
            [recordingId, EMBED_BATCH],
          );
          if (!pending.rows.length) break;
          const vectors = await deps.llm.embed(pending.rows.map((r) => r.content), deps.embeddingModel);
          await pool.query(`update public.chunks c set embedding = v.e::extensions.vector from unnest($1::uuid[], $2::text[]) as v(id, e) where c.id = v.id`, [
            pending.rows.map((r) => r.id),
            vectors.map((v) => `[${v.join(',')}]`),
          ]);
        }
      });

      await ctx.step('finish', async () => {
        await pool.query(`update public.recordings set transcription_status = 'completed', transcription_error = null where id = $1`, [recordingId]);
        // G6: the agent pipeline runs automatically after a lecture transcript is saved.
        await deps.requestProcessing(ctx.userId, ctx.workspaceId);
      });
    },

    async onFailed(ctx, code) {
      await pool.query(`update public.recordings set transcription_status = 'failed', transcription_error = $2 where id = $1`, [ctx.subjectId, code]);
    },
  };
}
