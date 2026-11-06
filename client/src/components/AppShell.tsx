import { useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import { useLanguageSync, useProfile } from '../auth/useProfile';
import { LanguageSwitch } from './LanguageSwitch';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';
import { Icon, type IconName } from './ui/Icon';
import { Wordmark } from './Wordmark';

const NAV: Array<{ to: string; key: string; icon: IconName }> = [
  { to: '/', key: 'nav.courses', icon: 'book' },
  { to: '/about', key: 'nav.about', icon: 'info' },
  { to: '/account', key: 'nav.account', icon: 'user' },
];

function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  return (
    <nav aria-label={t('nav.label')}>
      <ul className="nav-list">
        {NAV.map((item) => (
          <li key={item.to}>
            <NavLink to={item.to} end className="nav-item" onClick={onNavigate}>
              <Icon name={item.icon} />
              <span>{t(item.key)}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Account() {
  const { t } = useTranslation();
  const { signOut } = useAuth();
  const profile = useProfile();
  const [busy, setBusy] = useState(false);
  return (
    <div className="account">
      <p className="account-email" dir="ltr" title={profile.data?.email}>
        {profile.data?.email ?? ' '}
      </p>
      <LanguageSwitch block />
      <Button
        variant="ghost"
        block
        icon={<Icon name="logout" />}
        loading={busy}
        onClick={() => {
          setBusy(true);
          void signOut().finally(() => setBusy(false));
        }}
      >
        {t('account.signOut')}
      </Button>
    </div>
  );
}

/**
 * Signed-in frame (taste skill "open plane" shell): a labelled sidebar on the
 * page ground on wide screens; on a phone a 56px top bar whose menu opens a
 * full-screen sheet with the same navigation and account controls (NFR-21).
 */
export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  useLanguageSync();
  const current = NAV.find((n) => (n.to === '/' ? location.pathname === '/' : location.pathname.startsWith(n.to)));

  return (
    <div className="app-frame">
      <aside className="sidebar">
        <Wordmark />
        <Navigation />
        <Account />
      </aside>

      <header className="phone-bar">
        <Wordmark />
        <span className="phone-bar-title">{current ? t(current.key) : ''}</span>
        <button type="button" className="icon-button" aria-label={t('nav.openMenu')} aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
          <Icon name="menu" size={20} />
        </button>
      </header>
      <Dialog open={menuOpen} onClose={() => setMenuOpen(false)} title={t('nav.menu')} variant="sheet">
        <Navigation onNavigate={() => setMenuOpen(false)} />
        <Account />
      </Dialog>

      <main className="canvas" id="main">
        {children}
      </main>
    </div>
  );
}
