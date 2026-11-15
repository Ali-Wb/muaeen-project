import type { Pool } from 'pg';
import type { MaterialLocation } from '@muaeen/shared';
import type { LLMAdapter } from '../../adapters/openrouter';
import type { SourceChunk } from '../../guard/contentIntegrityGuard';

/**
 * Retrieval service (Arch §5.2; FR-30, FR-49, FR-66, FR-71): finds the chunks
 * of the student's own material most relevant to a question or passage, by
 * vector similarity (match_chunks over pgvector), filtered by the student and
 * the workspace and optionally limited to one topic.
 */
export interface Scope {
  userId: string;
  workspaceId: string;
  /** FR-71: only this topic's chunks. */
  topicId?: string | null;
}

export interface RetrievedChunk extends SourceChunk {
  topicId: string | null;
  fileName: string;
  similarity: number;
}

const ROW = `c.id, c.content, c.document_id as "documentId", c.recording_id as "recordingId", c.topic_id as "topicId", c.location,
             coalesce(d.file_name, r.file_name) as "fileName"`;

/**
 * `minSimilarity` (RETRIEVAL_MIN_SIMILARITY, G19, DECISIONS.md D29): below this
 * cosine similarity a chunk is not "relevant" to a question (FR-68).
 */
export function createRetrievalService(pool: Pool, llm: LLMAdapter, embeddingModel: string, minSimilarity: number) {
  return {
    async findRelevant(scope: Scope, query: string, options: { limit?: number; minSimilarity?: number } = {}): Promise<RetrievedChunk[]> {
      const [embedding] = await llm.embed([query], embeddingModel);
      const r = await pool.query<RetrievedChunk>(
        `select ${ROW}, m.similarity
           from public.match_chunks($1, $2, $3::extensions.vector, $4, $5) m
           join public.chunks c on c.id = m.id
           left join public.documents d on d.id = c.document_id
           left join public.recordings r on r.id = c.recording_id
          where c.user_id = $2
          order by m.similarity desc`,
        [scope.workspaceId, scope.userId, `[${embedding!.join(',')}]`, options.limit ?? 8, scope.topicId ?? null],
      );
      const min = options.minSimilarity ?? minSimilarity;
      const relevant = r.rows.filter((c) => c.similarity >= min);
      // Why nothing was found is logged (numbers only, never the student's text), so a threshold that is too strict can be seen.
      if (!relevant.length) {
        const best = r.rows[0]?.similarity;
        console.info(`[retrieval] nothing relevant: ${r.rows.length} chunks searched, best similarity ${best === undefined ? 'n/a' : best.toFixed(3)}, threshold ${min} (RETRIEVAL_MIN_SIMILARITY)`);
      }
      return relevant;
    },

    /** The chunk and its neighbours in the same file, in order: the passage's surroundings (Arch §9.3). */
    async around(scope: Scope, chunkId: string, radius = 1): Promise<RetrievedChunk[]> {
      const r = await pool.query<RetrievedChunk>(
        `with me as (select document_id, recording_id, position from public.chunks where id = $1 and user_id = $2 and workspace_id = $3)
         select ${ROW}, 1::float as similarity
           from public.chunks c join me on (c.document_id is not distinct from me.document_id and c.recording_id is not distinct from me.recording_id)
           left join public.documents d on d.id = c.document_id
           left join public.recordings r on r.id = c.recording_id
          where c.user_id = $2 and c.workspace_id = $3 and abs(c.position - me.position) <= $4
          order by c.position`,
        [chunkId, scope.userId, scope.workspaceId, radius],
      );
      return r.rows;
    },
  };
}

export type RetrievalService = ReturnType<typeof createRetrievalService>;

/** "lecture.pdf, page 3" for an agent's prompt. */
export function chunkLabel(c: { fileName: string; location: MaterialLocation | SourceChunk['location'] }): string {
  const l = c.location as { kind: string; value: number; to?: number };
  const place = l.kind === 'time' ? `time ${Math.floor(l.value / 60)}:${String(Math.floor(l.value % 60)).padStart(2, '0')}` : `${l.kind} ${l.value}${l.to !== undefined && l.to !== l.value ? `-${l.to}` : ''}`;
  return `${c.fileName}, ${place}`;
}
