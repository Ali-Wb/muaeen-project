import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import type { FileStorage } from '../../adapters/storage';

/**
 * Live lecture recordings, the database side (Arch §9.2; FR-20, FR-21,
 * NFR-26, NFR-34). Every ~1-second chunk the browser sends is stored by its
 * sequence number before it is acknowledged, so a dropped connection or a
 * reload resumes on any API instance. When the student stops, the chunks are
 * joined into the recording's audio file and the batch transcription job is
 * queued: the transcript comes from the whole recording, so it has one time
 * base and no gap, whatever happened to the connection (NFR-26).
 */
export type LiveMime = 'audio/webm' | 'audio/mp4';

export function liveMime(mime: string): LiveMime | null {
  const base = mime.split(';')[0]!.trim().toLowerCase();
  return base === 'audio/webm' || base === 'audio/mp4' ? base : null;
}

export type OpenResult =
  | { status: 'ok'; recordingId: string; workspaceId: string; mime: LiveMime; maxSeq: number; storedBytes: number }
  | { status: 'not_found' | 'archived' | 'permission_required' | 'already_saved' | 'bad_format' };

export type FinishResult = { status: 'saved'; jobId: string } | { status: 'not_found' | 'empty' } | { status: 'missing_chunks'; missing: number[] };

export interface LiveDeps {
  pool: Pool;
  storage: Pick<FileStorage, 'upload' | 'remove'>;
  enqueue(input: { userId: string; workspaceId: string; kind: 'transcribe_recording'; subjectId: string }): Promise<string>;
}

/**
 * The container header of a recording's first chunk (WebM: everything before
 * the first Cluster; MP4: ftyp + moov before the first moof). A decoder that
 * resumes after a reconnect is primed with it, so it can read later chunks
 * without the first second of audio being decoded twice.
 */
export function initSegment(first: Buffer, mime: LiveMime): Buffer {
  if (mime === 'audio/webm') {
    const at = first.indexOf(Buffer.from([0x1f, 0x43, 0xb6, 0x75]));
    return at > 0 ? first.subarray(0, at) : first;
  }
  let at = 0;
  while (at + 8 <= first.length) {
    const size = first.readUInt32BE(at);
    const type = first.toString('latin1', at + 4, at + 8);
    if (type === 'moof' || type === 'mdat' || size < 8) break;
    at += size;
  }
  return at > 0 ? first.subarray(0, Math.min(at, first.length)) : first;
}

