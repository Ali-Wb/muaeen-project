import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { TopicDetail, TopicSource } from '@muaeen/shared';
import { ArabicText } from '../../components/text/ArabicText';
import { placeLabel } from '../../components/text/location';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { useToast } from '../../components/ui/Toast';
import { api } from '../../services/apiClient';

const isArabic = (s: string) => {
  const ar = (s.match(/[؀-ۿ]/gu) ?? []).length;
  const lat = (s.match(/[A-Za-z]/gu) ?? []).length;
  return ar >= lat;
};

/**
 * Source tab (FR-16, FR-19, FR-59): the topic's original text from its
 * chunks, grouped by file and by page, slide, paragraph or time, with a link to
 * the original file. `focus` ("<file id>:<kind>:<value>") scrolls to a place.
 */
export function SourceTab({ topic, focus }: { topic: TopicDetail; focus: string | null }) {
  const { t } = useTranslation();

  useEffect(() => {
    if (!focus) return;
    const [file, kind, value] = focus.split(':');
    const chunk = topic.sources
      .filter((s) => (s.documentId ?? s.recordingId) === file)
      .flatMap((s) => s.chunks)
      .find((c) => c.location.kind === kind && (String(c.location.value) === value || (c.location.to !== undefined && Number(value) >= c.location.value && Number(value) <= c.location.to)));
    if (!chunk) return;
    const el = document.getElementById(`chunk-${chunk.id}`);
    el?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    el?.focus({ preventScroll: true });
    // A brief highlight shows which place the link pointed to.
    el?.classList.add('source-chunk-flash');
    const timer = window.setTimeout(() => el?.classList.remove('source-chunk-flash'), 1600);
    return () => {
      window.clearTimeout(timer);
      el?.classList.remove('source-chunk-flash');
    };
  }, [focus, topic]);

  if (!topic.sources.length) {
    return <p className="tab-empty">{t('source.empty')}</p>;
  }
  return (
    <div className="source">
      {topic.sources.map((s) => (
        <section key={s.documentId ?? s.recordingId} className="source-file" aria-label={s.fileName}>
          <header className="source-file-head">
            <h3 className="source-file-name">
              <bdi>{s.fileName}</bdi>
            </h3>
            {s.recordingId ? (
              // FR-23, FR-24: a lecture's passages open in its transcript, with the audio.
              <Link to={`/workspaces/${topic.workspaceId}/recordings/${s.recordingId}`} className="button button-ghost">
                <Icon name="text" size={14} />
                <span>{t('source.openTranscript')}</span>
              </Link>
            ) : (
              <OpenOriginal workspaceId={topic.workspaceId} source={s} />
            )}
          </header>
          {s.chunks.map((c) => (
            <article key={c.id} id={`chunk-${c.id}`} tabIndex={-1} className="source-chunk">
              {c.location.kind === 'time' && s.recordingId ? (
                <Link to={`/workspaces/${topic.workspaceId}/recordings/${s.recordingId}?t=${c.location.value}`} className="source-place source-play" aria-label={t('transcript.playFrom', { time: placeLabel(c.location, t) })}>
                  <Icon name="play" size={10} />
                  <bdi dir="ltr">{placeLabel(c.location, t)}</bdi>
                </Link>
              ) : (
                <p className="source-place">{placeLabel(c.location, t)}</p>
              )}
              {isArabic(c.content) ? (
                <ArabicText text={c.content} verses={c.verses} hadith={c.hadith} className="source-text" />
              ) : (
                <div className="source-text source-text-plain" dir="auto" data-explainable="">
                  {c.content}
                </div>
              )}
            </article>
          ))}
        </section>
      ))}
    </div>
  );
}

/** FR-19: the original file through a short-lived signed link. */
function OpenOriginal({ workspaceId, source }: { workspaceId: string; source: TopicSource }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const kind = source.documentId ? 'documents' : 'recordings';
  const id = source.documentId ?? source.recordingId!;
  return (
    <Button
      variant="ghost"
      loading={busy}
      icon={<Icon name="external" size={14} />}
      onClick={async () => {
        // Open the tab first (pop-up blockers allow it only in the click), then point it at the link.
        const win = window.open('', '_blank');
        setBusy(true);
        try {
          const link = await api.fileLink(workspaceId, kind, id);
          if (win) win.location.href = link.url;
          else window.location.href = link.url;
        } catch {
          win?.close();
          toast.show(t('source.openFailed'), 'error');
        } finally {
          setBusy(false);
        }
      }}
    >
      {t('source.openOriginal')}
    </Button>
  );
}
