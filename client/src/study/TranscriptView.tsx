import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { normaliseArabic, SEGMENT_TEXT_MAX, type RecordingTranscript, type TranscriptSegmentItem } from '@muaeen/shared';
import { Button } from '../components/ui/Button';
import { Dialog } from '../components/ui/Dialog';
import { Icon } from '../components/ui/Icon';
import { Notice } from '../components/ui/Notice';
import { useToast } from '../components/ui/Toast';
import { ApiError, api } from '../services/apiClient';
import { PassageExplanations, type ExplainRequestState } from './tabs/PassageExplanations';

/** 75 → "1:15", 3725 → "1:02:05" (always left to right). */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Search ignores tashkeel, hamza forms and punctuation, as students type without them. */
const norm = (s: string) => normaliseArabic(s) || s.toLowerCase().trim();

/**
 * A recording's transcript (FR-23..FR-26, FR-28): timed segments, each of
 * which plays the audio from its start (FR-24); search and correction (FR-25,
 * G9); low-confidence segments marked in words, not only by colour (FR-26).
 * `startAt` (seconds, from a citation) plays from that time.
 */
export function TranscriptView({
  workspaceId,
  recordingId,
  startAt,
  explainRequest,
  onCloseExplain,
}: {
  workspaceId: string;
  recordingId: string;
  startAt: number | null;
  explainRequest: ExplainRequestState | null;
  onCloseExplain(): void;
}) {
  const { t } = useTranslation();
  const transcript = useQuery({
    queryKey: ['transcript', recordingId],
    queryFn: () => api.transcript(recordingId),
    retry: (n, err) => !(err instanceof ApiError && err.status === 404) && n < 1,
    // A transcript still being made appears when it is ready.
    refetchInterval: (q) => (q.state.data && (q.state.data.status === 'pending' || q.state.data.status === 'processing') ? 5000 : false),
  });
  const player = usePlayer(workspaceId, recordingId);
  const [query, setQuery] = useState('');
  const [current, setCurrent] = useState(0);
  const listRef = useRef<HTMLOListElement>(null);
  const followRef = useRef(true);
  const jumped = useRef(false);

  const segments = useMemo(() => transcript.data?.segments ?? [], [transcript.data]);
  const matches = useMemo(() => {
    const q = norm(query);
    if (q.length < 2) return [];
    return segments.filter((s) => norm(s.text).includes(q)).map((s) => s.id);
  }, [segments, query]);
  const matchSet = useMemo(() => new Set(matches), [matches]);
  const playing = segments.find((s) => player.time >= s.start && player.time < s.end + 0.6)?.id ?? null;

  const scrollTo = useCallback((id: string, smooth = true) => {
    const el = document.getElementById(`seg-${id}`);
    el?.scrollIntoView({ block: 'center', behavior: smooth && !window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' });
  }, []);

  // A citation opened this page at a time: go there and play (FR-24).
  const started = useRef<string | null>(null);
  useEffect(() => {
    if (startAt === null || !segments.length || started.current === `${recordingId}:${startAt}`) return;
    started.current = `${recordingId}:${startAt}`;
    const seg = segments.find((s) => startAt < s.end) ?? segments.at(-1)!;
    scrollTo(seg.id, false);
    void player.playFrom(Math.max(seg.start, Math.min(startAt, seg.end)));
  }, [startAt, segments, recordingId, scrollTo, player]);

  // While playing, the current segment stays in view unless the student scrolled away.
  useEffect(() => {
    if (playing && player.playing && followRef.current) scrollTo(playing);
  }, [playing, player.playing, scrollTo]);

  const goMatch = (i: number) => {
    if (!matches.length) return;
    const n = (i + matches.length) % matches.length;
    setCurrent(n);
    jumped.current = true;
    followRef.current = false;
    scrollTo(matches[n]!);
  };

  if (transcript.isError) {
    return <Notice tone="error">{t(transcript.error instanceof ApiError && transcript.error.status === 404 ? 'transcript.missing' : 'errors.internal')}</Notice>;
  }
  const data = transcript.data;
  const lowCount = segments.filter((s) => s.lowConfidence).length;

  return (
    <div className="transcript">
      <header className="transcript-head">
        <Link to={`/workspaces/${workspaceId}/setup`} className="back-link">
          <Icon name="back" size={14} />
          <span>{t('transcript.back')}</span>
        </Link>
        <h2 className="transcript-title">
          <bdi>{data?.fileName ?? ' '}</bdi>
        </h2>
        {data && (
          <p className="transcript-meta">
            <span>{t(`transcript.mode.${data.mode}`)}</span>
            {data.durationSec !== null && (
              <>
                {' · '}
                <bdi dir="ltr" className="num">
                  {clock(data.durationSec)}
                </bdi>
              </>
            )}
            {segments.length > 0 && <> · {t('transcript.segments', { count: segments.length })}</>}
            {lowCount > 0 && <> · {t('transcript.uncertainCount', { count: lowCount })}</>}
          </p>
        )}
      </header>

      {!data ? (
        <TranscriptSkeleton />
      ) : data.status !== 'completed' ? (
        <Notice tone={data.status === 'failed' ? 'error' : 'info'}>{t(`transcript.status.${data.status}`)}</Notice>
      ) : (
        <>
          <div className="transcript-tools">
            <PlayerBar player={player} duration={data.durationSec ?? segments.at(-1)?.end ?? 0} />
            <div className="transcript-search" role="search">
              <label className="search-field">
                <Icon name="search" size={14} />
                <span className="visually-hidden">{t('transcript.search')}</span>
                <input
                  type="search"
                  value={query}
                  placeholder={t('transcript.search')}
                  dir="auto"
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setCurrent(0);
                    jumped.current = false;
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      // The first Enter shows the first match; the next ones move on.
                      goMatch(e.shiftKey ? current - 1 : jumped.current ? current + 1 : current);
                      jumped.current = true;
                    }
                  }}
                />
              </label>
              {norm(query).length >= 2 && (
                <>
                  <span className="search-count num" aria-live="polite">
                    {matches.length ? t('transcript.matchOf', { n: current + 1, count: matches.length }) : t('transcript.noMatches')}
                  </span>
                  <span className="search-nav">
                    <button type="button" className="icon-button" aria-label={t('transcript.previousMatch')} disabled={!matches.length} onClick={() => goMatch(current - 1)}>
                      <Icon name="chevron" size={14} />
                    </button>
                    <button type="button" className="icon-button search-next" aria-label={t('transcript.nextMatch')} disabled={!matches.length} onClick={() => goMatch(current + 1)}>
                      <Icon name="chevron" size={14} />
                    </button>
                  </span>
                </>
              )}
            </div>
          </div>

          {lowCount > 0 && (
            <p className="transcript-legend">
              <span className="uncertain-sample">{t('transcript.uncertain')}</span> {t('transcript.uncertainHint')}
            </p>
          )}

          <ol className="segments" dir="rtl" ref={listRef} onWheel={() => (followRef.current = false)} onTouchMove={() => (followRef.current = false)}>
            {segments.map((s) => (
              <Segment
                key={s.id}
                recordingId={recordingId}
                segment={s}
                playing={s.id === playing}
                match={matchSet.has(s.id)}
                currentMatch={matches[current] === s.id}
                onPlay={() => {
                  followRef.current = true;
                  void player.playFrom(s.start);
                }}
              />
            ))}
          </ol>
          {player.error && <Notice tone="error">{t('transcript.audioFailed')}</Notice>}
        </>
      )}

      <Dialog open={!!explainRequest} onClose={onCloseExplain} title={t('explain.title')} wide>
        <div className="transcript-explain">
          <PassageExplanations workspaceId={workspaceId} topicId={null} request={explainRequest} heading={false} />
        </div>
      </Dialog>
    </div>
  );
}

