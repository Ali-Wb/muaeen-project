import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { LanguageSwitch } from './LanguageSwitch';

/** The frame around every screen: the product's mark and name, and the language switch. */
export function AppShell({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const otherLang = i18n.resolvedLanguage === 'ar' ? 'en' : 'ar';
  return (
    <div className="shell">
      <header className="topbar">
        <Link to="/" className="wordmark">
          <span className="wordmark-mark" aria-hidden="true">
            م
          </span>
          <span className="wordmark-name">{t('app.name')}</span>
          <span className="wordmark-other" lang={otherLang}>
            {t('app.nameOther')}
          </span>
        </Link>
        <LanguageSwitch />
      </header>
      <main className="canvas">{children}</main>
    </div>
  );
}
