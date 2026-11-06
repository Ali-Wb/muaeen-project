import type { Pool } from 'pg';

/**
 * Per-student limits on costly actions (Arch §5.1, §14): AI answers, uploads,
 * starting a build. A fixed one-minute window per student and action, counted
 * in PostgreSQL so every API instance shares it (NFR-34).
 */
export type RateBucket = 'ai' | 'upload' | 'build';

export interface RateDecision {
  allowed: boolean;
  /** Seconds until the window ends, when refused. */
  retryAfter: number;
}

export function createRateLimitService(pool: Pool, limits: Record<RateBucket, number>) {
  return {
    async hit(userId: string, bucket: RateBucket): Promise<RateDecision> {
      const r = await pool.query<{ count: number; retryAfter: number }>(
        `insert into public.rate_limits (user_id, bucket, window_start, count) values ($1, $2, now(), 1)
         on conflict (user_id, bucket) do update set
           count = case when rate_limits.window_start <= now() - interval '1 minute' then 1 else rate_limits.count + 1 end,
           window_start = case when rate_limits.window_start <= now() - interval '1 minute' then now() else rate_limits.window_start end
         returning count, ceil(extract(epoch from (window_start + interval '1 minute' - now())))::int as "retryAfter"`,
        [userId, bucket],
      );
      const row = r.rows[0]!;
      return { allowed: row.count <= limits[bucket], retryAfter: Math.max(1, row.retryAfter) };
    },
  };
}

export type RateLimitService = ReturnType<typeof createRateLimitService>;
