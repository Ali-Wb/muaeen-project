import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { focusFirstInvalid } from '../lib/focus';
import { authErrorKey } from '../auth/authErrors';
import { emailError, MIN_PASSWORD_LENGTH, passwordError } from '../auth/validation';
import { GoogleButton } from '../auth/GoogleButton';
import { AuthLayout } from '../components/AuthLayout';
import { Button } from '../components/ui/Button';
import { Notice } from '../components/ui/Notice';
import { TextField } from '../components/ui/TextField';
import { redirectTo, supabase } from '../lib/supabase';

/**
 * Registration (FR-1, FR-2). States, before the student commits, that recording
 * a lecture needs the lecturer's permission (NFR-35) and that Mu'een is a study
 * aid, not a religious authority, and does not replace the lecturers (NFR-36).
 */
export function SignUpPage() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [sentTo, setSentTo] = useState<string | null>(null);
  const sentHeading = useRef<HTMLHeadingElement>(null);

  // After signing up the page shows what to do next from its top (the form was scrolled on a phone).
  useEffect(() => {
    if (!sentTo) return;
    window.scrollTo(0, 0);
    sentHeading.current?.focus();
  }, [sentTo]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErrorKey(null);
    const errors = { email: emailError(t, email), password: passwordError(t, password, { newPassword: true }) };
    setFieldErrors(errors);
    if (errors.email || errors.password) return focusFirstInvalid(e.currentTarget as HTMLFormElement);
    setBusy(true);
    const address = email.trim();
    const { error } = await supabase.auth.signUp({ email: address, password, options: { emailRedirectTo: redirectTo('/') } });
    setBusy(false);
    if (error) setErrorKey(authErrorKey(error));
    else setSentTo(address);
  }

  if (sentTo) {
    return (
      <AuthLayout>
        <h1 ref={sentHeading} tabIndex={-1}>
          {t('signUp.checkEmailTitle')}
        </h1>
        <p className="lead">
          {t('signUp.checkEmailBefore')} <bdi dir="ltr">{sentTo}</bdi>. {t('signUp.checkEmailAfter')}
        </p>
        <Link to="/sign-in" className="text-link">
          {t('signUp.backToSignIn')}
        </Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <h1>{t('signUp.title')}</h1>
      <p className="lead">{t('signUp.lead')}</p>
      {errorKey && <Notice tone="error">{t(`authErrors.${errorKey}`)}</Notice>}
      <GoogleButton onError={setErrorKey} />
      <p className="or">{t('auth.orWithEmail')}</p>
      <form className="form" onSubmit={(e) => void submit(e)} noValidate>
        <TextField label={t('field.email')} type="email" autoComplete="email" required error={fieldErrors.email} value={email} onChange={(e) => setEmail(e.target.value)} />
        <TextField
          label={t('field.password')}
          type="password"
          autoComplete="new-password"
          required
          hint={t('signUp.passwordRule', { count: MIN_PASSWORD_LENGTH })}
          error={fieldErrors.password}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <section className="commitments" aria-labelledby="commitments-title">
          <h2 id="commitments-title">{t('signUp.beforeYouStart')}</h2>
          <ul>
            <li>{t('disclaimer.recording')}</li>
            <li>{t('disclaimer.studyAid')}</li>
          </ul>
        </section>
        <Button type="submit" variant="primary" block loading={busy}>
          {t('signUp.submit')}
        </Button>
      </form>
      <p className="switch-line">
        {t('signUp.haveAccount')}{' '}
        <Link to="/sign-in" className="text-link">
          {t('signUp.toSignIn')}
        </Link>
      </p>
    </AuthLayout>
  );
}
