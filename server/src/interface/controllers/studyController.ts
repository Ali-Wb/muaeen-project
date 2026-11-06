import { Router } from 'express';
import { z } from 'zod';
import { GLOSSARY_NOTE_MAX, GLOSSARY_TERM_MAX } from '@muaeen/shared';
import type { StudyService } from '../../services/studyService';
import { currentUser } from '../middleware/auth';
import { badRequest, issues, notFound, studentToday, uuidParam } from '../http/validation';
import { wrap } from '../http/wrap';

const addTermBody = z.strictObject({
  term: z.string().trim().min(1).max(GLOSSARY_TERM_MAX),
  topicId: z.uuid().nullable().optional(),
  notesAr: z.string().max(GLOSSARY_NOTE_MAX).optional(),
  notesEn: z.string().max(GLOSSARY_NOTE_MAX).optional(),
});
const topicBody = z.strictObject({ completed: z.boolean().optional(), priority: z.enum(['normal', 'high', 'excluded']).optional() }).refine((b) => b.completed !== undefined || b.priority !== undefined, { error: 'completed or priority is required' });

/** /api/workspaces/:id/study and /api/workspaces/:id/glossary (Arch §4.2; FR-33..FR-37, FR-75). */
export function workspaceStudyRoutes(study: StudyService): Router {
  const r = Router({ mergeParams: true });
  r.get('/study', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    const env = id.success ? await study.environment(currentUser(res).id, id.data, studentToday(req)) : null;
    if (!env) return notFound(res, 'Workspace not found');
    res.json(env);
  }));
  r.post('/glossary', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    if (!id.success) return notFound(res, 'Workspace not found');
    const body = addTermBody.safeParse(req.body);
    if (!body.success) return badRequest(res, issues(body.error));
    const result = await study.addTerm(currentUser(res).id, id.data, body.data);
    if (result === 'not_found') return notFound(res, 'Workspace not found');
    if (result === 'duplicate') return void res.status(409).json({ error: { code: 'duplicate_term', message: 'The term is already in the glossary' } });
    res.status(201).json(result);
  }));
  return r;
}

/** /api/topics/:id (FR-16, FR-29, FR-64, FR-74). */
export function topicRoutes(study: StudyService): Router {
  const r = Router();
  r.get('/:id', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    const topic = id.success ? await study.topic(currentUser(res).id, id.data) : null;
    if (!topic) return notFound(res, 'Topic not found');
    res.json(topic);
  }));
  r.patch('/:id', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    if (!id.success) return notFound(res, 'Topic not found');
    const body = topicBody.safeParse(req.body);
    if (!body.success) return badRequest(res, issues(body.error));
    const userId = currentUser(res).id;
    // FR-74: studied or not; FR-55: priority or excluded.
    if (body.data.completed !== undefined && !(await study.setCompleted(userId, id.data, body.data.completed))) return notFound(res, 'Topic not found');
    if (body.data.priority !== undefined && !(await study.setPriority(userId, id.data, body.data.priority))) return notFound(res, 'Topic not found');
    res.json(body.data);
  }));
  return r;
}