export function createLiveService({ pool, storage, enqueue }: LiveDeps) {
  return {
    /**
     * Starts a live recording, or resumes one after a dropped connection or a
     * reload. FR-21: a new recording needs the student's confirmation that the
     * lecturer allows it (stored as permission_confirmed).
     */
    async open(userId: string, input: { workspaceId: string; recordingId?: string | null; mime: string; permissionConfirmed: boolean; fileName: string }): Promise<OpenResult> {
      const mime = liveMime(input.mime);
      if (!mime) return { status: 'bad_format' };
      const ws = await pool.query<{ archived: boolean }>(`select archived from public.workspaces where id = $1 and user_id = $2`, [input.workspaceId, userId]);
      if (!ws.rows[0]) return { status: 'not_found' };
      if (ws.rows[0].archived) return { status: 'archived' };
      if (input.recordingId) {
        const r = await pool.query<{ saved: boolean; mime: string | null }>(
          `select storage_path is not null as saved, live_mime_type as mime from public.recordings
            where id = $1 and workspace_id = $2 and user_id = $3 and mode = 'live'`,
          [input.recordingId, input.workspaceId, userId],
        );
        const row = r.rows[0];
        if (!row) return { status: 'not_found' };
        if (row.saved) return { status: 'already_saved' };
        if (row.mime !== mime) return { status: 'bad_format' };
        const s = await pool.query<{ maxSeq: number; bytes: number }>(
          `select coalesce(max(seq), -1)::int as "maxSeq", coalesce(sum(length(data)), 0)::float8 as bytes from public.live_chunks where recording_id = $1 and user_id = $2`,
          [input.recordingId, userId],
        );
        return { status: 'ok', recordingId: input.recordingId, workspaceId: input.workspaceId, mime, maxSeq: s.rows[0]!.maxSeq, storedBytes: s.rows[0]!.bytes };
      }
      if (!input.permissionConfirmed) return { status: 'permission_required' };
      const r = await pool.query<{ id: string }>(
        `insert into public.recordings (user_id, workspace_id, file_name, mode, permission_confirmed, live_mime_type)
         values ($1, $2, $3, 'live', true, $4) returning id`,
        [userId, input.workspaceId, input.fileName, mime],
      );
      return { status: 'ok', recordingId: r.rows[0]!.id, workspaceId: input.workspaceId, mime, maxSeq: -1, storedBytes: 0 };
    },

    /** Stores one chunk (a resent chunk is ignored). Returns once it is safely stored, so it can be acknowledged. */
    /** Stores a chunk once; false when it was already stored (a resend after a lost acknowledgement). */
    async storeChunk(userId: string, workspaceId: string, recordingId: string, seq: number, data: Buffer): Promise<boolean> {
      const r = await pool.query(
        `insert into public.live_chunks (recording_id, seq, user_id, workspace_id, data) values ($1, $2, $3, $4, $5) on conflict (recording_id, seq) do nothing`,
        [recordingId, seq, userId, workspaceId, data],
      );
      return r.rowCount === 1;
    },

    async firstChunk(userId: string, recordingId: string): Promise<Buffer | null> {
      const r = await pool.query<{ data: Buffer }>(`select data from public.live_chunks where recording_id = $1 and user_id = $2 and seq = 0`, [recordingId, userId]);
      return r.rows[0]?.data ?? null;
    },

    /**
     * The student stopped: the chunks become the recording's audio in Storage
     * (FR-19), and transcription, ingestion and a processing run are queued
     * (FR-22, FR-23, G6). Safe to call again: a saved recording returns its job.
     */
    async finish(userId: string, recordingId: string): Promise<FinishResult> {
      const rec = await pool.query<{ workspaceId: string; path: string | null; mime: LiveMime | null }>(
        `select workspace_id as "workspaceId", storage_path as path, live_mime_type as mime from public.recordings where id = $1 and user_id = $2 and mode = 'live'`,
        [recordingId, userId],
      );
      const row = rec.rows[0];
      if (!row) return { status: 'not_found' };
      if (row.path) {
        const job = await pool.query<{ id: string }>(`select id from public.jobs where subject_id = $1 and user_id = $2 order by created_at desc limit 1`, [recordingId, userId]);
        if (job.rows[0]) return { status: 'saved', jobId: job.rows[0].id };
        return { status: 'saved', jobId: await enqueue({ userId, workspaceId: row.workspaceId, kind: 'transcribe_recording', subjectId: recordingId }) };
      }
      const chunks = await pool.query<{ seq: number; data: Buffer }>(`select seq, data from public.live_chunks where recording_id = $1 and user_id = $2 order by seq`, [
        recordingId,
        userId,
      ]);
      if (!chunks.rows.length) {
        // Nothing was recorded: no empty recording is left behind.
        await pool.query(`delete from public.recordings where id = $1 and user_id = $2`, [recordingId, userId]);
        return { status: 'empty' };
      }
      const last = chunks.rows.at(-1)!.seq;
      const have = new Set(chunks.rows.map((c) => c.seq));
      const missing = Array.from({ length: last + 1 }, (_, i) => i).filter((i) => !have.has(i));
      if (missing.length) return { status: 'missing_chunks', missing: missing.slice(0, 100) };

      const audio = Buffer.concat(chunks.rows.map((c) => c.data));
      const mime = row.mime ?? 'audio/webm';
      const path = `${userId}/${row.workspaceId}/${recordingId}.${mime === 'audio/mp4' ? 'm4a' : 'webm'}`;
      await storage.remove([path]).catch(() => undefined); // an earlier attempt may have stored it already
      await storage.upload(path, audio, mime);
      const client = await pool.connect();
      try {
        await client.query('begin');
        await client.query(`update public.recordings set storage_path = $3, size_bytes = $4, mime_type = $5, content_sha256 = $6 where id = $1 and user_id = $2`, [
          recordingId,
          userId,
          path,
          audio.length,
          mime,
          createHash('sha256').update(audio).digest('hex'),
        ]);
        await client.query(`delete from public.live_chunks where recording_id = $1`, [recordingId]);
        await client.query('commit');
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }
      const jobId = await enqueue({ userId, workspaceId: row.workspaceId, kind: 'transcribe_recording', subjectId: recordingId });
      return { status: 'saved', jobId };
    },
  };
}

export type LiveService = ReturnType<typeof createLiveService>;
