import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { WorkspaceSummary } from '@muaeen/shared';
import { WorkspaceFormDialog } from '../components/workspace/WorkspaceFormDialog';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Notice } from '../components/ui/Notice';
import { LoadingState } from '../components/ui/Spinner';
import { daysUntil, formatDate } from '../lib/format';
import { ApiError, api } from '../services/apiClient';

/** The student's courses with exam date and completion (FR-9); archived ones in their own section (FR-10). */
export function HomePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: ['workspaces'], queryFn: api.workspaces });
  const [creating, setCreating] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const create = useMutation({
    mutationFn: api.createWorkspace,
    onSuccess: (w) => {
      void queryClient.invalidateQueries({ queryKey: ['workspaces'] });
      void navigate(`/workspaces/${w.id}`);
    },
  });

  const active = (list.data ?? []).filter((w) => !w.archived);
  const archived = (list.data ?? []).filter((w) => w.archived);

  return (
    <>
      <div className="title-row title-row-actions">
        <div className="title-text">
          <h1>{t('courses.title')}</h1>
          {list.data && <p className="lead">{t('courses.count', { count: active.length })}</p>}
        </div>
        <Button variant="primary" onClick={() => setCreating(true)}>
          {t('workspace.create')}
        </Button>
      </div>

      {list.isPending ? (
        <LoadingState label={t('common.loading')} />
      ) : list.isError ? (
        <Notice tone="error" title={t('courses.loadFailed')}>
          <p>{t(`errors.${list.error instanceof ApiError && list.error.code === 'network' ? 'network' : 'internal'}`)}</p>
          <Button onClick={() => void list.refetch()}>{t('common.retry')}</Button>
        </Notice>
      ) : active.length === 0 ? (
        <EmptyState
          title={t(archived.length ? 'courses.noActiveTitle' : 'courses.emptyTitle')}
          action={
            <Button variant="secondary" onClick={() => setCreating(true)}>
              {t(archived.length ? 'workspace.create' : 'workspace.createFirst')}
            </Button>
          }
        >
          {t(archived.length ? 'courses.noActiveText' : 'courses.emptyText')}
        </EmptyState>
      ) : (
        <CourseList items={active} />
      )}

      {archived.length > 0 && (
        <section className="archived" aria-labelledby="archived-title">
          <div className="section-head">
            <h2 id="archived-title">{t('courses.archived', { count: archived.length })}</h2>
            <Button variant="ghost" aria-expanded={showArchived} aria-controls="archived-list" onClick={() => setShowArchived((v) => !v)}>
              {t(showArchived ? 'common.hide' : 'common.show')}
            </Button>
          </div>
          {showArchived && (
            <div id="archived-list">
              <CourseList items={archived} />
            </div>
          )}
        </section>
      )}

      <WorkspaceFormDialog open={creating} mode="create" onClose={() => setCreating(false)} onSubmit={async (v) => void (await create.mutateAsync(v))} />
    </>
  );
}

function CourseList({ items }: { items: WorkspaceSummary[] }) {
  const { t } = useTranslation();
  return (
    <ul className="course-list">
      {items.map((w) => {
        const days = w.examDate ? daysUntil(w.examDate) : null;
        return (
          <li key={w.id}>
            <Link to={`/workspaces/${w.id}`} className="course-row">
              <span className="course-title">
                <span className="course-name">{w.courseTitle}</span>
                {(w.faculty || w.courseCode) && <span className="course-meta">{[w.faculty, w.courseCode].filter(Boolean).join(' · ')}</span>}
              </span>
              <span className="course-exam">
                <span className="course-label">{t('courses.exam')}</span>
                {w.examDate ? (
                  <span className="num">
                    {formatDate(w.examDate)}
                    {days !== null && days >= 0 && <span className="course-days">{t('courses.daysLeft', { count: days })}</span>}
                  </span>
                ) : (
                  <span className="muted">{t('courses.noExamDate')}</span>
                )}
              </span>
              <span className="course-progress">
                <span className="course-label">{t('courses.completion')}</span>
                <span className="num">{w.completion}%</span>
                <span className="meter" aria-hidden="true">
                  <span className="meter-fill" style={{ inlineSize: `${w.completion}%` }} />
                </span>
                {/* FR-75 on the course list: ahead of, on or behind the plan. */}
                {w.schedule !== 'none' && !w.archived && (
                  <span className={`course-schedule course-schedule-${w.schedule}`}>
                    {w.schedule === 'behind' ? t('status.behind', { count: w.missedSessions }) : t(`status.${w.schedule}`)}
                  </span>
                )}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
