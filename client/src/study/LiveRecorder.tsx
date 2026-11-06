import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useBlocker } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { LIVE_FILE_NAME_MAX } from '@muaeen/shared';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';
import { Notice } from '../components/ui/Notice';
import { Spinner } from '../components/ui/Spinner';
import { TextField } from '../components/ui/TextField';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { LiveController, pickMimeType, type LiveSnapshot } from '../lib/liveRecorder';
import { liveStore } from '../lib/liveStore';
import { clock } from '../lib/format';

/**
 * Recording lives outside the page component: a student who leaves the page
 * after stopping still has the upload finished in the background.
 */
let active: LiveController | null = null;
const IDLE = () => () => undefined;
const NONE = () => null;

const isIos = () => /iPad|iPhone|iPod/u.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/**
 * Live lecture transcription (Arch §9.2, Figure 6; FR-20, FR-21, NFR-2,
 * NFR-21, NFR-26, NFR-35). Before each recording the student is reminded that
 * the lecturer's permission is required and confirms it. While recording, the
 * Arabic text appears as the lecture goes on; the screen is kept awake; if the
 * connection drops the recording continues on the device and is uploaded when
 * it returns. Stopping saves the audio and queues the full transcript.
 */
export function LiveRecorder({ workspaceId }: { workspaceId: string }) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [controller, setController] = useState<LiveController | null>(active);
  const snap = useSyncExternalStore(controller?.subscribe ?? IDLE, controller?.getSnapshot ?? NONE);
  const [confirmed, setConfirmed] = useState(false);
  const defaultName = useMemo(
    () => t('record.defaultName', { date: new Intl.DateTimeFormat(i18n.resolvedLanguage === 'ar' ? 'ar' : 'en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date()) }),
    [t, i18n.resolvedLanguage],
  );
  const [name, setName] = useState('');
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<'microphone' | 'no_microphone' | 'unsupported' | 'storage' | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [wasHidden, setWasHidden] = useState(false);

  const phase = snap?.phase ?? null;
  const busy = phase === 'recording' || phase === 'saving';

  // A recording interrupted by a reload (or a closed tab) is uploaded and saved now (NFR-26).
  useEffect(() => {
    if (active) return;
    let cancelled = false;
    void liveStore
      .sessions(workspaceId)
      .then(async (list) => {
        if (cancelled || active || !list.length) return;
        active = await LiveController.resume(list[0]!);
        setController(active);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [workspaceId, phase]);

  // When a recording is saved, the material list shows it (and its transcription job).
  useEffect(() => {
    if (phase === 'saved') {
      void queryClient.invalidateQueries({ queryKey: ['recordings', workspaceId] });
      void queryClient.invalidateQueries({ queryKey: ['jobs', workspaceId] });
    }
  }, [phase, queryClient, workspaceId]);

  // Keep the screen awake while recording; ask again when the page comes back into view.
  useEffect(() => {
    if (phase !== 'recording' || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    const acquire = () => {
      if (document.visibilityState === 'visible')
        void navigator.wakeLock
          .request('screen')
          .then((l) => (lock = l))
          .catch(() => undefined);
    };
    acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release().catch(() => undefined);
    };
  }, [phase]);

  // iPhone suspends a page in the background: say so when the student comes back.
  useEffect(() => {
    if (phase !== 'recording' || !isIos()) return;
    const onVis = () => document.visibilityState === 'hidden' && setWasHidden(true);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [phase]);

  // Closing or reloading the tab while recording asks first; what was recorded stays on the device either way.
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);
  const blocker = useBlocker(phase === 'recording');

  async function start() {
    setProblem(null);
    const mime = pickMimeType();
    if (!mime || !navigator.mediaDevices?.getUserMedia) return setProblem('unsupported');
    setStarting(true);
    let media: MediaStream;
    try {
      media = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    } catch (err) {
      setStarting(false);
      return setProblem(err instanceof DOMException && (err.name === 'NotFoundError' || err.name === 'OverconstrainedError') ? 'no_microphone' : 'microphone');
    }
    try {
      active = await LiveController.start({ workspaceId, fileName: (name.trim() || defaultName).slice(0, LIVE_FILE_NAME_MAX), stream: media, mime });
      setStream(media);
      setController(active);
      setWasHidden(false);
    } catch {
      media.getTracks().forEach((tr) => tr.stop());
      setProblem('storage');
    } finally {
      setStarting(false);
    }
  }

  function reset() {
    active = null;
    setController(null);
    setStream(null);
    setConfirmed(false);
    setName('');
  }

  return (
    <div className="recorder">
      <header className="recorder-head">
        <h2 className="recorder-title">{t('record.title')}</h2>
        {snap && phase !== 'saved' && phase !== 'empty' && <ConnectionPill snap={snap} />}
      </header>

      {!snap ? (
        <StartPanel
          confirmed={confirmed}
          onConfirm={setConfirmed}
          name={name}
          defaultName={defaultName}
          onName={setName}
          starting={starting}
          problem={problem}
          onStart={() => void start()}
        />
      ) : phase === 'recording' ? (
        <Recording snap={snap} stream={stream} wasHidden={wasHidden} onDismissHidden={() => setWasHidden(false)} onStop={() => controller?.stop()} />
      ) : phase === 'saving' ? (
        <Saving snap={snap} />
      ) : phase === 'saved' ? (
        <div className="recorder-done">
          <Notice tone="success" title={t('record.saved')}>
            <p>{t('record.savedText')}</p>
          </Notice>
          <div className="recorder-actions">
            <Link to={`/workspaces/${workspaceId}/setup`} className="button button-secondary">
              {t('record.toMaterial')}
            </Link>
            <Button variant="primary" icon={<Icon name="mic" />} onClick={reset}>
              {t('record.another')}
            </Button>
          </div>
        </div>
      ) : phase === 'empty' ? (
        <div className="recorder-done">
          <Notice tone="info">{t('record.empty')}</Notice>
          <Button variant="primary" icon={<Icon name="mic" />} onClick={reset}>
            {t('record.another')}
          </Button>
        </div>
      ) : (
        <div className="recorder-done">
          <Notice tone="error">{t(`record.failed.${snap.error ?? 'internal'}`)}</Notice>
          <div className="recorder-actions">
            <Button
              variant="ghost"
              onClick={() => {
                void controller?.discard().finally(reset);
              }}
            >
              {t('record.discard')}
            </Button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={blocker.state === 'blocked'}
        title={t('record.leaveTitle')}
        confirmLabel={t('record.leaveConfirm')}
        onClose={() => blocker.reset?.()}
        onConfirm={async () => {
          controller?.stop();
          blocker.proceed?.();
        }}
      >
        <p>{t('record.leaveText')}</p>
      </ConfirmDialog>
    </div>
  );
}

function StartPanel(props: {
  confirmed: boolean;
  onConfirm(v: boolean): void;
  name: string;
  defaultName: string;
  onName(v: string): void;
  starting: boolean;
  problem: 'microphone' | 'no_microphone' | 'unsupported' | 'storage' | null;
  onStart(): void;
}) {
  const { t } = useTranslation();
  return (
    <form
      className="recorder-start"
      onSubmit={(e) => {
        e.preventDefault();
        if (props.confirmed) props.onStart();
      }}
    >
      {/* FR-21, NFR-35: before each recording, the reminder and the student's confirmation. */}
      <section className="permission" aria-labelledby="permission-title">
        <h3 id="permission-title" className="permission-title">
          {t('record.permissionTitle')}
        </h3>
        <p className="permission-text">{t('record.permissionText')}</p>
        <label className="permission-check">
          <input type="checkbox" checked={props.confirmed} onChange={(e) => props.onConfirm(e.target.checked)} />
          <span>{t('record.permissionConfirm')}</span>
        </label>
      </section>

      <TextField
        label={t('record.nameLabel')}
        value={props.name}
        placeholder={props.defaultName}
        maxLength={LIVE_FILE_NAME_MAX}
        dir="auto"
        onChange={(e) => props.onName(e.target.value)}
      />

      {isIos() && <p className="field-hint recorder-tip">{t('record.iosTip')}</p>}
      {props.problem && <Notice tone="error">{t(`record.problem.${props.problem}`)}</Notice>}

      <Button type="submit" variant="primary" icon={<Icon name="mic" />} loading={props.starting} disabled={!props.confirmed} className="recorder-start-button">
        {t('record.start')}
      </Button>
      {!props.confirmed && <p className="field-hint">{t('record.confirmFirst')}</p>}
    </form>
  );
}

function ConnectionPill({ snap }: { snap: LiveSnapshot }) {
  const { t } = useTranslation();
  const tone = snap.connection === 'online' ? 'positive' : snap.connection === 'offline' ? 'warning' : 'neutral';
  return (
    <span className={`pill pill-${tone} connection-pill`} role="status">
      <span className="connection-dot" aria-hidden="true" />
      {t(`record.connection.${snap.connection}`)}
    </span>
  );
}

function Recording({ snap, stream, wasHidden, onDismissHidden, onStop }: { snap: LiveSnapshot; stream: MediaStream | null; wasHidden: boolean; onDismissHidden(): void; onStop(): void }) {
  const { t } = useTranslation();
  const textRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  // The newest words stay in view unless the student scrolled back to read.
  useEffect(() => {
    const el = textRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [snap.finals, snap.interim]);

  return (
    <div className="recording">
      <div className="recording-status">
        <span className="rec-dot" aria-hidden="true" />
        <span className="rec-label">{t('record.recording')}</span>
        <span className="rec-time num" dir="ltr" role="timer" aria-label={t('record.elapsed')}>
          {clock(snap.seconds)}
        </span>
        {stream && <LevelMeter stream={stream} />}
      </div>

      {snap.connection === 'offline' && (
        <Notice tone="warning">
          {t('record.offline')} {snap.unsent > 0 && t('record.waiting', { count: snap.unsent })}
        </Notice>
      )}
      {wasHidden && (
        <div className="notice notice-warning recorder-hidden" role="status">
          <Icon name="alert" />
          <p>{t('record.backgroundWarning')}</p>
          <button type="button" className="icon-button" aria-label={t('common.close')} onClick={onDismissHidden}>
            <Icon name="close" size={14} />
          </button>
        </div>
      )}

      <section className="live-text" aria-labelledby="live-text-title">
        <h3 id="live-text-title" className="visually-hidden">
          {t('record.liveText')}
        </h3>
        <div
          ref={textRef}
          className="live-text-body"
          lang="ar"
          dir="rtl"
          aria-live="polite"
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          }}
        >
          {snap.finals.length === 0 && !snap.interim ? (
            <p className="live-text-empty" lang={undefined} dir="auto">
              {snap.liveTextUnavailable ? t('record.liveTextUnavailable') : t('record.liveTextWaiting')}
            </p>
          ) : (
            <div className="live-text-words">
              {paragraphs(snap.finals).map((para, i, all) => (
                <p key={i} className="arabic-text">
                  {para.map((piece, j) => (
                    <span key={j}>
                      {j > 0 && ' '}
                      {piece.low ? (
                        <span className="live-uncertain" title={t('transcript.uncertain')}>
                          {piece.text}
                          <span className="visually-hidden"> ({t('transcript.uncertain')})</span>
                        </span>
                      ) : (
                        piece.text
                      )}
                    </span>
                  ))}
                  {i === all.length - 1 && snap.interim && <span className="live-interim"> {snap.interim}</span>}
                </p>
              ))}
              {snap.finals.length === 0 && <p className="arabic-text live-interim">{snap.interim}</p>}
            </div>
          )}
        </div>
        {snap.liveTextUnavailable && snap.finals.length > 0 && <p className="field-hint">{t('record.liveTextUnavailable')}</p>}
        {snap.finals.some((f) => f.low) && <p className="field-hint">{t('record.uncertainHint')}</p>}
      </section>

      <div className="recorder-bar">
        <Button variant="danger" icon={<Icon name="stop" />} onClick={onStop} className="recorder-stop">
          {t('record.stop')}
        </Button>
        <p className="field-hint">{t('record.stopHint')}</p>
      </div>
    </div>
  );
}

/** Live text in readable paragraphs: a new one after a sentence end once the current one is long. */
type Piece = LiveSnapshot['finals'][number];

/** Groups the final pieces into paragraphs of about 280 characters, ending at a sentence end. */
function paragraphs(finals: Piece[]): Piece[][] {
  const out: Piece[][] = [];
  let cur: Piece[] = [];
  let length = 0;
  for (const f of finals) {
    cur.push(f);
    length += f.text.length + 1;
    if (length > 280 && /[.!?؟۔]$/u.test(f.text.trim())) {
      out.push(cur);
      cur = [];
      length = 0;
    }
  }
  if (cur.length || !out.length) out.push(cur);
  return out;
}

function Saving({ snap }: { snap: LiveSnapshot }) {
  const { t } = useTranslation();
  return (
    <div className="recorder-saving" role="status">
      <Spinner size={18} />
      <div>
        <p className="recorder-saving-title">
          {t('record.saving')} <bdi>{snap.fileName}</bdi>
        </p>
        <p className="field-hint">
          {snap.connection === 'online'
            ? snap.unsent > 0
              ? t('record.uploading', { count: snap.unsent })
              : t('record.finishing')
            : t('record.savingOffline')}
        </p>
      </div>
    </div>
  );
}

/** A small input level, so the student sees the microphone hears the lecture. */
function LevelMeter({ stream }: { stream: MediaStream }) {
  const { t } = useTranslation();
  const bar = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let ctx: AudioContext;
    try {
      ctx = new AudioContext();
    } catch {
      return;
    }
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    let frame = 0;
    const draw = () => {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (const v of data) sum += ((v - 128) / 128) ** 2;
      const level = Math.min(1, Math.sqrt(sum / data.length) * 4);
      bar.current?.style.setProperty('--level', String(level));
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => {
      cancelAnimationFrame(frame);
      void ctx.close();
    };
  }, [stream]);
  return (
    <span className="level" role="img" aria-label={t('record.level')}>
      <span ref={bar} className="level-fill" />
    </span>
  );
}
