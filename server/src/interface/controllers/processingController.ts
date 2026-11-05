import { Router } from 'express';
import type { ProcessingService } from '../../services/orchestrator/processingService';
import { currentUser } from '../middleware/auth';
import { notFound, studentToday, uuidParam } from '../http/validation';
import { wrap } from '../http/wrap';

/** POST /api/workspaces/:id/process — "Build study environment" (FR-57; Arch §8: 202 + job id). */
export function workspaceProcessRoute(processing: ProcessingService): Router {
  const r = Router({ mergeParams: true });
  r.post('/process', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    if (!id.success) return notFound(res, 'Workspace not found');
    const result = await processing.requestProcessing(currentUser(res).id, id.data, studentToday(req));
    if (result.status === 'not_found') return notFound(res, 'Workspace not found');
    if (result.status === 'archived') return void res.status(409).json({ error: { code: 'archived', message: 'Archived courses are read-only' } });
    if (result.status === 'no_material') return void res.status(409).json({ error: { code: 'no_material', message: 'Upload material first' } });
    res.status(202).json({ jobId: result.jobId });
  }));

  /** POST /api/workspaces/:id/plan — regenerate only the study plan (FR-56, FR-76). */
  r.post('/plan', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    if (!id.success) return notFound(res, 'Workspace not found');
    const result = await processing.requestPlan(currentUser(res).id, id.data, studentToday(req));
    if (result.status === 'not_found') return notFound(res, 'Workspace not found');
    if (result.status === 'archived') return void res.status(409).json({ error: { code: 'archived', message: 'Archived courses are read-only' } });
    if (result.status === 'no_topics') return void res.status(409).json({ error: { code: 'no_topics', message: 'Build the study environment first' } });
    if (result.status === 'no_material') return notFound(res, 'Workspace not found');
    res.status(202).json({ jobId: result.jobId });
  }));

  /** GET /api/workspaces/:id/plan — the current plan's summary and fit check (FR-77). */
  r.get('/plan', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    if (!id.success) return notFound(res, 'Workspace not found');
    const owns = await processing.ownsWorkspace(currentUser(res).id, id.data);
    if (!owns) return notFound(res, 'Workspace not found');
    res.json(await processing.currentPlan(currentUser(res).id, id.data, studentToday(req)));
  }));
  return r;
}

/** POST /api/jobs/:id/retry — retry one failed agent of a run; `id` is the agent's job (FR-62). */
export function agentRetryRoute(processing: ProcessingService): Router {
  const r = Router();
  r.post('/:id/retry', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    if (!id.success) return notFound(res, 'Job not found');
    const result = await processing.retryAgent(currentUser(res).id, id.data);
    if (result.status === 'not_found') return notFound(res, 'Job not found');
    if (result.status === 'not_retryable') return void res.status(409).json({ error: { code: 'not_retryable', message: 'Only a failed agent can be retried' } });
    res.status(202).json({ jobId: result.jobId });
  }));
  return r;
}