function Segment({
  recordingId,
  segment: s,
  playing,
  match,
  currentMatch,
  onPlay,
}: {
  recordingId: string;
  segment: TranscriptSegmentItem;
  playing: boolean;
  match: boolean;
  currentMatch: boolean;
  onPlay(): void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(s.text);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);

  async function save() {
    const text = draft.trim();
    if (!text || text === s.text) return setEditing(false);
    setSaving(true);
    setError(false);
    try {
      const updated = await api.correctSegment(recordingId, s.id, text);
      queryClient.setQueryData<RecordingTranscript>(['transcript', recordingId], (old) =>
        old ? { ...old, segments: old.segments.map((x) => (x.id === s.id ? { ...updated, chunkId: updated.chunkId ?? x.chunkId } : x)) } : old,
      );
      // The chunk changed (G9): the topic's Source tab shows the corrected text.
      void queryClient.invalidateQueries({ queryKey: ['topic'] });
      setEditing(false);
      toast.show(t('transcript.correctionSaved'));
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  }

  const cls = ['segment', playing && 'segment-playing', match && 'segment-match', currentMatch && 'segment-match-current', s.lowConfidence && 'segment-uncertain'].filter(Boolean).join(' ');
  return (
    <li id={`seg-${s.id}`} className={cls} data-chunk-id={s.chunkId ?? undefined}>
      <button type="button" className="segment-time num" onClick={onPlay} aria-label={t('transcript.playFrom', { time: clock(s.start) })}>
        <Icon name="play" size={10} />
        <bdi dir="ltr">{clock(s.start)}</bdi>
      </button>
      <div className="segment-body">
        {editing ? (
          <form
            className="segment-edit"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <label className="visually-hidden" htmlFor={`edit-${s.id}`}>
              {t('transcript.correctLabel', { time: clock(s.start) })}
            </label>
            <textarea
              id={`edit-${s.id}`}
              className="segment-textarea arabic-text"
              lang="ar"
              dir="rtl"
              value={draft}
              maxLength={SEGMENT_TEXT_MAX}
              rows={Math.min(8, Math.max(2, Math.ceil(draft.length / 60)))}
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  setDraft(s.text);
                  setEditing(false);
                }
              }}
            />
            {error && <p className="field-error">{t('transcript.correctionFailed')}</p>}
            <div className="segment-edit-actions">
              <Button type="submit" variant="primary" loading={saving}>
                {t('transcript.saveCorrection')}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setDraft(s.text);
                  setEditing(false);
                  setError(false);
                }}
              >
                {t('common.cancel')}
              </Button>
            </div>
          </form>
        ) : (
          <p
            className="segment-text arabic-text"
            lang="ar"
            dir="rtl"
            data-explainable=""
            onClick={() => {
              // A click plays from here (FR-24); a selection is for explaining (FR-28).
              if (window.getSelection()?.isCollapsed !== false) onPlay();
            }}
          >
            {s.text}
          </p>
        )}
        {!editing && (s.lowConfidence || s.edited) && (
          <p className="segment-flags">
            {s.lowConfidence && !s.edited && (
              <span className="pill pill-warning">
                <Icon name="alert" size={12} />
                {t('transcript.uncertain')}
              </span>
            )}
            {s.edited && (
              <span className="pill pill-neutral">
                <Icon name="check" size={12} />
                {t('transcript.corrected')}
              </span>
            )}
          </p>
        )}
      </div>
      {!editing && (
        <button
          type="button"
          className="icon-button segment-correct"
          aria-label={t('transcript.correctLabel', { time: clock(s.start) })}
          title={t('transcript.correct')}
          onClick={() => {
            setDraft(s.text);
            setEditing(true);
          }}
        >
          <Icon name="pen" size={14} />
        </button>
      )}
    </li>
  );
}

