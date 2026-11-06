import { Router } from 'express';
import { z } from 'zod';
import { EXPORT_TEXT } from '../../services/export/exportText';
import { planIcs, planPdf, type ExportPlanData } from '../../services/export/planExport';
import type { ProcessingService } from '../../services/orchestrator/processingService';
import type { WorkspaceService } from '../../services/workspaceService';
import { currentUser } from '../middleware/auth';
import { badRequest, issues, notFound, studentToday, uuidParam } from '../http/validation';
import { wrap } from '../http/wrap';

const query = z.object({ format: z.enum(['pdf', 'ics']), lang: z.enum(['ar', 'en']).default('en') });

/** A file name the student recognises, safe in a header (RFC 6266). */
function disposition(base: string, ext: string): string {
  const name = `${base}.${ext}`.replace(/[\p{Cc}/\\"]/gu, '').replace(/\s+/gu, '-');
  const ascii = name.replace(/[^\x20-\x7e]/gu, '').replace(/^-+|-+$/gu, '') || `study-plan.${ext}`;
  return `attachment; filename="${ascii.includes('.') ? ascii : `study-plan.${ext}`}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** GET /api/workspaces/:id/export?format=pdf|ics&lang=ar|en — the study plan as a file (FR-78; Arch §8). */
export function exportRoutes(deps: { workspaces: WorkspaceService; processing: ProcessingService }): Router {
  const r = Router({ mergeParams: true });
  r.get('/export', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    if (!id.success) return notFound(res, 'Workspace not found');
    const q = query.safeParse(req.query);
    if (!q.success) return badRequest(res, issues(q.error));
    const userId = currentUser(res).id;
    const today = studentToday(req);
    const w = await deps.workspaces.get(userId, id.data, today);
    if (!w) return notFound(res, 'Workspace not found');
    const plan = await deps.processing.currentPlan(userId, id.data, today);
    if (!plan) return void res.status(409).json({ error: { code: 'no_plan', message: 'There is no study plan yet' } });
    const data: ExportPlanData = {
      courseTitle: w.courseTitle,
      faculty: w.faculty,
      courseCode: w.courseCode,
      examDate: w.examDate,
      generatedAt: new Date(plan.generatedAt).toISOString(),
      sessions: plan.sessions.map((s) => ({ ...s, topics: s.topics.map((t) => t.title) })),
    };
    const base = `${EXPORT_TEXT[q.data.lang].fileName}-${w.courseTitle}`;
    res.setHeader('Cache-Control', 'no-store');
    if (q.data.format === 'pdf') {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', disposition(base, 'pdf'));
      res.send(await planPdf(data, q.data.lang));
    } else {
      res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
      res.setHeader('Content-Disposition', disposition(base, 'ics'));
      res.send(planIcs(data, q.data.lang));
    }
  }));
  return r;
}
