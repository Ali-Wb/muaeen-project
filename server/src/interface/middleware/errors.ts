import type { NextFunction, Request, Response } from 'express';
import type { ApiErrorBody, ApiErrorCode } from '@muaeen/shared';

/** Unknown /api route. */
export function apiNotFound(_req: Request, res: Response<ApiErrorBody>): void {
  res.status(404).json({ error: { code: 'not_found', message: 'No such API endpoint' } });
}

function statusOf(err: unknown): number {
  if (typeof err === 'object' && err !== null && 'status' in err && typeof err.status === 'number') return err.status;
  return 500;
}

function codeFor(status: number): ApiErrorCode {
  if (status === 401) return 'unauthorized';
  if (status === 404) return 'not_found';
  if (status >= 400 && status < 500) return 'bad_request';
  return 'internal';
}

/**
 * Last-resort error handler: answers with a stable JSON shape whose `code` the
 * client maps to a message in the interface language (NFR-24). Internal details
 * are logged, never sent.
 */
export function errorHandler(err: unknown, _req: Request, res: Response<ApiErrorBody>, _next: NextFunction): void {
  const status = statusOf(err);
  if (status >= 500) console.error('[api] unhandled error', err);
  const message = status >= 500 ? 'Internal server error' : err instanceof Error ? err.message : 'Bad request';
  res.status(status).json({ error: { code: codeFor(status), message } });
}
