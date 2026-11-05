import { Router } from 'express';
import { z } from 'zod';
import { SHORT_ANSWER_TEXT_MAX } from '@muaeen/shared';
import { PracticeError, type PracticeService } from '../../services/practice/practiceService';
import { currentUser } from '../middleware/auth';
import { badRequest, issues, notFound, uuidParam } from '../http/validation';
import { wrap } from '../http/wrap';

const attemptBody = z.strictObject({
  answers: z
    .array(
      z.union([
        z.strictObject({ questionId: z.uuid(), choice: z.int().min(0) }),
        z.strictObject({ questionId: z.uuid(), selfMark: z.enum(['right', 'wrong']), text: z.string().max(SHORT_ANSWER_TEXT_MAX).optional() }),
      ]),
    )
    .min(1)
    .max(100),
});

/** /api/topics/:id/practice (FR-36, FR-72). */
export function topicPracticeRoutes(practice: PracticeService): Router {
  const r = Router();
  r.get('/:id/practice', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    const p = id.success ? await practice.topicPractice(currentUser(res).id, id.data) : null;
    if (!p) return notFound(res, 'Topic not found');
    res.json(p);
  }));
  return r;
}

/** /api/quizzes/:id and /api/quizzes/:id/attempts (Arch §8; FR-72, FR-73, G7). */
export function quizRoutes(practice: PracticeService): Router {
  const r = Router();
  r.get('/:id', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    const q = id.success ? await practice.quiz(currentUser(res).id, id.data) : null;
    if (!q) return notFound(res, 'Quiz not found');
    res.json(q);
  }));
  r.get('/:id/attempts', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    const a = id.success ? await practice.attempts(currentUser(res).id, id.data) : null;
    if (!a) return notFound(res, 'Quiz not found');
    res.json(a);
  }));
  r.post('/:id/attempts', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    if (!id.success) return notFound(res, 'Quiz not found');
    const body = attemptBody.safeParse(req.body);
    if (!body.success) return badRequest(res, issues(body.error));
    try {
      res.status(201).json(await practice.submit(currentUser(res).id, id.data, body.data.answers));
    } catch (err) {
      if (err instanceof PracticeError) return err.code === 'not_found' ? notFound(res, 'Quiz not found') : badRequest(res, 'Every question must be answered once');
      throw err;
    }
  }));
  return r;
}
