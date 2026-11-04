import { JOBS } from './definitions';
import type { JobHandler } from './runner';

/**
 * Test job (~20 s, five steps) for checking the queue, the worker, restarts and
 * progress streaming end to end. Started only by `npm run job:demo`.
 */
export const STEP_MS = 4000;

export const demoHandler: JobHandler = {
  async run(ctx) {
    for (const key of JOBS.demo.steps) {
      await ctx.step(key, () => new Promise((resolve) => setTimeout(resolve, STEP_MS)));
    }
  },
};
