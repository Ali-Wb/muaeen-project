import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { StudyProgress } from '@muaeen/shared';
import { Dialog } from '../components/ui/Dialog';
import { Icon } from '../components/ui/Icon';

/**
 * Status bar (FR-75): course completion and whether the student is ahead of,
 * on, or behind schedule; and the study-aid notice, always one tap away (NFR-36).
 */
export function StatusBar({ progress, planHref = null }: { progress: StudyProgress | null; planHref?: string | null }) {
  const { t } = useTranslation();
  const [notice, setNotice] = useState(false);
  const p = progress;
  const percent = p && p.totalTopics ? Math.round((p.completedTopics / p.totalTopics) * 100) : 0;
  return (
    <footer className="status-bar">
      {p && p.totalTopics > 0 && (
        <div className="status-item status-progress">
          <span className="status-track" aria-hidden="true">
            <span className="status-fill" style={{ inlineSize: `${percent}%` }} />
          </span>
          <span className="num">{t('status.completion', { done: p.completedTopics, total: p.totalTopics, percent })}</span>
        </div>
      )}
      {p && p.totalTopics > 0 && (
        // FR-75: where the student stands; it opens the plan.
        <Link to={planHref ?? '#'} className={`status-item status-schedule status-${p.schedule}`}>
          {p.schedule === 'behind' && <span className="status-dot" aria-hidden="true" />}
          <span>{p.schedule === 'behind' ? t('status.behind', { count: p.missedSessions }) : t(`status.${p.schedule}`)}</span>
        </Link>
      )}
      <button type="button" className="status-item status-aid" aria-label={t('status.studyAid')} onClick={() => setNotice(true)}>
        <Icon name="info" size={14} />
        <span className="status-aid-label">{t('status.studyAid')}</span>
      </button>
      <Dialog open={notice} onClose={() => setNotice(false)} title={t('disclaimer.aidTitle')}>
        <p>{t('disclaimer.studyAid')}</p>
        <p>{t('disclaimer.rulings')}</p>
      </Dialog>
    </footer>
  );
}
