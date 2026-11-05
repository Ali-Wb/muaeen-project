import type { Pool } from 'pg';
import type { RecordingTranscript, TranscriptSegmentItem } from '@muaeen/shared';
import type { LLMAdapter } from '../../adapters/openrouter';

/**
 * Transcript reading and correction (FR-24..FR-26, G9). Every query is limited
 * to the student's own recordings (FR-5).
 */
export function createTranscriptService(pool: Pool, llm: Pick<LLMAdapter, 'embed'>, embeddingModel: string) {
  return {
    async transcript(userId: string, recordingId: string): Promise<RecordingTranscript | null> {
      const rec = await pool.query<Omit<RecordingTranscript, 'segments'>>(
        `select id, workspace_id as "workspaceId", file_name as "fileName", mode, duration_sec::float8 as "durationSec", transcription_status as status
           from public.recordings where id = $1 and user_id = $2`,
        [recordingId, userId],
      );
      if (!rec.rows[0]) return null;
      const segs = await pool.query<TranscriptSegmentItem>(
        `select s.id, s.position, s.start_sec::float8 as start, s.end_sec::float8 as "end", s.text, s.confidence, s.is_low_confidence as "lowConfidence", s.edited,
                (select c.id from public.chunks c
                  where c.recording_id = s.recording_id and (s.start_sec + s.end_sec) / 2 between (c.location->>'value')::numeric and (c.location->>'to')::numeric
                  order by c.position limit 1) as "chunkId"
           from public.transcript_segments s where s.recording_id = $1 and s.user_id = $2 order by s.position`,
        [recordingId, userId],
      );
      return { ...rec.rows[0], segments: segs.rows };
    },

    /**
     * G9 (FR-25): the student corrects a segment's text. The segment is updated,
     * the chunk that holds it is rebuilt and re-embedded, so retrieval and the
     * Source tab use the corrected words; agents are not re-run. The embedding
     * is made first, so a failure changes nothing.
     */
    async correctSegment(userId: string, recordingId: string, segmentId: string, text: string): Promise<TranscriptSegmentItem | null> {
      const seg = await pool.query<{ start: number; end: number }>(
        `select start_sec::float8 as start, end_sec::float8 as "end" from public.transcript_segments where id = $1 and recording_id = $2 and user_id = $3`,
        [segmentId, recordingId, userId],
      );
      const s = seg.rows[0];
      if (!s) return null;
      const mid = (s.start + s.end) / 2;
      // A chunk's location is the time range of its segments (FR-23); a segment belongs to the chunk around its midpoint.
      const chunk = await pool.query<{ id: string; from: number; to: number }>(
        `select id, (location->>'value')::float8 as "from", (location->>'to')::float8 as "to" from public.chunks
          where recording_id = $1 and user_id = $2 and (location->>'value')::float8 <= $3 and (location->>'to')::float8 >= $3
          order by position limit 1`,
        [recordingId, userId, mid],
      );
      const c = chunk.rows[0];
      let content: string | null = null;
      let vector: number[] | null = null;
      if (c) {
        const members = await pool.query<{ id: string; text: string }>(
          `select id, text from public.transcript_segments
            where recording_id = $1 and user_id = $2 and (start_sec + end_sec) / 2 between $3 and $4 order by position`,
          [recordingId, userId, c.from, c.to],
        );
        content = members.rows.map((m) => (m.id === segmentId ? text : m.text)).join('\n');
        vector = (await llm.embed([content], embeddingModel))[0] ?? null;
      }
      const client = await pool.connect();
      try {
        await client.query('begin');
        const updated = await client.query<TranscriptSegmentItem>(
          `update public.transcript_segments set text = $4, edited = true where id = $1 and recording_id = $2 and user_id = $3
           returning id, position, start_sec::float8 as start, end_sec::float8 as "end", text, confidence, is_low_confidence as "lowConfidence", edited, $5::uuid as "chunkId"`,
          [segmentId, recordingId, userId, text, c?.id ?? null],
        );
        if (c && content !== null && vector) {
          await client.query(`update public.chunks set content = $3, embedding = $4::extensions.vector where id = $1 and user_id = $2`, [
            c.id,
            userId,
            content,
            `[${vector.join(',')}]`,
          ]);
        }
        await client.query('commit');
        return updated.rows[0] ?? null;
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }
    },
  };
}

export type TranscriptService = ReturnType<typeof createTranscriptService>;
