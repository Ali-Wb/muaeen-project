import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import { useProfile } from '../auth/useProfile';
import { LanguageSwitch } from '../components/LanguageSwitch';
import { Button } from '../components/ui/Button';
import { Dialog } from '../components/ui/Dialog';
import { Icon } from '../components/ui/Icon';
import { Notice } from '../components/ui/Notice';
import { TextField } from '../components/ui/TextField';
import { useToast } from '../components/ui/Toast';
import { supabase } from '../lib/supabase';
import { ApiError, api } from '../services/apiClient';

/**
 * The student's account (FR-6, FR-7): their email, the interface language,
 * signing out, and deleting the account with everything in it.
 */
export function AccountPage() {
  const { t } = useTranslation();
  const profile = useProfile();
  const { signOut } = useAuth();
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);

  return (
    <div className="account-page">
      <div className="title-row">
        <div className="title-text">
          <h1>{t('accountPage.title')}</h1>
          <p className="lead">{t('accountPage.lead')}</p>
        </div>
      </div>

      <section className="panel account-panel" aria-labelledby="account-details">
        <h2 id="account-details" className="panel-title">
          {t('accountPage.details')}
        </h2>
        <dl className="account-facts">
          <div>
            <dt>{t('field.email')}</dt>
            <dd dir="ltr">{profile.data?.email ?? ' '}</dd>
          </div>
          <div>
            <dt>{t('accountPage.language')}</dt>
            {/* The current language is named; the button names the other one (FR-7). */}
            <dd className="account-language">
              <span>{t('language.current')}</span>
              <LanguageSwitch />
            </dd>
          </div>
        </dl>
        <Button
          variant="secondary"
          icon={<Icon name="logout" />}
          loading={busy}
          onClick={() => {
            setBusy(true);
            void signOut().finally(() => setBusy(false));
          }}
        >
          {t('account.signOut')}
        </Button>
      </section>

      <section className="panel account-danger" aria-labelledby="account-delete">
        <h2 id="account-delete" className="panel-title">
          {t('accountPage.deleteTitle')}
        </h2>
        <p>{t('accountPage.deleteIntro')}</p>
        <ul className="delete-list">
          {(['courses', 'files', 'recordings', 'generated', 'progress', 'login'] as const).map((k) => (
            <li key={k}>{t(`accountPage.deletes.${k}`)}</li>
          ))}
        </ul>
        <p className="field-hint">{t('accountPage.cannotUndo')}</p>
        <Button variant="danger" onClick={() => setDeleting(true)}>
          {t('accountPage.deleteButton')}
        </Button>
      </section>

      <DeleteAccountDialog open={deleting} email={profile.data?.email ?? ''} onClose={() => setDeleting(false)} />
    </div>
  );
}

/** FR-6: the student confirms by typing their email address. */
function DeleteAccountDialog({ open, email, onClose }: { open: boolean; email: string; onClose(): void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = typed.trim().toLowerCase() === email.toLowerCase() && email !== '';

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await api.deleteAccount(typed.trim());
      // The account no longer exists on the server: end the session on this device only.
      await supabase.auth.signOut({ scope: 'local' });
      toast.show(t('accountPage.deleted'));
      void navigate('/sign-in', { replace: true });
    } catch (err) {
      setError(t(err instanceof ApiError && ['service_unavailable', 'network'].includes(err.code) ? `errors.${err.code === 'network' ? 'network' : 'deleteUnavailable'}` : 'errors.internal'));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (busy) return;
        setTyped('');
        setError(null);
        onClose();
      }}
      title={t('accountPage.confirmTitle')}
    >
      <form
        className="dialog-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (matches && !busy) void confirm();
        }}
      >
        <p>{t('accountPage.confirmText')}</p>
        <TextField
          label={t('accountPage.typeEmail', { email })}
          type="email"
          autoComplete="off"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        {error && <Notice tone="error">{error}</Notice>}
        <div className="dialog-actions">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="danger" loading={busy} disabled={!matches}>
            {t('accountPage.confirmButton')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
