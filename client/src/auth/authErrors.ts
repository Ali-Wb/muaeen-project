import { isAuthError } from '@supabase/supabase-js';

/**
 * Maps Supabase Auth errors to messages in the interface language that say
 * what went wrong and what the student can do (NFR-24). The keys live under
 * "authErrors" in the locale files.
 */
export type AuthErrorKey =
  | 'invalidCredentials'
  | 'emailNotConfirmed'
  | 'weakPassword'
  | 'samePassword'
  | 'rateLimited'
  | 'linkExpired'
  | 'network'
  | 'unknown';

export function authErrorKey(err: unknown): AuthErrorKey {
  if (!isAuthError(err)) return err instanceof TypeError ? 'network' : 'unknown';
  if (err.status === 0 || err.name === 'AuthRetryableFetchError') return 'network';
  switch (err.code) {
    case 'invalid_credentials':
      return 'invalidCredentials';
    case 'email_not_confirmed':
      return 'emailNotConfirmed';
    case 'weak_password':
      return 'weakPassword';
    case 'same_password':
      return 'samePassword';
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit':
      return 'rateLimited';
    case 'otp_expired':
    case 'flow_state_expired':
    case 'flow_state_not_found':
    case 'bad_code_verifier':
      return 'linkExpired';
    default:
      return 'unknown';
  }
}
