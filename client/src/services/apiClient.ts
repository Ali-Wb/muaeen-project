import type { ApiErrorBody, ApiErrorCode, HealthResponse, Profile, UpdateProfileRequest } from '@muaeen/shared';
import { supabase } from '../lib/supabase';

/**
 * REST client. Every request carries the student's Supabase access token
 * (Arch §8). The API is called on the page's own address: in development the
 * Vite server proxies /api to the API process, and in production the API
 * serves this app itself (Arch §11). VITE_API_URL is only for an API hosted on
 * another address and is empty by default.
 */
const BASE = import.meta.env.DEV ? '' : (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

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

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(`${BASE}/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (err) {
    throw new ApiError('network', 0, err instanceof Error ? err.message : 'Network error');
  }
  if (res.status === 401) {
    // The token is no longer valid (FR-3): end the local session; the router returns to sign-in.
    await supabase.auth.signOut({ scope: 'local' });
  }
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as ApiErrorBody | null;
    throw new ApiError(err?.error.code ?? (res.status >= 500 ? 'internal' : 'bad_request'), res.status, err?.error.message ?? res.statusText);
  }
  return (await res.json()) as T;
}

export const api = {
  health: () => request<HealthResponse>('GET', '/health'),
  me: () => request<Profile>('GET', '/me'),
  updateMe: (body: UpdateProfileRequest) => request<Profile>('PATCH', '/me', body),
};
