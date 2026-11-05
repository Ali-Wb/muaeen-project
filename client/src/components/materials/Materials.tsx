import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { DocumentItem, RecordingItem } from '@muaeen/shared';
import { useJobProgress } from '../../hooks/useJobProgress';
import { formatSize } from '../../lib/format';
import { ApiError, api, uploadFile } from '../../services/apiClient';
import { liveStore } from '../../lib/liveStore';
import { Icon } from '../ui/Icon';
import { ConfirmDialog } from '../ConfirmDialog';
import { JobProgress } from '../JobProgress';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { Notice } from '../ui/Notice';
import { LoadingState } from '../ui/Spinner';

const DOC_EXT = ['pdf', 'pptx', 'docx', 'png', 'jpg', 'jpeg'];
const AUDIO_EXT = ['mp3', 'm4a', 'wav'];
const ACCEPT = [...DOC_EXT, ...AUDIO_EXT].map((e) => `.${e}`).join(',');
const extOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';

interface UploadTask {
  id: number;
  name: string;
  progress: number;
  state: 'uploading' | 'done' | 'failed';
  error?: string;
}

/**
 * Course material (FR-11..FR-19): upload several files at once with progress,
 * see each file's processing status, open or download the original, remove it.
 */
export function Materials({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const docs = useQuery({ queryKey: ['documents', workspaceId], queryFn: () => api.documents(workspaceId) });
  const recs = useQuery({ queryKey: ['recordings', workspaceId], queryFn: () => api.recordings(workspaceId) });
  const limits = useQuery({ queryKey: ['limits'], queryFn: api.limits, staleTime: Infinity });
  const [tasks, setTasks] = useState<UploadTask[]>([]);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const nextId = useRef(1);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['documents', workspaceId] });
    void queryClient.invalidateQueries({ queryKey: ['recordings', workspaceId] });
    void queryClient.invalidateQueries({ queryKey: ['jobs', workspaceId] });
  };

  function rejection(file: File, err: unknown): string {
    const isWav = extOf(file.name) === 'wav';
    const code = err instanceof ApiError ? err.code : 'internal';
    const limitMb = (err instanceof ApiError && typeof err.details.limitMb === 'number' && err.details.limitMb) || limits.data?.maxUploadMb || 50;
    if (code === 'file_too_large') return t(isWav ? 'upload.tooLargeWav' : 'upload.tooLarge', { limit: limitMb });
    if (['unsupported_type', 'wrong_kind', 'duplicate_file', 'empty_file', 'network'].includes(code)) return t(`upload.${code}`);
    return t('errors.internal');
  }

  function update(id: number, patch: Partial<UploadTask>) {
    setTasks((list) => list.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  }

  async function uploadAll(files: FileList | File[]) {
    const max = (limits.data?.maxUploadMb ?? 50) * 1024 * 1024;
    const batch = [...files].map((file) => ({ file, id: nextId.current++ }));
    setTasks((list) => [...list.filter((x) => x.state !== 'done'), ...batch.map(({ file, id }) => ({ id, name: file.name, progress: 0, state: 'uploading' as const }))]);
    // Two at a time keeps a phone connection responsive.
    const queue = [...batch];
    const worker = async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        const { file, id } = item;
        const ext = extOf(file.name);
        try {
          if (![...DOC_EXT, ...AUDIO_EXT].includes(ext)) throw new ApiError('unsupported_type', 415, 'extension');
          if (file.size > max) throw new ApiError('file_too_large', 413, 'size', { limitMb: limits.data?.maxUploadMb });
          await uploadFile(workspaceId, AUDIO_EXT.includes(ext) ? 'recordings' : 'documents', file, (p) => update(id, { progress: p }));
          update(id, { progress: 1, state: 'done' });
          refresh();
        } catch (err) {
          update(id, { state: 'failed', error: rejection(file, err) });
        }
      }
    };
    await Promise.all([worker(), worker()]);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files.length) void uploadAll(e.dataTransfer.files);
  }

  const items = [...(docs.data ?? []).map((d) => ({ kind: 'documents' as const, d })), ...(recs.data ?? []).map((r) => ({ kind: 'recordings' as const, r }))];

  return (
    <div className="materials">
      <div
        className={`dropzone${dragging ? ' dropzone-active' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <div>
          <p className="dropzone-title">{t('upload.title')}</p>
          <p className="field-hint" id="upload-rules">
            {t('upload.rules', { limit: limits.data?.maxUploadMb ?? 50 })}
          </p>
        </div>
        <div className="dropzone-actions">
          <Button variant="primary" onClick={() => input.current?.click()} aria-describedby="upload-rules">
            {t('upload.choose')}
          </Button>
          {/* FR-20: record a lecture live instead of uploading a recording. */}
          <Link to={`/workspaces/${workspaceId}/record`} className="button button-secondary">
            <Icon name="mic" />
            <span>{t('record.title')}</span>
          </Link>
        </div>
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPT}
          hidden
          onChange={(e) => {
            if (e.target.files?.length) void uploadAll(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      <UnsavedRecordings workspaceId={workspaceId} />

      {tasks.length > 0 && (
        <ul className="upload-list" aria-live="polite">
          {tasks.map((task) => (
            <li key={task.id} className={`upload-item upload-${task.state}`}>
              <div className="upload-row">
                <span className="upload-name" dir="auto">
                  {task.name}
                </span>
                <span className="upload-state">
                  {task.state === 'uploading' ? `${Math.round(task.progress * 100)}%` : t(`upload.state.${task.state}`)}
                </span>
              </div>
              {task.state === 'uploading' && (
                <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(task.progress * 100)} aria-label={task.name}>
                  <div className="progress-fill" style={{ inlineSize: `${task.progress * 100}%` }} />
                </div>
              )}
              {task.error && <p className="field-error">{task.error}</p>}
            </li>
          ))}
        </ul>
      )}

      {docs.isPending || recs.isPending ? (
        <LoadingState label={t('common.loading')} />
      ) : docs.isError || recs.isError ? (
        <Notice tone="error">{t('errors.internal')}</Notice>
      ) : items.length === 0 ? (
        <EmptyState title={t('materials.emptyTitle')}>{t('materials.emptyText')}</EmptyState>
      ) : (
        <ul className="material-list">
          {items.map((item) =>
            item.kind === 'documents' ? (
              <DocumentRow key={item.d.id} workspaceId={workspaceId} doc={item.d} onChanged={refresh} />
            ) : (
              <RecordingRow key={item.r.id} workspaceId={workspaceId} rec={item.r} onChanged={refresh} />
            ),
          )}
        </ul>
      )}
    </div>
  );
}

function FileActions({ workspaceId, kind, id, name, onRemoved, noOpen = false, first }: { workspaceId: string; kind: 'documents' | 'recordings'; id: string; name: string; onRemoved(): void; noOpen?: boolean; first?: ReactNode }) {
  const { t } = useTranslation();
  const [confirm, setConfirm] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState(false);
  async function open() {
    setOpening(true);
    setError(false);
    // Open the tab first (popup blockers allow it only during the click), then point it at the signed link.
    const tab = window.open('', '_blank');
    try {
      const link = await api.fileLink(workspaceId, kind, id);
      if (tab) {
        tab.opener = null;
        tab.location.href = link.url;
      } else window.location.href = link.url;
    } catch {
      tab?.close();
      setError(true);
    } finally {
      setOpening(false);
    }
  }
  return (
    <div className="row-actions">
      {first}
      {!noOpen && (
        <Button variant="ghost" loading={opening} onClick={() => void open()}>
          {t('materials.open')}
        </Button>
      )}
      <Button variant="ghost" onClick={() => setConfirm(true)}>
        {t('materials.remove')}
      </Button>
      {error && <p className="field-error">{t('materials.openFailed')}</p>}
      <ConfirmDialog
        open={confirm}
        title={t('materials.removeTitle')}
        confirmLabel={t('materials.removeConfirm')}
        onClose={() => setConfirm(false)}
        onConfirm={async () => {
          await api.removeFile(workspaceId, kind, id);
          onRemoved();
        }}
      >
        <p>
          <bdi>{name}</bdi> — {t('materials.removeText')}
        </p>
      </ConfirmDialog>
    </div>
  );
}

function DocumentRow({ workspaceId, doc, onChanged }: { workspaceId: string; doc: DocumentItem; onChanged(): void }) {
  const { t } = useTranslation();
  const active = doc.extractionStatus === 'pending' || doc.extractionStatus === 'processing';
  const job = useJobProgress(active ? doc.jobId : null, onChanged);
  const tone = { completed: 'positive', no_text: 'warning', failed: 'negative', pending: 'neutral', processing: 'neutral' }[doc.extractionStatus];
  return (
    <li className="material-row">
      <div className="material-main">
        <span className="material-type">{t(`materials.type.${doc.fileType}`)}</span>
        <span className="material-name" dir="auto">
          {doc.fileName}
        </span>
        <span className="material-meta num">
          <bdi dir="ltr">{formatSize(doc.sizeBytes)}</bdi>
          {doc.pageCount ? ` · ${t(doc.fileType === 'pptx' ? 'materials.slides' : 'materials.pages', { count: doc.pageCount })}` : ''}
        </span>
      </div>
      <span className={`pill pill-${tone}`}>{t(`materials.status.${doc.extractionStatus}`)}</span>
      <FileActions workspaceId={workspaceId} kind="documents" id={doc.id} name={doc.fileName} onRemoved={onChanged} />
      {job && active && <JobProgress job={job} compact />}
      {doc.extractionError && (doc.extractionStatus === 'no_text' || doc.extractionStatus === 'failed') && (
        <p className="material-problem">{t(`materials.problem.${doc.extractionError}`)}</p>
      )}
    </li>
  );
}

function RecordingRow({ workspaceId, rec, onChanged }: { workspaceId: string; rec: RecordingItem; onChanged(): void }) {
  const { t } = useTranslation();
  const active = rec.transcriptionStatus === 'pending' || rec.transcriptionStatus === 'processing';
  const job = useJobProgress(active ? rec.jobId : null, onChanged);
  const tone = { completed: 'positive', failed: 'negative', pending: 'neutral', processing: 'neutral' }[rec.transcriptionStatus];
  // A live recording without a job is still being recorded or uploaded.
  const unfinished = rec.mode === 'live' && !rec.jobId;
  return (
    <li className="material-row">
      <div className="material-main">
        <span className="material-type">{t(rec.mode === 'live' ? 'materials.type.live' : 'materials.type.audio')}</span>
        <span className="material-name" dir="auto">
          {rec.transcriptionStatus === 'completed' ? <Link to={`/workspaces/${workspaceId}/recordings/${rec.id}`}>{rec.fileName}</Link> : rec.fileName}
        </span>
        <span className="material-meta num">
          {rec.durationSec !== null && <bdi dir="ltr">{formatDuration(rec.durationSec)}</bdi>}
          {rec.durationSec !== null && rec.sizeBytes !== null && ' · '}
          {rec.sizeBytes !== null && <bdi dir="ltr">{formatSize(rec.sizeBytes)}</bdi>}
        </span>
      </div>
      <span className={`pill pill-${tone}`}>{t(unfinished ? 'materials.transcription.recording' : `materials.transcription.${rec.transcriptionStatus}`)}</span>
      <FileActions
        workspaceId={workspaceId}
        kind="recordings"
        id={rec.id}
        name={rec.fileName}
        onRemoved={onChanged}
        noOpen={unfinished}
        first={
          rec.transcriptionStatus === 'completed' && (
            <Link to={`/workspaces/${workspaceId}/recordings/${rec.id}`} className="button button-ghost">
              {t('materials.transcript')}
            </Link>
          )
        }
      />
      {job && active && <JobProgress job={job} compact />}
      {rec.transcriptionStatus === 'failed' && <p className="material-problem">{t(`materials.recordingProblem.${RECORDING_PROBLEMS.includes(rec.transcriptionError ?? '') ? rec.transcriptionError : 'internal'}`)}</p>}
    </li>
  );
}

const RECORDING_PROBLEMS = ['unreadable_audio', 'no_speech', 'no_audio', 'service_unavailable', 'internal'];

/** "1:02:05" for a recording's length. */
function formatDuration(sec: number): string {
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`;
}

/** NFR-26: a live recording still on this device (the page was closed before it was saved). */
function UnsavedRecordings({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const [count, setCount] = useState(0);
  useEffect(() => {
    let live = true;
    liveStore
      .sessions(workspaceId)
      .then((list) => live && setCount(list.length))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [workspaceId]);
  if (!count) return null;
  return (
    <Notice tone="warning" title={t('record.unsavedTitle')}>
      <p>{t('record.unsavedText')}</p>
      <Link to={`/workspaces/${workspaceId}/record`} className="button button-secondary">
        {t('record.finishSaving')}
      </Link>
    </Notice>
  );
}
