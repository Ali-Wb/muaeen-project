import type { Request, Response } from 'express';
import { z } from 'zod';
import { COURSE_TITLE_MAX, MAX_HOURS_PER_DAY, WEEKDAYS, type ApiErrorBody } from '@muaeen/shared';

/** Input validation at the API boundary (NFR-18). Unknown fields are rejected. */

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

export const createWorkspaceBody = z.strictObject({
  courseTitle: z.string().trim().min(1).max(COURSE_TITLE_MAX),
  faculty: optionalText(120),
  courseCode: optionalText(40),
});

export const updateWorkspaceBody = z
  .strictObject({
    courseTitle: z.string().trim().min(1).max(COURSE_TITLE_MAX).optional(),
    faculty: optionalText(120).optional(),
    courseCode: optionalText(40).optional(),
    archived: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

const hours = z.number().min(0).max(MAX_HOURS_PER_DAY).multipleOf(0.5);

export const studyConfigBody = z.strictObject({
  examDate: z.iso.date().nullable(),
  hoursPerWeekday: z.strictObject(Object.fromEntries(WEEKDAYS.map((d) => [d, hours])) as Record<(typeof WEEKDAYS)[number], typeof hours>),
  depth: z.enum(['quick_review', 'standard', 'deep']),
  learningStyle: z.enum(['video', 'reading', 'practice']),
});

export const uuidParam = z.uuid();

/** "Today" in the student's time zone (X-Time-Zone header, an IANA name), as YYYY-MM-DD. */
export function studentToday(req: Request): string {
  const zone = req.get('x-time-zone');
  let timeZone = 'UTC';
  if (zone) {
    try {
      new Intl.DateTimeFormat('en-CA', { timeZone: zone });
      timeZone = zone;
    } catch {
      // unknown zone: fall back to UTC
    }
  }
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function badRequest(res: Response<ApiErrorBody>, message: string): void {
  res.status(400).json({ error: { code: 'bad_request', message } });
}

export function notFound(res: Response<ApiErrorBody>, what = 'Not found'): void {
  res.status(404).json({ error: { code: 'not_found', message: what } });
}

export function issues(err: z.ZodError): string {
  return err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
}
