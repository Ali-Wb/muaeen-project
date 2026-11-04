import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../components/ui/Button';
import { GoogleMark } from '../components/ui/Icon';
import { redirectTo, supabase } from '../lib/supabase';
import { authErrorKey } from './authErrors';

/** Register or sign in with a Google account (FR-2). Supabase sends the student to Google and back. */
export function GoogleButton({ onError }: { onError(key: string): void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  async function start() {
    setBusy(true);
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: redirectTo('/') } });
    if (error) {
      setBusy(false);
      onError(authErrorKey(error));
    }
    // On success the browser leaves for Google.
  }
  return (
    <Button variant="secondary" block loading={busy} icon={<GoogleMark />} onClick={() => void start()}>
      {t('auth.continueWithGoogle')}
    </Button>
  );
}
