import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { PlanSessionItem, PlanSummary, StudyProgress, TopicNode, TopicPriority, WorkspaceSummary } from '@muaeen/shared';
import { StudySettingsForm } from '../components/workspace/StudySettingsForm';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';
import { Notice } from '../components/ui/Notice';
import { useToast } from '../components/ui/Toast';
import { useJobProgress } from '../hooks/useJobProgress';
import { daysUntil, formatDate, formatDay, todayIso } from '../lib/format';
import { ApiError, api } from '../services/apiClient';
import { ExportPlan } from './ExportPlan';

/** Minutes as "3 h 20 min". */
export function useDuration() {
  const { t } = useTranslation();
  return (minutes: number) => {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return h && m ? t('plan.hours', { h, m }) : h ? t('plan.hoursOnly', { h }) : t('plan.minutesOnly', { m });
  };
}

/**
 * Plan & settings (Arch §4.2; FR-51..FR-56, FR-60, FR-74..FR-78): the dated
 * sessions with today's highlighted, each with its topics and its reading /
 * video / practice minutes; marking sessions done; where the student stands
 * (FR-75); the offers to regenerate after missed sessions (FR-76) or changed
 * settings (FR-56); the warning when the material does not fit (FR-77);
 * topic priorities (FR-55); the study settings; and export (FR-78).
 */
export function PlanView({ workspace, topics, progress }: { workspace: WorkspaceSummary; topics: TopicNode[]; progress: StudyProgress | null }) {
  const { t } = useTranslation();
  const id = workspace.id;
  const queryClient = useQueryClient();
  const toast = useToast();
  const duration = useDuration();
  const today = todayIso();
  const plan = useQuery({ queryKey: ['plan', id], queryFn: () => api.plan(id) });
  const jobs = useQuery({ queryKey: ['jobs', id], queryFn: () => api.workspaceJobs(id) });
  const [jobId, setJobId] = useState<string | null>(null);
  const running = jobId ?? jobs.data?.find((j) => (j.kind === 'plan_workspace' || j.kind === 'process_workspace') && (j.status === 'queued' || j.status === 'running'))?.id ?? null;
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['plan', id] });
    void queryClient.invalidateQueries({ queryKey: ['study', id] });
    void queryClient.invalidateQueries({ queryKey: ['jobs', id] });
    void queryClient.invalidateQueries({ queryKey: ['workspaces'] });
  };
  const job = useJobProgress(running, () => {
    setJobId(null);
    refresh();
  });
  const regenerate = useMutation({
    mutationFn: () => api.regeneratePlan(id),
    onSuccess: (r) => {
      setJobId(r.jobId);
      toast.show(t('plan.started'));
    },
    onError: (err) => toast.show(t(err instanceof ApiError && err.code === 'archived' ? 'errors.archived' : 'errors.internal'), 'error'),
  });
  const busy = !!running && (!job || job.status === 'queued' || job.status === 'running');

  const p = plan.data;
  const days = workspace.examDate ? daysUntil(workspace.examDate) : null;
  const percent = progress && progress.totalTopics ? Math.round((progress.completedTopics / progress.totalTopics) * 100) : 0;

  return (
    <div className="plan-view">
      <header className="plan-head">
        <h2 className="plan-view-title">{t('planView.title')}</h2>
        <dl className="plan-facts">
          <div>
            <dt>{t('planView.exam')}</dt>
            <dd>
              {workspace.examDate ? (
                <>
                  <bdi>{formatDate(workspace.examDate)}</bdi>
                  {days !== null && days >= 0 && <span className="plan-fact-note">{t('planView.daysLeft', { count: days })}</span>}
                </>
              ) : (
                <span className="plan-fact-note">{t('planView.noExam')}</span>
              )}
            </dd>
          </div>
          <div>
            <dt>{t('planView.completion')}</dt>
            <dd>
              <span className="num">{percent}%</span>
              {progress && <span className="plan-fact-note">{t('planView.topicsDone', { done: progress.completedTopics, total: progress.totalTopics })}</span>}
            </dd>
          </div>
          <div>
            <dt>{t('planView.schedule')}</dt>
            <dd>
              <span className={`pill pill-${progress?.schedule === 'behind' ? 'warning' : progress?.schedule === 'ahead' ? 'positive' : 'neutral'}`}>
                {progress?.schedule === 'behind' ? t('status.behind', { count: progress.missedSessions }) : t(`status.${progress?.schedule ?? 'none'}`)}
              </span>
            </dd>
          </div>
        </dl>
      </header>

      {plan.isError ? (
        <Notice tone="error">{t('errors.internal')}</Notice>
      ) : plan.isPending ? (
        <div className="skeleton" aria-busy="true">
          <span className="skeleton-bar" style={{ inlineSize: '100%', blockSize: 120 }} />
        </div>
      ) : (
        <PlanAlerts plan={p ?? null} workspace={workspace} busy={busy} starting={regenerate.isPending} onRegenerate={() => regenerate.mutate()} duration={duration} />
      )}

      {p && <Sessions plan={p} today={today} workspaceId={id} archived={workspace.archived} onChanged={refresh} duration={duration} />}

      <section className="panel" aria-labelledby="priorities-title">
        <h3 id="priorities-title" className="panel-title">
          {t('planView.prioritiesTitle')}
        </h3>
        <p className="field-hint">{t('planView.prioritiesHint')}</p>
        <Priorities topics={topics} disabled={workspace.archived} onChanged={refresh} />
      </section>

      <section className="panel" aria-labelledby="settings-title" id="settings">
        <h3 id="settings-title" className="panel-title">
          {t('settings.title')}
        </h3>
        <StudySettingsForm workspaceId={id} />
      </section>

      {p && p.sessions.length > 0 && <ExportPlan workspaceId={id} />}
    </div>
  );
}

