import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { authErrorKey } from '../auth/authErrors';
import { emailError } from '../auth/validation';
import { AuthLayout } from '../components/AuthLayout';
import { Button } from '../components/ui/Button';
import { Notice } from '../components/ui/Notice';
import { TextField } from '../components/ui/TextField';
import { redirectTo, supabase } from '../lib/supabase';

/** Password reset by email (FR-4). The same message is shown whether or not the address has an account. */
export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | undefined>();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErrorKey(null);
    const invalid = emailError(t, email);
    setFieldError(invalid);
    if (invalid) return;
    setBusy(true);
    const address = email.trim();
    const { error } = await supabase.auth.resetPasswordForEmail(address, { redirectTo: redirectTo('/reset-password') });
    setBusy(false);
    if (error) setErrorKey(authErrorKey(error));
    else setSentTo(address);
  }

  return (
    <AuthLayout>
      <h1>{t('forgot.title')}</h1>
      {sentTo ? (
        <>
          <p className="lead">
            {t('forgot.sentBefore')} <bdi dir="ltr">{sentTo}</bdi>{t('forgot.sentAfter')}
          </p>
          <Link to="/sign-in" className="text-link">
            {t('forgot.backToSignIn')}
          </Link>
        </>
      ) : (
        <>
          <p className="lead">{t('forgot.lead')}</p>
          {errorKey && <Notice tone="error">{t(`authErrors.${errorKey}`)}</Notice>}
          <form className="form" onSubmit={(e) => void submit(e)} noValidate>
            <TextField label={t('field.email')} type="email" autoComplete="email" required error={fieldError} value={email} onChange={(e) => setEmail(e.target.value)} />
            <Button type="submit" variant="primary" block loading={busy}>
              {t('forgot.submit')}
            </Button>
          </form>
          <p className="switch-line">
            <Link to="/sign-in" className="text-link">
              {t('forgot.backToSignIn')}
            </Link>
          </p>
        </>
      )}
    </AuthLayout>
  );
}
