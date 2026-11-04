/** GET /api/health */
export interface HealthResponse {
  status: 'ok';
  service: 'api';
  /** ISO 8601 time on the server when the response was produced. */
  time: string;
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

export type ApiErrorCode = 'not_found' | 'bad_request' | 'unauthorized' | 'internal';
