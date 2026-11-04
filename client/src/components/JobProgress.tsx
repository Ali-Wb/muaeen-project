import { useTranslation } from 'react-i18next';
import type { JobState, JobStatus } from '@muaeen/shared';
import { Spinner } from './ui/Spinner';

/** Per-step status of a background job: queued / running / completed / failed (FR-58). */
export function JobProgress({ job, compact = false }: { job: JobState; compact?: boolean }) {
  const { t } = useTranslation();
  return (
    <ol className={`job-steps${compact ? ' job-steps-compact' : ''}`} aria-label={t(`jobs.kind.${job.kind}`)}>
      {job.steps.map((step) => (
        <li key={step.key} className={`job-step job-step-${step.status}`}>
          <StepMark status={step.status} />
          <span className="job-step-name">{t(`jobs.step.${job.kind}.${step.key}`)}</span>
          <span className="job-step-status">{t(`jobs.status.${step.status}`)}</span>
        </li>
      ))}
    </ol>
  );
}

function StepMark({ status }: { status: JobStatus }) {
  if (status === 'running') return <Spinner size={12} />;
  return <span className={`step-dot step-dot-${status}`} aria-hidden="true" />;
}
