/** GET /api/health */
export interface HealthResponse {
  status: 'ok';
  service: 'api';
  /** ISO 8601 time on the server when the response was produced. */
  time: string;
}

export type InterfaceLanguage = 'en' | 'ar';

/** GET /api/limits — limits the client checks before sending (the server enforces them too). */
export interface Limits {
  maxUploadMb: number;
}

/** GET /api/me, PATCH /api/me */
export interface Profile {
  id: string;
  email: string;
  displayName: string | null;
  interfaceLang: InterfaceLanguage;
}

/** PATCH /api/me body */
export interface UpdateProfileRequest {
  interfaceLang: InterfaceLanguage;
}

/**
 * Body of every error response from the API. `code` is stable and is mapped to
 * a localised message in the client (NFR-24); `message` is for logs only.
 */
export interface ApiErrorBody {
  error: {
    code: ApiErrorCode;
    message: string;
  };
}

export type ApiErrorCode = 'not_found' | 'bad_request' | 'unauthorized' | 'internal' | 'archived' | 'no_material' | 'not_retryable' | 'no_topics' | 'duplicate_term' | 'service_unavailable' | 'no_plan' | 'rate_limited';
