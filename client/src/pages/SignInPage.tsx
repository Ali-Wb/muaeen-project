import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { focusFirstInvalid } from '../lib/focus';
import { authErrorKey } from '../auth/authErrors';
import { emailError, passwordError } from '../auth/validation';
import { GoogleButton } from '../auth/GoogleButton';
import { AuthLayout } from '../components/AuthLayout';
import { Button } from '../components/ui/Button';
import { Notice } from '../components/ui/Notice';
import { TextField } from '../components/ui/TextField';
import { supabase } from '../lib/supabase';

/** Sign in with email and password or with Google (FR-1, FR-2). The router moves on once the session exists. */
export function SignInPage() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErrorKey(null);
    const errors = { email: emailError(t, email), password: passwordError(t, password) };
    setFieldErrors(errors);
    if (errors.email || errors.password) return focusFirstInvalid(e.currentTarget as HTMLFormElement);
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) setErrorKey(authErrorKey(error));
  }

  return (
    <AuthLayout>
      <h1>{t('signIn.title')}</h1>
      <p className="lead">{t('signIn.lead')}</p>
      {errorKey && <Notice tone="error">{t(`authErrors.${errorKey}`)}</Notice>}
      <GoogleButton onError={setErrorKey} />
      <p className="or">{t('auth.orWithEmail')}</p>
      <form className="form" onSubmit={(e) => void submit(e)} noValidate>
        <TextField label={t('field.email')} type="email" autoComplete="email" required error={fieldErrors.email} value={email} onChange={(e) => setEmail(e.target.value)} />
        <TextField
          label={t('field.password')}
          type="password"
          autoComplete="current-password"
          required
          error={fieldErrors.password}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <Link to="/forgot-password" className="text-link">
          {t('signIn.forgot')}
        </Link>
        <Button type="submit" variant="primary" block loading={busy}>
          {t('signIn.submit')}
        </Button>
      </form>
      <p className="switch-line">
        {t('signIn.noAccount')}{' '}
        <Link to="/sign-up" className="text-link">
          {t('signIn.toSignUp')}
        </Link>
      </p>
    </AuthLayout>
  );
}
