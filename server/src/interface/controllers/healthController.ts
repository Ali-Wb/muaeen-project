import type { Request, Response } from 'express';
import type { HealthResponse } from '@muaeen/shared';

/** GET /api/health — reports that the API process is up. */
export function getHealth(_req: Request, res: Response<HealthResponse>): void {
  res.json({ status: 'ok', service: 'api', time: new Date().toISOString() });
}
