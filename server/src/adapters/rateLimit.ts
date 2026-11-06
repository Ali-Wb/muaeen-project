/**
 * Arch §14 (external service quota): adapters apply rate limits. A limiter
 * lets at most `perMinute` calls start in any 60-second window; further calls
 * wait their turn, in order, instead of being refused by the provider.
 */
export interface RateLimiter {
  run<T>(call: () => Promise<T>): Promise<T>;
}

const WINDOW_MS = 60_000;

export function createRateLimiter(perMinute: number, now: () => number = Date.now, wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))): RateLimiter {
  if (!Number.isInteger(perMinute) || perMinute < 1) throw new Error(`rate limit must be a whole number of calls per minute, got ${perMinute}`);
  const started: number[] = [];
  let queue: Promise<unknown> = Promise.resolve();

  async function slot(): Promise<void> {
    for (;;) {
      const t = now();
      while (started.length && started[0]! <= t - WINDOW_MS) started.shift();
      if (started.length < perMinute) {
        started.push(t);
        return;
      }
      await wait(started[0]! + WINDOW_MS - t);
    }
  }

  return {
    run(call) {
      // Slots are handed out one at a time, in the order the calls arrived.
      const turn = queue.then(slot);
      queue = turn;
      return turn.then(call);
    },
  };
}