export interface Player {
  time: number;
  playing: boolean;
  loading: boolean;
  error: boolean;
  playFrom(sec: number): Promise<void>;
  toggle(): void;
  seek(sec: number): void;
}

/**
 * The recording's audio through a short-lived signed link (FR-24, NFR-16). The
 * link is fetched on first play and fetched again when it has expired.
 */
export function usePlayer(workspaceId: string, recordingId: string): Player {
  const audio = useRef<HTMLAudioElement | null>(null);
  const expires = useRef(0);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    const a = new Audio();
    a.preload = 'none';
    audio.current = a;
    const onTime = () => setTime(a.currentTime);
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    a.addEventListener('timeupdate', onTime);
    a.addEventListener('play', onPlay);
    a.addEventListener('pause', onPause);
    a.addEventListener('ended', onPause);
    return () => {
      a.pause();
      a.removeAttribute('src');
      a.removeEventListener('timeupdate', onTime);
      a.removeEventListener('play', onPlay);
      a.removeEventListener('pause', onPause);
      a.removeEventListener('ended', onPause);
      audio.current = null;
    };
  }, [recordingId]);

  const ensureSource = useCallback(async () => {
    const a = audio.current;
    if (!a) return null;
    if (!a.src || Date.now() > expires.current - 30_000) {
      const link = await api.fileLink(workspaceId, 'recordings', recordingId);
      expires.current = new Date(link.expiresAt).getTime();
      const at = a.currentTime;
      a.src = link.url;
      a.currentTime = at;
    }
    return a;
  }, [workspaceId, recordingId]);

  const playFrom = useCallback(
    async (sec: number) => {
      setLoading(true);
      setError(false);
      try {
        const a = await ensureSource();
        if (!a) return;
        a.currentTime = sec;
        setTime(sec);
        await a.play();
      } catch (err) {
        // A browser that blocks playback without a tap keeps the position; the play button starts it.
        if (!(err instanceof DOMException && err.name === 'NotAllowedError')) setError(true);
      } finally {
        setLoading(false);
      }
    },
    [ensureSource],
  );

  const toggle = useCallback(() => {
    const a = audio.current;
    if (!a) return;
    if (!a.paused) return a.pause();
    void playFrom(a.currentTime);
  }, [playFrom]);

  const seek = useCallback((sec: number) => {
    const a = audio.current;
    if (!a) return;
    setTime(sec);
    if (a.src) a.currentTime = sec;
    else void ensureSource().then((x) => x && (x.currentTime = sec));
  }, [ensureSource]);

  return useMemo(() => ({ time, playing, loading, error, playFrom, toggle, seek }), [time, playing, loading, error, playFrom, toggle, seek]);
}

