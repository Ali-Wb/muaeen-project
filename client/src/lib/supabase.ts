import { createClient } from '@supabase/supabase-js';

/**
 * Supabase in the browser is used ONLY to sign in, sign up, reset passwords and
 * keep the session (FR-1..FR-4, Arch §10.1). Everything else goes through our
 * server with the access token. The publishable key is public by design.
 */
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
if (!url || !key) {
  throw new Error('VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY must be set (see .env.example).');
}

export const supabase = createClient(url, key, {
  auth: {
    flowType: 'pkce',
    persistSession: true, // FR-3: the session lasts until sign-out or token expiry
    autoRefreshToken: true,
    detectSessionInUrl: true, // completes Google sign-in, email confirmation and password-reset links
  },
});

/** Where Supabase sends the student back after an email link or Google sign-in. */
export const redirectTo = (path = '/') => `${window.location.origin}${path}`;
