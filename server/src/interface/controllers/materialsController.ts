import { Router, type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import type { FileStorage } from '../../adapters/storage';
import type { RunnableKind } from '../../jobs/definitions';
import { UploadRejected, type MaterialService } from '../../services/materials/materialService';
import { currentUser } from '../middleware/auth';
import { badRequest, notFound, uuidParam } from '../http/validation';
import { wrap } from '../http/wrap';

export interface MaterialRoutesDeps {
  materials: MaterialService;
  storage: Pick<FileStorage, 'remove'>;
  maxUploadBytes: number;
  enqueue(input: { userId: string; workspaceId: string; kind: RunnableKind; subjectId: string }): Promise<string>;
  cleanupLater(paths: string[]): Promise<void>;
}

/**
 * /api/workspaces/:id/documents and /api/workspaces/:id/recordings (Arch §8;
 * FR-11..FR-13, FR-19). One file per request, so each file gets its own
 * progress bar and its own answer.
 */
export function materialRoutes(deps: MaterialRoutesDeps): Router {
  const { materials, maxUploadBytes } = deps;
  const r = Router({ mergeParams: true });
  const limitMb = Math.round(maxUploadBytes / (1024 * 1024));
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: maxUploadBytes, files: 1, fields: 0 } }).single('file');

  /** Resolves :id to a workspace the student owns, or answers 404 (FR-5). */
  async function workspaceOf(req: Request, res: Response): Promise<string | null> {
    const id = uuidParam.safeParse(req.params.id);
    if (!id.success || !(await materials.ownsWorkspace(currentUser(res).id, id.data))) {
      notFound(res, 'Workspace not found');
      return null;
    }
    return id.data;
  }

  function receive(expected: 'document' | 'audio') {
    return wrap(async (req, res) => {
      const workspaceId = await workspaceOf(req, res);
      if (!workspaceId) return;
      // Parse the multipart body only for an owned workspace.
      const err = await new Promise<unknown>((resolve) => upload(req, res, resolve as (e?: unknown) => void));
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: { code: 'file_too_large', message: `Larger than ${limitMb} MB`, limitMb } });
        return;
      }
      // Any other refusal by the multipart parser (a second file, an extra field) is the request's fault.
      if (err instanceof multer.MulterError) return badRequest(res, err.message);
      if (err) throw err;
      if (!req.file) {
        res.status(400).json({ error: { code: 'empty_file', message: 'No file in the request' } });
        return;
      }
      const userId = currentUser(res).id;
      try {
        // Browsers send multipart file names as Latin-1; restore UTF-8 (Arabic file names).
        const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
        const result = await materials.upload(userId, workspaceId, expected, { originalName, data: req.file.buffer });
        try {
          // G6: extraction and embedding (FR-22: transcription for a recording) start automatically after each upload.
          const kind = result.kind === 'document' ? 'ingest_document' : 'transcribe_recording';
          result.item.jobId = await deps.enqueue({ userId, workspaceId, kind, subjectId: result.item.id });
        } catch (queueError) {
          // A file whose processing could not be queued is not kept: the student uploads it again.
          const path = await materials.remove(userId, workspaceId, result.kind, result.item.id);
          if (path) await deps.storage.remove([path]).catch(() => deps.cleanupLater([path]));
          throw queueError;
        }
        res.status(201).json(result);
      } catch (e) {
        if (e instanceof UploadRejected) {
          res.status(e.status).json({ error: { code: e.code, message: e.code, limitMb } });
          return;
        }
        throw e;
      }
    });
  }

  r.get('/documents', wrap(async (req, res) => {
    const workspaceId = await workspaceOf(req, res);
    if (workspaceId) res.json(await materials.listDocuments(currentUser(res).id, workspaceId));
  }));
  r.post('/documents', receive('document'));

  r.get('/recordings', wrap(async (req, res) => {
    const workspaceId = await workspaceOf(req, res);
    if (workspaceId) res.json(await materials.listRecordings(currentUser(res).id, workspaceId));
  }));
  r.post('/recordings', receive('audio'));

  for (const [segment, kind] of [['documents', 'document'], ['recordings', 'recording']] as const) {
    // FR-19: view or download the original through a time-limited link.
    r.get(`/${segment}/:itemId/file`, wrap(async (req: Request, res: Response) => {
      const workspaceId = await workspaceOf(req, res);
      if (!workspaceId) return;
      const itemId = uuidParam.safeParse(req.params.itemId);
      const link = itemId.success ? await materials.signedLink(currentUser(res).id, workspaceId, kind, itemId.data) : null;
      if (!link) return notFound(res, 'File not found');
      res.json(link);
    }));

    // FR-19: remove the file with everything derived from it.
    r.delete(`/${segment}/:itemId`, wrap(async (req: Request, res: Response, _next: NextFunction) => {
      const workspaceId = await workspaceOf(req, res);
      if (!workspaceId) return;
      const itemId = uuidParam.safeParse(req.params.itemId);
      const path = itemId.success ? await materials.remove(currentUser(res).id, workspaceId, kind, itemId.data) : null;
      if (path === null) return notFound(res, 'File not found');
      if (path) {
        try {
          await deps.storage.remove([path]);
        } catch {
          await deps.cleanupLater([path]);
        }
      }
      res.status(204).end();
    }));
  }

  return r;
}
