import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { CHAT_QUESTION_MAX, EXPLAIN_PASSAGE_MAX, WRITING_ANSWER_MAX, WRITING_ANSWER_MIN } from '@muaeen/shared';
import { ServiceUnavailableError } from '../../adapters/errors';
import { OnDemandError, type OnDemandService, type Send } from '../../services/onDemandService';
import { currentUser } from '../middleware/auth';
import { badRequest, issues, notFound, uuidParam } from '../http/validation';
import { openEventStream } from '../streaming/gateway';
import { wrap } from '../http/wrap';

const explainBody = z.strictObject({
  passage: z.string().trim().min(2).max(EXPLAIN_PASSAGE_MAX),
  topicId: z.uuid().nullable().optional(),
  chunkId: z.uuid().nullable().optional(),
});
const chatBody = z.strictObject({ question: z.string().trim().min(2).max(CHAT_QUESTION_MAX), topicId: z.uuid().nullable().optional() });
const answerBody = z.strictObject({ answer: z.string().trim().min(WRITING_ANSWER_MIN).max(WRITING_ANSWER_MAX) });

/** Streams one answer (Arch §8: SSE). The model stops when the student goes away. */
async function stream(req: Request, res: Response, work: (send: Send, signal: AbortSignal) => Promise<void>): Promise<void> {
  const controller = new AbortController();
  res.on('close', () => controller.abort());
  const send = openEventStream(res);
  try {
    await work(send, controller.signal);
  } catch (err) {
    if (!controller.signal.aborted) {
      const code = err instanceof OnDemandError ? err.code : err instanceof ServiceUnavailableError ? 'service_unavailable' : 'internal';
      if (code === 'internal') console.error('[api] on-demand answer failed:', err instanceof Error ? err.message : err);
      send('error', { code });
    }
  } finally {
    res.end();
  }
}

/** /api/workspaces/:id/explain and /chat (Arch §9.3, §9.4). */
export function workspaceOnDemandRoutes(service: OnDemandService): Router {
  const r = Router({ mergeParams: true });

  // FR-27, FR-28: explain a selected passage.
  r.post('/explain', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    const body = explainBody.safeParse(req.body);
    if (!id.success) return notFound(res, 'Workspace not found');
    if (!body.success) return badRequest(res, issues(body.error));
    const userId = currentUser(res).id;
    if (!(await service.ownsWorkspace(userId, id.data))) return notFound(res, 'Workspace not found');
    await stream(req, res, (send, signal) => service.explain(userId, id.data, body.data, send, signal));
  }));

  // FR-66..FR-71: ask the tutor.
  r.post('/chat', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    const body = chatBody.safeParse(req.body);
    if (!id.success) return notFound(res, 'Workspace not found');
    if (!body.success) return badRequest(res, issues(body.error));
    const userId = currentUser(res).id;
    if (!(await service.ownsWorkspace(userId, id.data))) return notFound(res, 'Workspace not found');
    await stream(req, res, (send, signal) => service.chat(userId, id.data, body.data, send, signal));
  }));

  r.get('/chat', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    const history = id.success ? await service.history(currentUser(res).id, id.data) : null;
    if (!history) return notFound(res, 'Workspace not found');
    res.json(history);
  }));
  return r;
}

/** /api/topics/:id/explanations and /api/topics/:id/writing. */
export function topicOnDemandRoutes(service: OnDemandService): Router {
  const r = Router();
  r.get('/:id/explanations', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    const list = id.success ? await service.explanations(currentUser(res).id, id.data) : null;
    if (!list) return notFound(res, 'Topic not found');
    res.json(list);
  }));
  r.get('/:id/writing', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    const list = id.success ? await service.writingQuestions(currentUser(res).id, id.data) : null;
    if (!list) return notFound(res, 'Topic not found');
    res.json(list);
  }));
  return r;
}

/** /api/writing/:id and /api/writing/:id/attempts (Arch §9.5; FR-39..FR-44). */
export function writingRoutes(service: OnDemandService): Router {
  const r = Router();
  r.get('/:id', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    const q = id.success ? await service.writingQuestion(currentUser(res).id, id.data) : null;
    if (!q) return notFound(res, 'Question not found');
    res.json(q);
  }));
  r.post('/:id/attempts', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    if (!id.success) return notFound(res, 'Question not found');
    const body = answerBody.safeParse(req.body);
    if (!body.success) return badRequest(res, issues(body.error));
    try {
      res.status(201).json(await service.submitWriting(currentUser(res).id, id.data, body.data.answer));
    } catch (err) {
      if (err instanceof OnDemandError && err.code === 'not_found') return notFound(res, 'Question not found');
      if (err instanceof ServiceUnavailableError) return void res.status(503).json({ error: { code: 'service_unavailable', message: 'The AI service is not available now' } });
      throw err;
    }
  }));
  return r;
}
