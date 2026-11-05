import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { WorkspaceSummary } from '@muaeen/shared';
import { formatDate } from '../lib/format';
import { api } from '../services/apiClient';
import { Icon } from '../components/ui/Icon';

/**
 * First run (NFR-23): the three things a new course needs, each with its real
 * state, so a student knows what to do next without instructions.
 */
export function SetupSteps({ workspace }: { workspace: WorkspaceSummary }) {
  const { t } = useTranslation();
  const id = workspace.id;
  const docs = useQuery({ queryKey: ['documents', id], queryFn: () => api.documents(id) });
  const recs = useQuery({ queryKey: ['recordings', id], queryFn: () => api.recordings(id) });
  const config = useQuery({ queryKey: ['config', id], queryFn: () => api.studyConfig(id) });

  const files =
    (docs.data ?? []).filter((d) => d.extractionStatus === 'completed').length + (recs.data ?? []).filter((r) => r.transcriptionStatus === 'completed').length;
  const hours = config.data ? Object.values(config.data.hoursPerWeekday).reduce((a, b) => a + b, 0) : 0;
  const building = workspace.status === 'processing';

  const steps = [
    { key: 'material', done: files > 0, line: files > 0 ? t('setup.filesReady', { count: files }) : t('setup.materialHint') },
    {
      key: 'time',
      done: hours > 0,
      line:
        hours > 0
          ? [t('settings.hoursTotal', { hours }), config.data?.examDate ? t('setup.examOn', { date: formatDate(config.data.examDate) }) : null].filter(Boolean).join(' · ')
          : t('setup.timeHint'),
    },
    { key: 'build', done: workspace.status === 'ready', line: building ? t('build.state.processing') : t('setup.buildHint') },
  ];

  return (
    <ol className="setup-steps" aria-label={t('setup.stepsLabel')}>
      {steps.map((s, i) => (
        <li key={s.key} className={`setup-step${s.done ? ' setup-step-done' : ''}`}>
          <span className="setup-step-mark" aria-hidden="true">
            {s.done ? <Icon name="check" size={14} /> : i + 1}
          </span>
          <span className="setup-step-text">
            <span className="setup-step-title">
              {t(`setup.step.${s.key}`)}
              <span className="visually-hidden">{s.done ? ` — ${t('setup.done')}` : ''}</span>
            </span>
            <span className="setup-step-line">{s.line}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
