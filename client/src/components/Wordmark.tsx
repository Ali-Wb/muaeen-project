import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

/** The product's mark and name; the other-language name is shown beside it where there is room. */
export function Wordmark({ to = '/' }: { to?: string }) {
  const { t, i18n } = useTranslation();
  const otherLang = i18n.resolvedLanguage === 'ar' ? 'en' : 'ar';
  return (
    <Link to={to} className="wordmark">
      <span className="wordmark-mark" aria-hidden="true">
        م
      </span>
      <span className="wordmark-name">{t('app.name')}</span>
      <span className="wordmark-other" lang={otherLang}>
        {t('app.nameOther')}
      </span>
    </Link>
  );
}
