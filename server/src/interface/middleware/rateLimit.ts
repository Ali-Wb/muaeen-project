import type { NextFunction, Request, Response } from 'express';
import type { ApiErrorBody } from '@muaeen/shared';
import type { RateBucket, RateLimitService } from '../../services/limits/rateLimitService';
import { currentUser } from './auth';

/** Refuses a costly action the student has started too often this minute (Arch §5.1): 429 with Retry-After. */
export function limitRate(service: RateLimitService, bucket: RateBucket) {
  return async (_req: Request, res: Response<ApiErrorBody>, next: NextFunction) => {
    try {
      const d = await service.hit(currentUser(res).id, bucket);
      if (d.allowed) return next();
      res.setHeader('Retry-After', String(d.retryAfter));
      res.status(429).json({ error: { code: 'rate_limited', message: `Too many requests; try again in ${d.retryAfter} s` } });
    } catch (err) {
      next(err);
    }
  };
}
