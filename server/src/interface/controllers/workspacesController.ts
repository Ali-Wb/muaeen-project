import { Router } from 'express';
import type { FileStorage } from '../../adapters/storage';
import type { WorkspaceService } from '../../services/workspaceService';
import { currentUser } from '../middleware/auth';
import { wrap } from '../http/wrap';
import { badRequest, createWorkspaceBody, issues, notFound, studentToday, studyConfigBody, updateWorkspaceBody, uuidParam } from '../http/validation';

export interface WorkspaceRoutesDeps {
  workspaces: WorkspaceService;
  storage: Pick<FileStorage, 'remove'>;
  /** Queues Storage files for removal when removing them now fails. */
  cleanupLater(paths: string[]): Promise<void>;
}

/** /api/workspaces and /api/workspaces/:id/config (Arch §8; FR-8..FR-10, FR-51..FR-54). */
export function workspaceRoutes({ workspaces, storage, cleanupLater }: WorkspaceRoutesDeps): Router {
  const r = Router();

  r.get('/', wrap(async (_req, res) => {
    res.json(await workspaces.list(currentUser(res).id, studentToday(_req)));
  }));

  r.post('/', wrap(async (req, res) => {
    const body = createWorkspaceBody.safeParse(req.body);
    if (!body.success) return badRequest(res, issues(body.error));
    res.status(201).json(await workspaces.create(currentUser(res).id, body.data));
  }));

  r.get('/:id', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    const w = id.success ? await workspaces.get(currentUser(res).id, id.data, studentToday(req)) : null;
    if (!w) return notFound(res, 'Workspace not found');
    res.json(w);
  }));

  r.patch('/:id', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    if (!id.success) return notFound(res, 'Workspace not found');
    const body = updateWorkspaceBody.safeParse(req.body);
    if (!body.success) return badRequest(res, issues(body.error));
    const w = await workspaces.update(currentUser(res).id, id.data, body.data);
    if (!w) return notFound(res, 'Workspace not found');
    res.json(w);
  }));

  // FR-10: delete the workspace, all its rows (cascade) and its files.
  r.delete('/:id', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    const paths = id.success ? await workspaces.delete(currentUser(res).id, id.data) : null;
    if (!paths) return notFound(res, 'Workspace not found');
    try {
      await storage.remove(paths);
    } catch {
      await cleanupLater(paths); // the rows are gone; the worker keeps trying to remove the files
    }
    res.status(204).end();
  }));

  r.get('/:id/config', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    const c = id.success ? await workspaces.getConfig(currentUser(res).id, id.data) : null;
    if (!c) return notFound(res, 'Workspace not found');
    res.json(c);
  }));

  r.put('/:id/config', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    if (!id.success) return notFound(res, 'Workspace not found');
    const body = studyConfigBody.safeParse(req.body);
    if (!body.success) return badRequest(res, issues(body.error));
    // FR-51: the exam date may not be in the past (the student's today).
    if (body.data.examDate && body.data.examDate < studentToday(req)) {
      res.status(400).json({ error: { code: 'bad_request', message: 'exam_date_in_past' } });
      return;
    }
    const c = await workspaces.setConfig(currentUser(res).id, id.data, body.data);
    if (!c) return notFound(res, 'Workspace not found');
    res.json(c);
  }));

  return r;
}