function PlanAlerts({
  plan: p,
  workspace,
  busy,
  starting,
  onRegenerate,
  duration,
}: {
  plan: PlanSummary | null;
  workspace: WorkspaceSummary;
  busy: boolean;
  starting: boolean;
  onRegenerate(): void;
  duration(m: number): string;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const toast = useToast();
  const lighter = useMutation({
    mutationFn: async () => {
      const c = await api.studyConfig(workspace.id);
      return api.saveStudyConfig(workspace.id, { ...c, depth: 'quick_review' });
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(['config', workspace.id], saved);
      void queryClient.invalidateQueries({ queryKey: ['plan', workspace.id] });
      toast.show(t('planView.depthChanged'));
    },
    onError: () => toast.show(t('errors.internal'), 'error'),
  });
  const regenerateButton = (label: string) => (
    <Button variant="primary" icon={<Icon name="replay" />} loading={starting} disabled={busy || workspace.archived} onClick={onRegenerate}>
      {label}
    </Button>
  );
  if (!p) {
    return <Notice tone="info">{t('planView.none')}</Notice>;
  }
  const notFit = p.unscheduledTopics.length > 0;
  return (
    <div className="plan-alerts">
      {busy && (
        <Notice tone="info">
          <p>{t('plan.regenerating')}</p>
        </Notice>
      )}
      {!busy && p.missedSessions > 0 && (
        // FR-76: the remaining plan again from today; the exam date does not move.
        <Notice tone="warning" title={t('planView.missedTitle', { count: p.missedSessions })}>
          <p>{workspace.examDate ? t('planView.missedText', { date: formatDate(workspace.examDate) }) : t('planView.missedTextNoExam')}</p>
          {regenerateButton(t('planView.regenerateRest'))}
        </Notice>
      )}
      {!busy && p.missedSessions === 0 && p.settingsChanged && (
        // FR-56: settings changed; completed sessions and topics are kept.
        <Notice tone="info" title={t('planView.changedTitle')}>
          <p>{t('planView.changedText')}</p>
          {regenerateButton(t('plan.regenerate'))}
        </Notice>
      )}
      {notFit && (
        // FR-77: what did not fit, and the two ways to make it fit.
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
          <p>{t('planView.notFitSuggest')}</p>
          <div className="plan-alert-actions">
            <Button variant="secondary" loading={lighter.isPending} disabled={workspace.archived} onClick={() => lighter.mutate()}>
              {t('planView.useQuickReview')}
            </Button>
            <a className="button button-ghost" href="#priorities-title">
              {t('planView.excludeTopics')}
            </a>
          </div>
        </Notice>
      )}
      <p className="plan-meta-line">
        {t('plan.summary', { version: p.version, count: p.sessionCount, hours: duration(p.totalMinutes) })}
        {!busy && !p.missedSessions && !p.settingsChanged && (
          <button type="button" className="link-button" disabled={workspace.archived || starting} onClick={onRegenerate}>
            {t('plan.regenerate')}
          </button>
        )}
      </p>
    </div>
  );
}

function Sessions({
  plan,
  today,
  workspaceId,
  archived,
  onChanged,
  duration,
}: {
  plan: PlanSummary;
  today: string;
  workspaceId: string;
  archived: boolean;
  onChanged(): void;
  duration(m: number): string;
}) {
  const { t } = useTranslation();
  const past = plan.sessions.filter((s) => s.date < today);
  const coming = plan.sessions.filter((s) => s.date >= today);
  const missed = past.filter((s) => !s.completed).length;
  if (!plan.sessions.length) return <p className="tab-empty">{t('planView.noSessions')}</p>;
  return (
    <section aria-labelledby="sessions-title" className="sessions-section">
      <h3 id="sessions-title" className="tab-section-title">
        {t('planView.sessionsTitle')} <span className="count num">{plan.sessions.length}</span>
      </h3>
      <ActivityLegend />
      {past.length > 0 && (
        <details className="past-sessions" open={missed > 0}>
          <summary>{t('planView.earlier', { count: past.length })}</summary>
          <ol className="session-list">
            {past.map((s) => (
              <SessionRow key={s.id} session={s} today={today} workspaceId={workspaceId} archived={archived} onChanged={onChanged} duration={duration} />
            ))}
          </ol>
        </details>
      )}
      {coming.length > 0 ? (
        <ol className="session-list">
          {coming.map((s) => (
            <SessionRow key={s.id} session={s} today={today} workspaceId={workspaceId} archived={archived} onChanged={onChanged} duration={duration} />
          ))}
        </ol>
      ) : (
        <p className="tab-empty">{t('planView.noneLeft')}</p>
      )}
    </section>
  );
}

const ACTIVITIES = ['reading', 'video', 'practice'] as const;

function ActivityLegend() {
  const { t } = useTranslation();
  return (
    <p className="activity-legend">
      {ACTIVITIES.map((a) => (
        <span key={a}>
          <span className={`activity-swatch activity-${a}`} aria-hidden="true" />
          {t(`planView.activity.${a}`)}
        </span>
      ))}
    </p>
  );
}

function SessionRow({
  session: s,
  today,
  workspaceId,
  archived,
  onChanged,
  duration,
}: {
  session: PlanSessionItem;
  today: string;
  workspaceId: string;
  archived: boolean;
  onChanged(): void;
  duration(m: number): string;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const isToday = s.date === today;
  const d = formatDay(s.date);
  // The box follows the click at once; the saved state replaces it when the request ends.
  const [pending, setPending] = useState<boolean | null>(null);
  const toggle = useMutation({
    mutationFn: (completed: boolean) => api.setSessionCompleted(s.id, completed),
    onSuccess: (_r, completed) => {
      queryClient.setQueryData<PlanSummary | null>(['plan', workspaceId], (old) => (old ? { ...old, sessions: old.sessions.map((x) => (x.id === s.id ? { ...x, completed } : x)) } : old));
    },
    onSettled: () => {
      setPending(null);
      onChanged();
    },
    onError: () => toast.show(t('errors.internal'), 'error'),
  });
  const checked = pending ?? s.completed;
  const missed = !checked && s.date < today;
  const cls = ['session', isToday && 'session-today', checked && 'session-done', missed && !checked && 'session-missed'].filter(Boolean).join(' ');
  return (
    <li className={cls} aria-current={isToday ? 'date' : undefined}>
      <div className="session-date">
        <span className="session-weekday">{d.weekday}</span>
        <span className="session-day num">{d.day}</span>
        <span className="session-month">{d.month}</span>
      </div>
      <div className="session-body">
        <div className="session-line">
          <span className="session-minutes">{duration(s.minutes)}</span>
          {isToday && <span className="pill pill-neutral session-today-pill">{t('planView.today')}</span>}
          {missed && <span className="pill pill-warning">{t('planView.missed')}</span>}
        </div>
        <ActivityBar activities={s.activities} total={s.minutes} duration={duration} />
        <ul className="session-topics">
          {s.topics.map((topic) => (
            <li key={topic.id}>
              <Link to={`/workspaces/${workspaceId}/topics/${topic.id}`} className={topic.completed ? 'session-topic-done' : undefined}>
                {topic.completed && <Icon name="check" size={12} />}
                <bdi>{topic.title}</bdi>
              </Link>
            </li>
          ))}
        </ul>
      </div>
      <label className="session-check">
        <input
          type="checkbox"
          checked={checked}
          disabled={archived}
          onChange={(e) => {
            setPending(e.target.checked);
            toggle.mutate(e.target.checked);
          }}
        />
        <span>{t('planView.done')}</span>
        <span className="visually-hidden"> — {formatDate(s.date)}</span>
      </label>
    </li>
  );
}

function ActivityBar({ activities, total, duration }: { activities: PlanSessionItem['activities']; total: number; duration(m: number): string }) {
  const { t } = useTranslation();
  const label = ACTIVITIES.filter((a) => activities[a] > 0)
    .map((a) => `${t(`planView.activity.${a}`)} ${duration(activities[a])}`)
    .join(' · ');
  return (
    <div className="activity">
      <span className="activity-bar" aria-hidden="true">
        {ACTIVITIES.map((a) => activities[a] > 0 && <span key={a} className={`activity-${a}`} style={{ flexGrow: activities[a] / Math.max(1, total) }} />)}
      </span>
      <span className="activity-text">{label}</span>
    </div>
  );
}

/** FR-55: every chapter and topic as priority, normal or excluded. */
function Priorities({ topics, disabled, onChanged }: { topics: TopicNode[]; disabled: boolean; onChanged(): void }) {
  const { t } = useTranslation();
  const ordered = useMemo(() => {
    const kids = new Map<string | null, TopicNode[]>();
    for (const x of topics) kids.set(x.parentId, [...(kids.get(x.parentId) ?? []), x]);
    const out: Array<{ node: TopicNode; depth: number }> = [];
    const walk = (parent: string | null, depth: number) => (kids.get(parent) ?? []).forEach((n) => (out.push({ node: n, depth }), walk(n.id, depth + 1)));
    walk(null, 0);
    return out;
  }, [topics]);
  if (!topics.length) return <p className="tab-empty">{t('planView.noTopics')}</p>;
  return (
    <ul className="priority-list">
      {ordered.map(({ node, depth }) => (
        <li key={node.id} className={`priority-row${depth ? '' : ' priority-chapter'}`} style={{ paddingInlineStart: depth * 20 }}>
          <span className="priority-title">
            <bdi>{node.title}</bdi>
          </span>
          <PriorityPicker topic={node} disabled={disabled} onChanged={onChanged} />
        </li>
      ))}
    </ul>
  );
}

export function PriorityPicker({ topic, disabled, onChanged, compact = false }: { topic: TopicNode; disabled: boolean; onChanged(): void; compact?: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const set = useMutation({
    mutationFn: (priority: TopicPriority) => api.setTopicPriority(topic.id, priority),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['topic', topic.id] });
      onChanged();
    },
    onError: () => toast.show(t('errors.internal'), 'error'),
  });
  const value = set.isPending && set.variables ? set.variables : topic.priority;
  if (compact) {
    return (
      <label className="tree-priority" title={t('planView.priorityOf', { title: topic.title })}>
        <span className="visually-hidden">{t('planView.priorityOf', { title: topic.title })}</span>
        <Icon name="sliders" size={12} />
        <select value={value} disabled={disabled || set.isPending} onChange={(e) => set.mutate(e.target.value as TopicPriority)} onClick={(e) => e.stopPropagation()}>
          {(['high', 'normal', 'excluded'] as const).map((v) => (
            <option key={v} value={v}>
              {t(`planView.priority.${v}`)}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <div className="priority-picker" role="radiogroup" aria-label={t('planView.priorityOf', { title: topic.title })}>
      {(['high', 'normal', 'excluded'] as const).map((v) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className="chip" disabled={disabled || set.isPending} onClick={() => value !== v && set.mutate(v)}>
          {t(`planView.priority.${v}`)}
        </button>
      ))}
    </div>
  );
}
