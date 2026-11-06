import { createClient } from '@supabase/supabase-js';
import { ServiceUnavailableError } from './errors';

/** The identity proven by a valid Supabase access token. */
export interface VerifiedUser {
  id: string;
  email: string;
}

export interface TokenVerifier {
  /** Returns the user the token belongs to, or null when the token is missing, malformed, expired or forged. */
  verify(accessToken: string): Promise<VerifiedUser | null>;
}

/**
 * Verifies Supabase Auth access tokens (FR-3, NFR-14). With asymmetric signing
 * keys the signature is checked locally against the project's published keys
 * (cached by supabase-js); with a legacy symmetric key supabase-js asks the Auth
 * server. Only tokens of signed-in students (role `authenticated`) are accepted.
 */
export function createSupabaseTokenVerifier(supabaseUrl: string, secretKey: string): TokenVerifier {
  const supabase = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return {
    async verify(accessToken) {
      try {
        const { data, error } = await supabase.auth.getClaims(accessToken);
        if (error || !data) return null;
        const { sub, email, role } = data.claims;
        if (role !== 'authenticated' || typeof sub !== 'string') return null;
        return { id: sub, email: typeof email === 'string' ? email : '' };
      } catch {
        return null;
      }
    },
  };
}

/** Supabase Auth administration (FR-6): only the server, with the secret key, can delete a user. */
export interface AccountAdmin {
  deleteUser(userId: string): Promise<void>;
}

export function createSupabaseAccountAdmin(supabaseUrl: string, secretKey: string): AccountAdmin {
  const supabase = createClient(supabaseUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  return {
    async deleteUser(userId) {
      const { error } = await supabase.auth.admin.deleteUser(userId);
      // Already gone (a repeated request) counts as deleted.
      if (error && error.status !== 404) throw new ServiceUnavailableError('supabase-auth', `delete user failed: ${error.message}`);
    },
  };
}
