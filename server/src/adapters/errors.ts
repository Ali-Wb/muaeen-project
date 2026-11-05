/**
 * The one error type adapters throw (Arch §7, NFR-27). A failing provider is
 * always reported as recoverable: the job is retried and the student is told
 * the service is unavailable for now, never that their work is lost.
 */
export class ServiceUnavailableError extends Error {
  readonly code: 'service_unavailable' | 'quota_exceeded' = 'service_unavailable';
  constructor(
    public readonly service: string,
    message: string,
    /** False when retrying cannot help (e.g. the provider rejected our request as invalid). */
    public readonly retryable = true,
    options?: { cause?: unknown },
  ) {
    super(`${service}: ${message}`, options);
    this.name = 'ServiceUnavailableError';
  }
}

/**
 * A provider's daily or plan limit is used up (CON-6). Retrying now cannot help;
 * the student is told the limit is reached and can retry later (NFR-27).
 */
export class QuotaExceededError extends ServiceUnavailableError {
  override readonly code = 'quota_exceeded' as const;
  constructor(service: string, message: string) {
    super(service, message, false);
    this.name = 'QuotaExceededError';
  }
}

/** Retries an operation with exponential backoff while it throws a retryable ServiceUnavailableError. */
export async function withRetries<T>(fn: () => Promise<T>, { attempts = 3, baseDelayMs = 500 } = {}): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      if (!(err instanceof ServiceUnavailableError) || !err.retryable || i === attempts - 1) throw err;
      await new Promise((r) => setTimeout(r, baseDelayMs * 2 ** i));
    }
  }
  throw last;
}
