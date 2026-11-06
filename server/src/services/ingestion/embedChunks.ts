import type { Pool } from 'pg';
import type { LLMAdapter } from '../../adapters/openrouter';

const EMBED_BATCH = 64;

/**
 * Embeds the chunks of one document or recording that have no embedding yet
 * (FR-18, FR-22), a batch at a time. Safe to repeat: a step that is retried
 * continues with the chunks still missing.
 */
export async function embedPendingChunks(pool: Pool, llm: Pick<LLMAdapter, 'embed'>, model: string, source: { documentId: string } | { recordingId: string }): Promise<void> {
  const [column, id] = 'documentId' in source ? ['document_id', source.documentId] : ['recording_id', source.recordingId];
  for (;;) {
    const pending = await pool.query<{ id: string; content: string }>(
      `select id, content from public.chunks where ${column} = $1 and embedding is null order by position limit $2`,
      [id, EMBED_BATCH],
    );
    if (!pending.rows.length) return;
    const vectors = await llm.embed(pending.rows.map((r) => r.content), model);
    await pool.query(`update public.chunks c set embedding = v.e::extensions.vector from unnest($1::uuid[], $2::text[]) as v(id, e) where c.id = v.id`, [
      pending.rows.map((r) => r.id),
      vectors.map((v) => `[${v.join(',')}]`),
    ]);
  }
}
