import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import { authErrorKey } from '../auth/authErrors';
import { AuthLayout } from '../components/AuthLayout';
import { Button } from '../components/ui/Button';
import { Notice } from '../components/ui/Notice';
import { LoadingState } from '../components/ui/Spinner';
import { TextField } from '../components/ui/TextField';
import { useToast } from '../components/ui/Toast';
import { supabase } from '../lib/supabase';
import { MIN_PASSWORD_LENGTH, passwordError as checkPassword } from '../auth/validation';

/**
 * Landing page of the password-reset email (FR-4). Supabase exchanges the code
 * in the link for a session; the student then chooses a new password.
 */
export function ResetPasswordPage() {
  const { t } = useTranslation();
  const { session, finishRecovery } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | undefined>();
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErrorKey(null);
    const invalid = checkPassword(t, password, { newPassword: true });
    setPasswordError(invalid);
    if (invalid) return;
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) {
      setErrorKey(authErrorKey(error));
      return;
    }
    finishRecovery();
    toast.show(t('reset.done'));
    void navigate('/', { replace: true });
  }

  return (
    <AuthLayout>
      <h1>{t('reset.title')}</h1>
      {session === undefined ? (
        <LoadingState label={t('common.loading')} />
      ) : !session ? (
        <>
          <Notice tone="error">{t('authErrors.linkExpired')}</Notice>
          <p className="switch-line">
            <Link to="/forgot-password" className="text-link">
              {t('reset.requestNew')}
            </Link>
          </p>
        </>
      ) : (
        <>
          <p className="lead">{t('reset.lead')}</p>
          {errorKey && <Notice tone="error">{t(`authErrors.${errorKey}`)}</Notice>}
          <form className="form" onSubmit={(e) => void submit(e)} noValidate>
            <TextField
              label={t('reset.newPassword')}
              type="password"
              autoComplete="new-password"
              required
              hint={t('signUp.passwordRule', { count: MIN_PASSWORD_LENGTH })}
              error={passwordError}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <Button type="submit" variant="primary" block loading={busy}>
              {t('reset.submit')}
            </Button>
          </form>
        </>
      )}
    </AuthLayout>
  );
}