function PlayerBar({ player, duration }: { player: Player; duration: number }) {
  const { t } = useTranslation();
  return (
    <div className="player" dir="ltr">
      <button
        type="button"
        className="player-toggle"
        onClick={player.toggle}
        aria-label={player.playing ? t('transcript.pause') : t('transcript.play')}
        aria-busy={player.loading}
      >
        <Icon name={player.playing ? 'pause' : 'play'} size={16} />
      </button>
      <button type="button" className="icon-button" onClick={() => player.seek(Math.max(0, player.time - 10))} aria-label={t('transcript.back10')}>
        <Icon name="replay" size={16} />
      </button>
      <input
        type="range"
        className="player-range"
        min={0}
        max={Math.max(1, Math.ceil(duration))}
        step={1}
        value={Math.min(player.time, duration)}
        onChange={(e) => player.seek(Number(e.target.value))}
        aria-label={t('transcript.position')}
        aria-valuetext={`${clock(player.time)} / ${clock(duration)}`}
        style={{ ['--fill' as string]: `${duration ? (Math.min(player.time, duration) / duration) * 100 : 0}%` }}
      />
      <span className="player-time num">
        {clock(player.time)} / {clock(duration)}
      </span>
    </div>
  );
}

function TranscriptSkeleton() {
  return (
    <div className="skeleton" aria-busy="true">
      <span className="skeleton-bar" style={{ inlineSize: '100%', blockSize: 44 }} />
      {[92, 100, 74, 96, 88, 60].map((w, i) => (
        <span key={i} className="skeleton-bar" style={{ inlineSize: `${w}%`, blockSize: 22 }} />
      ))}
    </div>
  );
}
