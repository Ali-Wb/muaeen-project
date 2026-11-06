import { createHash, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { DocumentItem, RecordingItem, SignedFileLink, UploadRejection } from '@muaeen/shared';
import type { FileStorage } from '../../adapters/storage';
import { detectFile } from './fileTypes';
import { refreshContentHashes } from '../orchestrator/resultStore';


/** A refused upload with the reason the student is told (FR-13, NFR-24). */
export class UploadRejected extends Error {
  constructor(
    public readonly code: UploadRejection,
    public readonly status: number,
  ) {
    super(code);
    this.name = 'UploadRejected';
  }
}

const SIGNED_LINK_SECONDS = 10 * 60; // NFR-16: time-limited

const DOCUMENT_ITEM = `
  select d.id, d.file_name as "fileName", d.file_type as "fileType", d.size_bytes::float8 as "sizeBytes", d.page_count as "pageCount",
         d.extraction_status as "extractionStatus", d.extraction_error as "extractionError", d.uploaded_at as "uploadedAt",
         (select j.id from public.jobs j where j.subject_id = d.id order by j.created_at desc limit 1) as "jobId"
  from public.documents d`;

const RECORDING_ITEM = `
  select r.id, r.file_name as "fileName", r.mode, r.size_bytes::float8 as "sizeBytes", r.duration_sec::float8 as "durationSec",
         r.transcription_status as "transcriptionStatus", r.transcription_error as "transcriptionError", r.created_at as "createdAt",
         (select j.id from public.jobs j where j.subject_id = r.id order by j.created_at desc limit 1) as "jobId"
  from public.recordings r`;

/** Keeps the student's file name for display; never used in a storage path. */
function cleanFileName(name: string): string {
  const base = name.replace(/[\p{Cc}/\\]/gu, '').trim().slice(0, 200);
  return base || 'file';
}

/**
 * Material service (Arch §5.2 Ingestion, upload part; FR-11..FR-13, FR-19).
 * Every query is limited to the student's own workspace (FR-5).
 */
export function createMaterialService(pool: Pool, storage: FileStorage) {
  async function ownsWorkspace(userId: string, workspaceId: string): Promise<boolean> {
    const r = await pool.query(`select 1 from public.workspaces where id = $1 and user_id = $2`, [workspaceId, userId]);
    return r.rowCount === 1;
  }

  return {
    ownsWorkspace,

    /**
     * Stores one uploaded file unchanged (FR-19) and creates its row. Returns as
     * soon as the file is stored (Arch §9.1); processing is queued by the caller.
     */
    async upload(
      userId: string,
      workspaceId: string,
      expected: 'document' | 'audio',
      file: { originalName: string; data: Buffer },
    ): Promise<{ kind: 'document'; item: DocumentItem } | { kind: 'recording'; item: RecordingItem }> {
      if (file.data.length === 0) throw new UploadRejected('empty_file', 400);
      const detected = await detectFile(file.data);
      if (!detected) throw new UploadRejected('unsupported_type', 415);
      if (detected.kind !== expected) throw new UploadRejected('wrong_kind', 415);

      const sha = createHash('sha256').update(file.data).digest('hex');
      const table = detected.kind === 'document' ? 'documents' : 'recordings';
      const dup = await pool.query(`select 1 from public.${table} where workspace_id = $1 and user_id = $2 and content_sha256 = $3`, [
        workspaceId,
        userId,
        sha,
      ]);
      if (dup.rowCount) throw new UploadRejected('duplicate_file', 409); // FR-63: the same file is never processed twice

      const id = randomUUID();
      const path = `${userId}/${workspaceId}/${id}.${detected.ext}`;
      const fileName = cleanFileName(file.originalName);
      await storage.upload(path, file.data, detected.mimeType);
      try {
        if (detected.kind === 'document') {
          await pool.query(
            `insert into public.documents (id, user_id, workspace_id, file_name, file_type, storage_path, size_bytes, mime_type, content_sha256)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [id, userId, workspaceId, fileName, detected.fileType, path, file.data.length, detected.mimeType, sha],
          );
          const item = (await pool.query<DocumentItem>(`${DOCUMENT_ITEM} where d.id = $1`, [id])).rows[0]!;
          return { kind: 'document', item };
        }
        await pool.query(
          `insert into public.recordings (id, user_id, workspace_id, file_name, storage_path, mode, size_bytes, mime_type, content_sha256)
           values ($1, $2, $3, $4, $5, 'uploaded', $6, $7, $8)`,
          [id, userId, workspaceId, fileName, path, file.data.length, detected.mimeType, sha],
        );
        const item = (await pool.query<RecordingItem>(`${RECORDING_ITEM} where r.id = $1`, [id])).rows[0]!;
        return { kind: 'recording', item };
      } catch (err) {
        await storage.remove([path]).catch(() => undefined); // no orphan file
        throw err;
      }
    },

    async listDocuments(userId: string, workspaceId: string): Promise<DocumentItem[]> {
      const r = await pool.query<DocumentItem>(`${DOCUMENT_ITEM} where d.workspace_id = $1 and d.user_id = $2 order by d.uploaded_at desc`, [
        workspaceId,
        userId,
      ]);
      return r.rows;
    },

    async listRecordings(userId: string, workspaceId: string): Promise<RecordingItem[]> {
      const r = await pool.query<RecordingItem>(`${RECORDING_ITEM} where r.workspace_id = $1 and r.user_id = $2 order by r.created_at desc`, [
        workspaceId,
        userId,
      ]);
      return r.rows;
    },

    /** A time-limited link to the original file (FR-19, NFR-16). */
    async signedLink(userId: string, workspaceId: string, kind: 'document' | 'recording', id: string): Promise<SignedFileLink | null> {
      const table = kind === 'document' ? 'documents' : 'recordings';
      const typeColumn = kind === 'document' ? 'file_type' : `'audio'`;
      const r = await pool.query<{ path: string; name: string; type: string }>(
        `select storage_path as path, file_name as name, ${typeColumn} as type from public.${table}
         where id = $1 and workspace_id = $2 and user_id = $3 and storage_path is not null`,
        [id, workspaceId, userId],
      );
      const row = r.rows[0];
      if (!row) return null;
      // PDFs, images and audio open in the browser; PPTX and DOCX download under their own name.
      const disposition = row.type === 'pptx' || row.type === 'docx' ? 'attachment' : 'inline';
      const url = await storage.signedUrl(row.path, SIGNED_LINK_SECONDS, disposition === 'attachment' ? row.name : undefined);
      return { url, expiresAt: new Date(Date.now() + SIGNED_LINK_SECONDS * 1000).toISOString(), disposition };
    },

    /**
     * Removes a file and everything derived from it (FR-19), in one transaction:
     * its chunks, transcript segments and explanations go by cascade; then the
     * topics are re-hashed (G5), and a topic left without material loses the
     * content generated from it (summary, key concepts, glossary terms,
     * resources, quizzes and writing questions not yet attempted). The
     * student's own history — attempts and completion marks — is kept (G5); a
     * topic with no material and no history is deleted, then empty chapters.
     * Generated glossary terms located in the file go too, and the plan is
     * marked for regeneration. Returns the Storage path to remove, or null if
     * the file was not found.
     */
    async remove(userId: string, workspaceId: string, kind: 'document' | 'recording', id: string): Promise<string | null> {
      const table = kind === 'document' ? 'documents' : 'recordings';
      const sourceKey = kind === 'document' ? 'documentId' : 'recordingId';
      const c = await pool.connect();
      try {
        await c.query('begin');
        const before = await c.query<{ id: string }>(`select id from public.topics where workspace_id = $1 and user_id = $2 and content_hash is not null`, [workspaceId, userId]);
        const r = await c.query<{ path: string | null }>(`delete from public.${table} where id = $1 and workspace_id = $2 and user_id = $3 returning storage_path as path`, [
          id,
          workspaceId,
          userId,
        ]);
        if (r.rowCount === 0) {
          await c.query('rollback');
          return null;
        }
        await refreshContentHashes(c, userId, workspaceId);
        await c.query(`delete from public.glossary_terms where workspace_id = $1 and user_id = $2 and not is_manual and source_location ->> $3 = $4`, [workspaceId, userId, sourceKey, id]);
        const emptied = (
          await c.query<{ id: string }>(`select id from public.topics where id = any($1::uuid[]) and user_id = $2 and content_hash is null`, [before.rows.map((t) => t.id), userId])
        ).rows.map((t) => t.id);
        if (emptied.length) {
          await c.query(`update public.topics set summary_simplified_ar = null, summary_en = null, key_concepts = null, updated_at = now() where id = any($1::uuid[]) and user_id = $2`, [emptied, userId]);
          for (const t of ['glossary_terms', 'resources', 'topic_generation']) {
            await c.query(`delete from public.${t} where topic_id = any($1::uuid[]) and user_id = $2${t === 'glossary_terms' ? ' and not is_manual' : ''}`, [emptied, userId]);
          }
          await c.query(`delete from public.quizzes z where z.topic_id = any($1::uuid[]) and z.user_id = $2 and not exists (select 1 from public.quiz_attempts a where a.quiz_id = z.id)`, [emptied, userId]);
          await c.query(
            `delete from public.writing_questions w where w.topic_id = any($1::uuid[]) and w.user_id = $2 and not exists (select 1 from public.writing_attempts a where a.writing_question_id = w.id)`,
            [emptied, userId],
          );
          // Delete topics with no material and no history, then walk up: a chapter left empty goes too.
          let candidates = emptied;
          while (candidates.length) {
            const gone = await c.query<{ parentId: string | null }>(
              `delete from public.topics t where t.id = any($1::uuid[]) and t.user_id = $2 and t.content_hash is null and t.completed_at is null
                 and not exists (select 1 from public.topics k where k.parent_id = t.id)
                 and not exists (select 1 from public.quizzes z where z.topic_id = t.id)
                 and not exists (select 1 from public.writing_questions w where w.topic_id = t.id)
                 and not exists (select 1 from public.glossary_terms g where g.topic_id = t.id)
               returning t.parent_id as "parentId"`,
              [candidates, userId],
            );
            candidates = [...new Set(gone.rows.map((g) => g.parentId).filter((p): p is string => p !== null))];
          }
        }
        // FR-56: the plan was made with material that has changed.
        await c.query(`update public.study_configs set updated_at = now() where workspace_id = $1 and user_id = $2`, [workspaceId, userId]);
        await c.query('commit');
        return r.rows[0]!.path ?? '';
      } catch (err) {
        await c.query('rollback');
        throw err;
      } finally {
        c.release();
      }
    },
  };
}

export type MaterialService = ReturnType<typeof createMaterialService>;
