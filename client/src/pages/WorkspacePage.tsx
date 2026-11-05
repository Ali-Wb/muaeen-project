import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { JobState } from '@muaeen/shared';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { JobProgress } from '../components/JobProgress';
import { Materials } from '../components/materials/Materials';
import { BuildPanel } from '../components/workspace/BuildPanel';
import { StudySettingsForm } from '../components/workspace/StudySettingsForm';
import { WorkspaceFormDialog } from '../components/workspace/WorkspaceFormDialog';
import { Button } from '../components/ui/Button';
import { Notice } from '../components/ui/Notice';
import { LoadingState } from '../components/ui/Spinner';
import { useToast } from '../components/ui/Toast';
import { useJobProgress } from '../hooks/useJobProgress';
import { ApiError, api } from '../services/apiClient';
import { NotFoundPage } from './NotFoundPage';

/** One course: building its study environment, its material, study settings and background work (FR-8..FR-19, FR-51..FR-58, FR-62). */
export function WorkspacePage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const ws = useQuery({ queryKey: ['workspace', id], queryFn: () => api.workspace(id), retry: (n, err) => !(err instanceof ApiError && err.status === 404) && n < 1 });
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['workspace', id] });
    void queryClient.invalidateQueries({ queryKey: ['workspaces'] });
  };
  const update = useMutation({
    mutationFn: (body: Parameters<typeof api.updateWorkspace>[1]) => api.updateWorkspace(id, body),
    onSuccess: (w) => {
      queryClient.setQueryData(['workspace', id], w);
      void queryClient.invalidateQueries({ queryKey: ['workspaces'] });
    },
  });

  if (ws.isPending) return <LoadingState label={t('common.loading')} />;
  if (ws.isError) {
    if (ws.error instanceof ApiError && ws.error.status === 404) return <NotFoundPage />;
    return <Notice tone="error">{t('errors.internal')}</Notice>;
  }
  const w = ws.data;

  return (
    <>
      <div className="title-row title-row-actions">
        <div className="title-text">
          <h1>{w.courseTitle}</h1>
          <p className="lead">
            {[w.faculty, w.courseCode].filter(Boolean).join(' · ') || t('workspace.noDetails')}
            {w.archived && <span className="pill pill-neutral title-pill">{t('workspace.archivedBadge')}</span>}
          </p>
        </div>
        <div className="title-actions">
          <Button variant="secondary" onClick={() => setRenaming(true)}>
            {t('workspace.rename')}
          </Button>
          <Button
            variant="secondary"
            loading={update.isPending && update.variables?.archived !== undefined}
            onClick={() =>
              update.mutate(
                { archived: !w.archived },
                { onSuccess: (x) => toast.show(t(x.archived ? 'workspace.archivedToast' : 'workspace.restoredToast')) },
              )
            }
          >
            {t(w.archived ? 'workspace.unarchive' : 'workspace.archive')}
          </Button>
          <Button variant="danger" onClick={() => setDeleting(true)}>
            {t('workspace.delete')}
          </Button>
        </div>
      </div>

      <BuildPanel workspace={w} />

      <div className="workspace-grid">
        <section className="panel" aria-labelledby="materials-title">
          <h2 id="materials-title">{t('materials.title')}</h2>
          <Materials workspaceId={id} />
        </section>
        <section className="panel" aria-labelledby="settings-title">
          <h2 id="settings-title">{t('settings.title')}</h2>
          <StudySettingsForm workspaceId={id} />
        </section>
      </div>

      <BackgroundWork workspaceId={id} />

      <WorkspaceFormDialog
        open={renaming}
        mode="edit"
        initial={{ courseTitle: w.courseTitle, faculty: w.faculty, courseCode: w.courseCode }}
        onClose={() => setRenaming(false)}
        onSubmit={async (v) => {
          await update.mutateAsync(v);
          refresh();
        }}
      />
      <ConfirmDialog
        open={deleting}
        title={t('workspace.deleteTitle')}
        confirmLabel={t('workspace.deleteConfirm')}
        onClose={() => setDeleting(false)}
        onConfirm={async () => {
          await api.deleteWorkspace(id);
          queryClient.removeQueries({ queryKey: ['workspace', id] });
          void queryClient.invalidateQueries({ queryKey: ['workspaces'] });
          toast.show(t('workspace.deletedToast'));
          void navigate('/', { replace: true });
        }}
      >
        <p>
          <strong>
            <bdi>{w.courseTitle}</bdi>
          </strong>
        </p>
        <p>{t('workspace.deleteText')}</p>
      </ConfirmDialog>
    </>
  );
}

/** Background jobs of this course that are running or finished recently (FR-58, NFR-8). */
function BackgroundWork({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const jobs = useQuery({ queryKey: ['jobs', workspaceId], queryFn: () => api.workspaceJobs(workspaceId), refetchInterval: 15_000 });
  // Processing runs are shown in the build panel above.
  const visible = (jobs.data ?? [])
    .filter((j) => j.kind !== 'process_workspace' && (j.status === 'queued' || j.status === 'running' || j.kind !== 'ingest_document'))
    .slice(0, 5);
  if (visible.length === 0) return null;
  return (
    <section className="panel" aria-labelledby="jobs-title">
      <h2 id="jobs-title">{t('jobs.title')}</h2>
      <ul className="job-list">
        {visible.map((j) => (
          <JobRow key={j.id} initial={j} onFinished={() => void jobs.refetch()} />
        ))}
      </ul>
    </section>
  );
}

function JobRow({ initial, onFinished }: { initial: JobState; onFinished(): void }) {
  const { t } = useTranslation();
  const live = useJobProgress(initial.status === 'queued' || initial.status === 'running' ? initial.id : null, onFinished);
  const job = live ?? initial;
  return (
    <li className="job-row">
      <div className="job-head">
        <span className="job-name">{t(`jobs.kind.${job.kind}`)}</span>
        <span className={`pill pill-${job.status === 'completed' ? 'positive' : job.status === 'failed' ? 'negative' : 'neutral'}`}>{t(`jobs.status.${job.status}`)}</span>
      </div>
      <JobProgress job={job} />
      {job.attempts > 1 && job.status !== 'completed' && <p className="field-hint">{t('jobs.retrying', { attempt: job.attempts })}</p>}
    </li>
  );
}
