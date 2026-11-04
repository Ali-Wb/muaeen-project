import { useTranslation } from 'react-i18next';
import { currentLanguage, setLanguage } from '../i18n';

/** Switches the interface between English and Arabic at any time (FR-7). */
export function LanguageSwitch() {
  const { t } = useTranslation();
  const next = currentLanguage() === 'ar' ? 'en' : 'ar';
  return (
    <button type="button" className="button button-secondary" aria-label={t('language.switchLabel')} onClick={() => void setLanguage(next)}>
      <span lang={next}>{t('language.switchTo')}</span>
    </button>
  );
}
