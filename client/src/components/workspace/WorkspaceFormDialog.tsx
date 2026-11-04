import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { COURSE_TITLE_MAX, type CreateWorkspaceRequest } from '@muaeen/shared';
import { ApiError } from '../../services/apiClient';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Notice } from '../ui/Notice';
import { TextField } from '../ui/TextField';

/** Create a course (FR-8) or rename one (FR-10): title required, faculty and course code optional. */
export function WorkspaceFormDialog({
  open,
  mode,
  initial,
  onSubmit,
  onClose,
}: {
  open: boolean;
  mode: 'create' | 'edit';
  initial?: CreateWorkspaceRequest;
  onSubmit(values: CreateWorkspaceRequest): Promise<void>;
  onClose(): void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onClose={onClose} title={t(mode === 'create' ? 'workspace.createTitle' : 'workspace.renameTitle')}>
      {open && <WorkspaceForm mode={mode} initial={initial} onSubmit={onSubmit} onClose={onClose} />}
    </Dialog>
  );
}

function WorkspaceForm({
  mode,
  initial,
  onSubmit,
  onClose,
}: {
  mode: 'create' | 'edit';
  initial?: CreateWorkspaceRequest;
  onSubmit(values: CreateWorkspaceRequest): Promise<void>;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const [title, setTitle] = useState(initial?.courseTitle ?? '');
  const [faculty, setFaculty] = useState(initial?.faculty ?? '');
  const [code, setCode] = useState(initial?.courseCode ?? '');
  const [titleError, setTitleError] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setTitleError(t('workspace.titleRequired'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit({ courseTitle: title.trim(), faculty: faculty.trim() || null, courseCode: code.trim() || null });
      onClose();
    } catch (err) {
      setError(t(`errors.${err instanceof ApiError && ['network', 'bad_request'].includes(err.code) ? err.code : 'internal'}`));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={(e) => void submit(e)} noValidate>
      {error && <Notice tone="error">{error}</Notice>}
      <TextField label={t('workspace.courseTitle')} value={title} maxLength={COURSE_TITLE_MAX} error={titleError} onChange={(e) => setTitle(e.target.value)} autoFocus />
      <TextField label={t('workspace.faculty')} hint={t('common.optional')} value={faculty} maxLength={120} onChange={(e) => setFaculty(e.target.value)} />
      <TextField label={t('workspace.courseCode')} hint={t('common.optional')} value={code} maxLength={40} onChange={(e) => setCode(e.target.value)} dir="auto" />
      <div className="dialog-actions">
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="primary" loading={busy}>
          {t(mode === 'create' ? 'workspace.create' : 'common.save')}
        </Button>
      </div>
    </form>
  );
}
