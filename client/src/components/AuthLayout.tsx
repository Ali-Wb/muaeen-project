import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LanguageSwitch } from './LanguageSwitch';
import { Wordmark } from './Wordmark';

/**
 * Frame for the signed-out screens: the product's mark, the language switch,
 * the form, and beside it (below it on a phone) what Mu'een does for the
 * student — the four difficulties it addresses (Requirements §1.2), under a page of the
 * classical Arabic the student reads, as on the landing page.
 */
export function AuthLayout({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const points = ['reading', 'lectures', 'terminology', 'writing'] as const;
  return (
    <div className="auth-frame">
      <header className="auth-topbar">
        <Wordmark />
        <LanguageSwitch />
      </header>
      <main className="auth-main">
        <div className="auth-form">{children}</div>
        <aside className="auth-aside" aria-labelledby="auth-aside-title">
          <figure className="auth-picture">
            <img src="/landing/bukhari-pages.jpg" width={1920} height={1352} alt={t('landing.band.alt')} />
          </figure>
          <h2 id="auth-aside-title">{t('authAside.title')}</h2>
          <dl className="auth-points">
            {points.map((p) => (
              <div key={p} className="auth-point">
                <dt>{t(`authAside.${p}.title`)}</dt>
                <dd>{t(`authAside.${p}.text`)}</dd>
              </div>
            ))}
          </dl>
        </aside>
      </main>
    </div>
  );
}
