import type { Pool } from 'pg';
import type { MaterialErrorCode } from '@muaeen/shared';
import type { LLMAdapter } from '../../adapters/openrouter';
import type { FileStorage } from '../../adapters/storage';
import { loadPrompt } from '../../agents/prompts';
import { JobFailure, type JobHandler } from '../../jobs/runner';
import { repairLine, unusableReason } from './arabicText';
import { chunkUnits } from './chunker';
import { extractDocx, extractPdf, extractPptx, type Extracted } from './extractors';

const OCR_PROMPT_VERSION = 1;
const EMBED_BATCH = 64;

export interface IngestionDeps {
  pool: Pool;
  storage: FileStorage;
  llm: LLMAdapter;
  models: { ocr: string; embedding: string };
}

/** FR-17 outcomes: the job ends and the document says why, in the student's language. */
const NO_TEXT_CODES: ReadonlySet<MaterialErrorCode> = new Set(['scanned_pdf', 'garbled_text', 'unreadable_image', 'empty_document']);

/**
 * Ingestion job (Arch §5.2, §9.1 step 3; FR-14..FR-18; G6). Steps:
 *  - extract: download the original, extract text with its locations (OCR for
 *    images), repair the Arabic, judge whether it is usable, store the chunks
 *    without embeddings;
 *  - embed: fill in the missing embeddings in batches (resumable: chunks that
 *    already have one are not sent again — CON-6, NFR-38);
 *  - finish: mark the document ready.
 * Every step is safe to run again (NFR-28).
 */
export function createIngestionHandler(deps: IngestionDeps): JobHandler {
  const { pool, storage, llm, models } = deps;

  async function documentRow(id: string, userId: string) {
    const r = await pool.query<{ path: string; fileType: string; mimeType: string | null }>(
      `select storage_path as path, file_type as "fileType", mime_type as "mimeType" from public.documents where id = $1 and user_id = $2`,
      [id, userId],
    );
    return r.rows[0] ?? null;
  }

  async function extract(fileType: string, mimeType: string | null, data: Buffer): Promise<Extracted> {
    try {
      if (fileType === 'pdf') return await extractPdf(data);
      if (fileType === 'docx') return await extractDocx(data);
      if (fileType === 'pptx') return await extractPptx(data);
    } catch (err) {
      throw new JobFailure('damaged_file', `could not read the ${fileType}: ${(err as Error).message}`);
    }
    // Images: OCR through the vision model (FR-15, DECISIONS.md D3).
    const text = await llm.complete(models.ocr, loadPrompt('ocr', OCR_PROMPT_VERSION), {
      images: [{ data, mimeType: mimeType ?? 'image/png' }],
    });
    if (text.trim() === '[[NO_TEXT]]' || !text.trim()) throw new JobFailure('unreadable_image', 'OCR found no text');
    const repaired = text.split('\n').map(repairLine).join('\n').trim();
    return { units: [{ location: { kind: 'page', value: 1 }, text: repaired }], pageCount: 1, raw: text };
  }

  return {
    async run(ctx) {
      const docId = ctx.subjectId!;
      const doc = await documentRow(docId, ctx.userId);
      if (!doc) return; // removed meanwhile: nothing to do

      await pool.query(`update public.documents set extraction_status = 'processing', extraction_error = null where id = $1`, [docId]);

      await ctx.step('extract', async () => {
        const data = await storage.download(doc.path);
        const extracted = await extract(doc.fileType, doc.mimeType, data);
        if (doc.fileType !== 'image') {
          const reason = unusableReason(extracted.raw, extracted.pageCount);
          if (reason) throw new JobFailure(reason, `no usable text (${reason})`);
        }
        const chunks = chunkUnits(extracted.units);
        if (chunks.length === 0) throw new JobFailure('empty_document', 'no text after extraction');

        const client = await pool.connect();
        try {
          await client.query('begin');
          await client.query(`delete from public.chunks where document_id = $1`, [docId]); // a retried step starts clean
          await client.query(
            `insert into public.chunks (user_id, workspace_id, document_id, position, content, location)
             select $1, $2, $3, p, c, l from unnest($4::int[], $5::text[], $6::jsonb[]) as t(p, c, l)`,
            [ctx.userId, ctx.workspaceId, docId, chunks.map((_, i) => i), chunks.map((c) => c.content), chunks.map((c) => JSON.stringify(c.location))],
          );
          await client.query(`update public.documents set page_count = $2 where id = $1`, [docId, extracted.pageCount]);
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
            `select id, content from public.chunks where document_id = $1 and embedding is null order by position limit $2`,
            [docId, EMBED_BATCH],
          );
          if (pending.rows.length === 0) break;
          const vectors = await llm.embed(models.embedding, pending.rows.map((r) => r.content));
          await pool.query(
            `update public.chunks c set embedding = v.e::extensions.vector
             from unnest($1::uuid[], $2::text[]) as v(id, e) where c.id = v.id`,
            [pending.rows.map((r) => r.id), vectors.map((v) => `[${v.join(',')}]`)],
          );
        }
      });

      await ctx.step('finish', async () => {
        await pool.query(`update public.documents set extraction_status = 'completed', extraction_error = null where id = $1`, [docId]);
      });
    },

    async onFailed(ctx, code) {
      const status = NO_TEXT_CODES.has(code as MaterialErrorCode) ? 'no_text' : 'failed';
      await pool.query(`update public.documents set extraction_status = $2, extraction_error = $3 where id = $1`, [ctx.subjectId, status, code]);
    },
  };
}
