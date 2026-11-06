import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { AgentJobState, JobState, PlanSummary, WorkspaceSummary } from '@muaeen/shared';
import { useJobProgress } from '../../hooks/useJobProgress';
import { ApiError, api } from '../../services/apiClient';
import { JobProgress } from '../JobProgress';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Notice';
import { Spinner } from '../ui/Spinner';
import { useToast } from '../ui/Toast';

const KNOWN_RUN_ERRORS = ['structure_failed', 'plan_failed', 'no_material', 'service_unavailable', 'internal'];
const KNOWN_AGENT_ERRORS = ['invalid_output', 'service_unavailable', 'quota_exceeded', 'internal', 'not_started'];
const KNOWN_API_ERRORS = ['archived', 'no_material', 'no_topics', 'not_retryable', 'network'];
const RUN_KINDS = new Set(['process_workspace', 'plan_workspace']);

/**
 * "Build study environment" (FR-57) and the live state of the latest run:
 * its stages and each agent's status, with Retry for an agent that failed
 * (FR-58, FR-62). The state comes from the server, so it is the same after the
 * page is closed and opened again (NFR-8).
 */
export function BuildPanel({ workspace }: { workspace: WorkspaceSummary }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const id = workspace.id;
  const jobs = useQuery({ queryKey: ['jobs', id], queryFn: () => api.workspaceJobs(id), refetchInterval: 15_000 });
  const docs = useQuery({ queryKey: ['documents', id], queryFn: () => api.documents(id) });
  const recs = useQuery({ queryKey: ['recordings', id], queryFn: () => api.recordings(id) });
  const [error, setError] = useState<string | null>(null);

  // The newest build or plan-only job (the list is newest first).
  const latest = (jobs.data ?? []).find((j) => RUN_KINDS.has(j.kind)) ?? null;
  const usable =
    (docs.data ?? []).some((d) => d.extractionStatus !== 'failed' && d.extractionStatus !== 'no_text') ||
    (recs.data ?? []).some((r) => r.transcriptionStatus !== 'failed');
  const reading = (docs.data ?? []).some((d) => d.extractionStatus === 'pending' || d.extractionStatus === 'processing');

  const reload = () => {
    void queryClient.invalidateQueries({ queryKey: ['jobs', id] });
    void queryClient.invalidateQueries({ queryKey: ['plan', id] });
    void queryClient.invalidateQueries({ queryKey: ['study', id] });
    void queryClient.invalidateQueries({ queryKey: ['workspace', id] });
    void queryClient.invalidateQueries({ queryKey: ['workspaces'] });
  };
  const apiError = (err: unknown) => setError(t(`errors.${err instanceof ApiError && KNOWN_API_ERRORS.includes(err.code) ? err.code : 'internal'}`));

  const build = useMutation({
    mutationFn: () => api.processWorkspace(id),
    onMutate: () => setError(null),
    onSuccess: () => {
      toast.show(t('build.started'));
      reload();
    },
    onError: apiError,
  });

  const live = useJobProgress(latest && (latest.status === 'queued' || latest.status === 'running') ? latest.id : null, reload);
  // The newer of the list's copy and the stream's copy (a retry reopens a finished run).
  const run = live && latest && String(live.updatedAt) >= String(latest.updatedAt) ? live : latest;
  const active = run?.status === 'queued' || run?.status === 'running';
  const building = active && run?.kind === 'process_workspace';
  const status = building ? 'processing' : workspace.status;
  const label = workspace.status === 'ready' ? t('build.update') : workspace.status === 'failed' ? t('build.again') : t('build.build');

  return (
    <section className="panel build-panel" aria-labelledby="build-title">
      <div className="build-head">
        <div className="build-text">
          <h3 id="build-title" className="panel-title">
            {t('build.title')}
            <span className={`pill title-pill pill-${status === 'ready' ? 'positive' : status === 'failed' ? 'negative' : 'neutral'}`}>{t(`build.state.${status}`)}</span>
          </h3>
          <p className="field-hint build-explain">{t(`build.explain.${status}`)}</p>
        </div>
        {!building && (
          <Button variant={workspace.status === 'ready' ? 'secondary' : 'primary'} loading={build.isPending} disabled={active || workspace.archived || !usable} onClick={() => build.mutate()} aria-describedby="build-why">
            {label}
          </Button>
        )}
      </div>
      {!building && (workspace.archived || !usable || reading) && (
        <p id="build-why" className="field-hint">
          {workspace.archived ? t('build.archived') : !usable ? t('build.needsMaterial') : t('build.waitUploads')}
        </p>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <PlanStatus workspace={workspace} busy={active} onStarted={reload} onError={apiError} />
      {run && <RunDetails run={run} archived={workspace.archived} onRetried={reload} onError={apiError} />}
    </section>
  );
}

/** Minutes as hours and minutes ("3 h 20 min"). */
function useDuration() {
  const { t } = useTranslation();
  return (minutes: number) => {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return h && m ? t('plan.hours', { h, m }) : h ? t('plan.hoursOnly', { h }) : t('plan.minutesOnly', { m });
  };
}

/**
 * The current study plan: its size, and the warnings the Planning service
 * raises — the material does not fit (FR-77), settings changed (FR-56),
 * sessions passed uncompleted (FR-76) — with "Regenerate plan".
 */
function PlanStatus({ workspace, busy, onStarted, onError }: { workspace: WorkspaceSummary; busy: boolean; onStarted(): void; onError(err: unknown): void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const duration = useDuration();
  const plan = useQuery({ queryKey: ['plan', workspace.id], queryFn: () => api.plan(workspace.id) });
  const regenerate = useMutation({
    mutationFn: () => api.regeneratePlan(workspace.id),
    onSuccess: () => {
      toast.show(t('plan.started'));
      onStarted();
    },
    onError,
  });
  const p: PlanSummary | null | undefined = plan.data;
  if (!p) return null;
  const notFit = p.unscheduledTopics.length > 0;
  const nudge = p.settingsChanged || p.missedSessions > 0 || notFit;
  return (
    <div className="plan-status">
      <div className="plan-line">
        <div className="plan-text">
          <span className="plan-title">{t('plan.title')}</span>
          <span className="plan-meta">
            <bdi>{t('plan.summary', { version: p.version, count: p.sessionCount, hours: duration(p.totalMinutes) })}</bdi>
          </span>
        </div>
        <Button variant={nudge ? 'primary' : 'secondary'} loading={regenerate.isPending} disabled={busy || workspace.archived} onClick={() => regenerate.mutate()}>
          {t('plan.regenerate')}
        </Button>
      </div>
      {busy && <p className="field-hint">{t('plan.regenerating')}</p>}
      {!busy && p.settingsChanged && <Notice tone="info">{t('plan.settingsChanged')}</Notice>}
      {!busy && p.missedSessions > 0 && <Notice tone="info">{t('plan.missed', { count: p.missedSessions })}</Notice>}
      {notFit && (
        <Notice tone="warning" title={t(p.availableMinutes === 0 ? 'plan.noHoursTitle' : 'plan.notFitTitle')}>
          <p>
            {p.availableMinutes === 0
              ? t('plan.noHours', { needed: duration(p.requiredMinutes) })
              : t('plan.notFitText', { needed: duration(p.requiredMinutes), available: duration(p.availableMinutes) })}
          </p>
          <ul className="plan-left-out">
            {p.unscheduledTopics.map((topic) => (
              <li key={topic.id}>
                <bdi>{topic.title}</bdi>
              </li>
            ))}
          </ul>
          <p>{t('plan.notFitAdvice')}</p>
        </Notice>
      )}
    </div>
  );
}

function RunDetails({ run, archived, onRetried, onError }: { run: JobState; archived: boolean; onRetried(): void; onError(err: unknown): void }) {
  const { t } = useTranslation();
  const agents = run.agents ?? [];
  return (
    <div className="run">
      <div className="run-stages">
        <span className="run-label">{t(run.kind === 'plan_workspace' ? 'build.lastPlanRun' : 'build.lastRun')}</span>
        <JobProgress job={run} />
      </div>
      {run.status === 'failed' && run.errorCode && (
        <Notice tone="error">{t(`build.runError.${KNOWN_RUN_ERRORS.includes(run.errorCode) ? run.errorCode : 'internal'}`)}</Notice>
      )}
      {agents.length > 0 && (
        <ul className="agent-list" aria-label={t('build.agentsTitle')}>
          {agents.map((a) => (
            <AgentRow key={a.id} agent={a} archived={archived} onRetried={onRetried} onError={onError} />
          ))}
        </ul>
      )}
    </div>
  );
}

function AgentRow({ agent, archived, onRetried, onError }: { agent: AgentJobState; archived: boolean; onRetried(): void; onError(err: unknown): void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const name = t(`build.agent.${agent.agent}`);
  const retry = useMutation({
    mutationFn: () => api.retryAgent(agent.id),
    onSuccess: () => {
      toast.show(t('build.retryStarted', { agent: name }));
      onRetried();
    },
    onError,
  });
  const retryable = agent.status === 'failed' && agent.errorCode !== 'not_started' && !archived;
  return (
    <li className={`agent-row agent-${agent.status}`}>
      <span className="agent-mark" aria-hidden="true">
        {agent.status === 'running' ? <Spinner size={12} /> : <span className={`step-dot step-dot-${agent.status}`} />}
      </span>
      <span className="agent-name">{name}</span>
      <span className="agent-status">
        {t(`jobs.status.${agent.status}`)}
        {agent.attempts > 1 && <span className="agent-attempt"> · {t('build.attempt', { count: agent.attempts })}</span>}
      </span>
      {agent.status === 'failed' && (
        <span className="agent-error">{t(`build.agentError.${KNOWN_AGENT_ERRORS.includes(agent.errorCode ?? '') ? agent.errorCode : 'internal'}`)}</span>
      )}
      {retryable && (
        <Button variant="secondary" className="agent-retry" loading={retry.isPending} onClick={() => retry.mutate()} aria-label={t('build.retryLabel', { agent: name })}>
          {t('build.retry')}
        </Button>
      )}
    </li>
  );
}
