import { useTranslation } from 'react-i18next';
import { useProfile } from '../auth/useProfile';
import { EmptyState } from '../components/ui/EmptyState';
import { Notice } from '../components/ui/Notice';
import { Button } from '../components/ui/Button';
import { ApiError } from '../services/apiClient';

/** The student's courses (FR-9). Workspaces are created in the next step; until then the list is empty. */
export function HomePage() {
  const { t } = useTranslation();
  const profile = useProfile();
  const errorCode = profile.error instanceof ApiError ? profile.error.code : 'internal';

  return (
    <>
      <div className="title-row">
        <h1>{t('courses.title')}</h1>
        {profile.data && (
          <p className="lead">
            {t('courses.signedInAs')} <bdi dir="ltr">{profile.data.email}</bdi>
          </p>
        )}
      </div>
      {profile.isError ? (
        <Notice tone="error" title={t('courses.loadFailed')}>
          <p>{t(`errors.${errorCode}`)}</p>
          <Button variant="secondary" onClick={() => void profile.refetch()}>
            {t('common.retry')}
          </Button>
        </Notice>
      ) : (
        <EmptyState title={t('courses.emptyTitle')}>{t('courses.emptyText')}</EmptyState>
      )}
    </>
  );
}
