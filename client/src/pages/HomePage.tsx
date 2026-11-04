import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../services/apiClient';

/** Start page. Shows what Mu'een is and whether the API process answers. */
export function HomePage() {
  const { t, i18n } = useTranslation();
  const health = useQuery({ queryKey: ['health'], queryFn: api.health, retry: false });

  const checkedAt = health.dataUpdatedAt || health.errorUpdatedAt;
  const time = checkedAt
    ? new Intl.DateTimeFormat(i18n.resolvedLanguage, { timeStyle: 'medium' }).format(checkedAt)
    : null;

  let state: 'checking' | 'ok' | 'down' = 'checking';
  if (health.isSuccess) state = 'ok';
  else if (health.isError) state = 'down';

  return (
    <>
      <div className="title-row">
        <h1>{t('home.title')}</h1>
        <p className="lead">{t('home.lead')}</p>
      </div>

      <section className="panel" aria-labelledby="status-title">
        <div className="panel-header">
          <h2 id="status-title">{t('status.title')}</h2>
          <button
            type="button"
            className="button button-primary"
            onClick={() => void health.refetch()}
            disabled={health.isFetching}
          >
            {t('status.retry')}
          </button>
        </div>
        <dl className="status-row" aria-live="polite">
          <dt>{t('status.api')}</dt>
          <dd>
            <span className={`pill pill-${state === 'ok' ? 'positive' : state === 'down' ? 'negative' : 'neutral'}`}>
              {t(`status.${health.isFetching && !health.isSuccess ? 'checking' : state}`)}
            </span>
            {time && <span className="meta num">{t('status.checkedAt', { time })}</span>}
          </dd>
        </dl>
        {state === 'down' && <p className="panel-note">{t('status.downHelp')}</p>}
      </section>
    </>
  );
}
