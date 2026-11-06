import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { WorkspaceSummary } from '@muaeen/shared';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Materials } from '../components/materials/Materials';
import { BuildPanel } from '../components/workspace/BuildPanel';
import { StudySettingsForm } from '../components/workspace/StudySettingsForm';
import { WorkspaceFormDialog } from '../components/workspace/WorkspaceFormDialog';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';
import { useToast } from '../components/ui/Toast';
import { api } from '../services/apiClient';
import { SetupSteps } from './SetupSteps';

/**
 * Course setup, inside the study environment: building the study environment,
 * the material, study settings, background work and the course's details
 * (FR-8..FR-19, FR-51..FR-58, FR-62). Also the first-run view of a course that
 * has not been built yet (NFR-23).
 */
export function CourseSetup({ workspace: w, firstRun }: { workspace: WorkspaceSummary; firstRun: boolean }) {
  const id = w.id;
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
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

  return (
    <div className="setup">
      <div className="title-row title-row-actions">
        <div className="title-text">
          <h2 className="setup-title">{t(firstRun ? 'setup.firstTitle' : 'setup.title')}</h2>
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
                {
                  onSuccess: (x) => toast.show(t(x.archived ? 'workspace.archivedToast' : 'workspace.restoredToast')),
                  onError: () => toast.show(t(w.archived ? 'workspace.restoreFailed' : 'workspace.archiveFailed'), 'error'),
                },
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

      {firstRun && <SetupSteps workspace={w} />}
      {/* Before the first build the panels follow the steps: material, study time, then Build. */}
      {!firstRun && <BuildPanel workspace={w} />}

      <div className="workspace-grid">
        <section className="panel" aria-labelledby="materials-title">
          <h3 id="materials-title" className="panel-title">{t('materials.title')}</h3>
          <Materials workspaceId={id} />
        </section>
        <section className="panel" aria-labelledby="settings-title">
          <h3 id="settings-title" className="panel-title">{t('settings.title')}</h3>
          {firstRun ? (
            <StudySettingsForm workspaceId={id} />
          ) : (
            // After the first build the settings sit with the plan they shape (FR-56).
            <div className="settings-moved">
              <p>{t('planView.settingsMoved')}</p>
              <Link to={`/workspaces/${id}/plan#settings`} className="button button-secondary">
                <Icon name="calendar" />
                <span>{t('planView.open')}</span>
              </Link>
            </div>
          )}
        </section>
      </div>
      {firstRun && <BuildPanel workspace={w} />}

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
    </div>
  );
}
