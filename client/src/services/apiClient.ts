import type { ApiErrorBody, ApiErrorCode, HealthResponse } from '@muaeen/shared';

/**
 * REST client. In development the browser calls /api on the Vite server, which
 * proxies to the API process. In production the API serves this app itself, so
 * VITE_API_URL is the same origin; it is read only for production builds.
 */
const BASE = import.meta.env.DEV ? '' : (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

export type ClientErrorCode = ApiErrorCode | 'network';

export class ApiError extends Error {
  constructor(
    public readonly code: ClientErrorCode,
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function getJson<T>(path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/api${path}`, { headers: { Accept: 'application/json' } });
  } catch (err) {
    throw new ApiError('network', 0, err instanceof Error ? err.message : 'Network error');
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
    throw new ApiError(body?.error.code ?? (res.status >= 500 ? 'internal' : 'bad_request'), res.status, body?.error.message ?? res.statusText);
  }
  return (await res.json()) as T;
}

export const api = {
  health: () => getJson<HealthResponse>('/health'),
};
