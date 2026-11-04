import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <div className="title-row">
      <h1>{t('notFound.title')}</h1>
      <p className="lead">{t('notFound.lead')}</p>
      <p>
        <Link to="/" className="text-link">
          {t('notFound.back')}
        </Link>
      </p>
    </div>
  );
}
