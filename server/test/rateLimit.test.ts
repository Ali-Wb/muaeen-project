import { describe, expect, it } from 'vitest';
import { createRateLimiter } from '../src/adapters/rateLimit';

/** Audit E-5: adapters apply rate limits (Arch §14). */
describe('adapter rate limiter', () => {
  it('starts at most N calls per minute and lets the rest wait, in order', async () => {
    let clock = 0;
    const waits: number[] = [];
    const limiter = createRateLimiter(
      2,
      () => clock,
      async (ms) => {
        waits.push(ms);
        clock += ms;
      },
    );
    const startedAt: Array<[string, number]> = [];
    const call = (name: string) => limiter.run(async () => void startedAt.push([name, clock]));
    await Promise.all([call('a'), call('b'), call('c'), call('d'), call('e')]);
    expect(startedAt).toEqual([
      ['a', 0],
      ['b', 0],
      ['c', 60_000],
      ['d', 60_000],
      ['e', 120_000],
    ]);
    expect(waits).toEqual([60_000, 60_000]);
  });

  it('passes results and errors through', async () => {
    const limiter = createRateLimiter(5);
    await expect(limiter.run(async () => 42)).resolves.toBe(42);
    await expect(limiter.run(async () => Promise.reject(new Error('provider down')))).rejects.toThrow('provider down');
    await expect(limiter.run(async () => 'next')).resolves.toBe('next');
  });

  it('refuses a meaningless limit', () => {
    expect(() => createRateLimiter(0)).toThrow();
  });
});
