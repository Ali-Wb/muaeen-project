import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { appendBlocks, type ExplainEnd, type PassageExplanation, type RichBlock, type StreamPart } from '@muaeen/shared';
import { ArabicText } from '../../components/text/ArabicText';
import { locationLabel } from '../../components/text/location';
import { RichTextView } from '../../components/text/RichTextView';
import { Button } from '../../components/ui/Button';
import { Notice } from '../../components/ui/Notice';
import { Spinner } from '../../components/ui/Spinner';
import { postEventStream } from '../../lib/eventStream';
import { ApiError } from '../../services/apiClient';

/** A passage the student asked to have explained (FR-28). `key` makes each request new. */
export interface ExplainRequestState {
  key: number;
  passage: string;
  chunkId: string | null;
  /** Null for a passage outside a topic (a transcript): its explanation is shown here only. */
  topicId: string | null;
}

interface Live {
  key: number;
  passage: string;
  ar: RichBlock[];
  en: RichBlock[];
  status: 'streaming' | 'error';
  code?: string;
}

/**
 * Explanations of selected passages (Arch §9.3; FR-27, FR-31, NFR-4). The
 * original text is always shown above its explanation, never replaced; the
 * simplified Arabic and the English stream in side by side as they pass the
 * Integrity Guard. The explanation of the latest passage is shown.
 */
export function PassageExplanations({
  workspaceId,
  topicId,
  request,
  heading = true,
}: {
  workspaceId: string;
  topicId: string | null;
  request: ExplainRequestState | null;
  /** False where the surrounding dialog already names the section. */
  heading?: boolean;
}) {
  const { t } = useTranslation();
  const [live, setLive] = useState<Live | null>(null);
  // The explanation just made, with the topic it belongs to: another topic does not show it.
  const [done, setDone] = useState<{ topicId: string | null; explanation: PassageExplanation } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!request || request.topicId !== topicId) return;
    const controller = new AbortController();
    let state: Live = { key: request.key, passage: request.passage, ar: [], en: [], status: 'streaming' };
    const update = (next: Live) => {
      state = next;
      setLive(next);
    };
    // The first state is set from the stream's callbacks, not synchronously in the effect.
    queueMicrotask(() => !controller.signal.aborted && update(state));
    postEventStream(
      `/workspaces/${workspaceId}/explain`,
      { passage: request.passage, chunkId: request.chunkId, topicId: request.topicId },
      (event, data) => {
        if (event === 'part') {
          const p = data as StreamPart;
          update({ ...state, [p.section]: appendBlocks(state[p.section], p.blocks) });
        } else if (event === 'end') {
          setDone({ topicId, explanation: (data as ExplainEnd).explanation });
          setLive(null);
        } else if (event === 'error') {
          update({ ...state, status: 'error', code: (data as { code: string }).code });
        }
      },
      controller.signal,
    ).catch((err: unknown) => update({ ...state, status: 'error', code: err instanceof ApiError ? err.code : 'internal' }));
    return () => controller.abort();
  }, [request, attempt, topicId, workspaceId]);

  const shown = live || done?.topicId !== topicId ? null : (done?.explanation ?? null);
  if (!live && !shown) {
    return <p className="field-hint explain-hint">{t('explain.hint')}</p>;
  }
  return (
    <section className="explanations" aria-labelledby="explanations-title">
      <h3 id="explanations-title" className={heading ? 'tab-section-title' : 'visually-hidden'}>
        {t('explain.title')}
      </h3>
      {live && (
        <article className="explained" aria-busy={live.status === 'streaming'}>
          <Original passage={live.passage} />
          {live.status === 'error' ? (
            <Notice tone="error">
              <p>{t(`explain.error.${['not_explained', 'service_unavailable', 'network', 'rate_limited'].includes(live.code ?? '') ? live.code : 'internal'}`)}</p>
              <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
                {t('common.retry')}
              </Button>
            </Notice>
          ) : (
            <Sides ar={live.ar} en={live.en} streaming />
          )}
        </article>
      )}
      {shown && (
        <article className="explained">
          <Original passage={shown.passage} verses={shown.verses} place={shown.location ? locationLabel(shown.location, t) : null} />
          <Sides ar={shown.explanation.ar} en={shown.explanation.en} />
        </article>
      )}
    </section>
  );
}

/** FR-31: the original text, always visible beside its explanation. */
function Original({ passage, place, verses }: { passage: string; place?: string | null; verses?: PassageExplanation['verses'] }) {
  const { t } = useTranslation();
  return (
    <div className="explained-original">
      <p className="side-label">
        {t('explain.original')}
        {place && (
          <>
            {' · '}
            <bdi>{place}</bdi>
          </>
        )}
      </p>
      <ArabicText text={passage} verses={verses} className="explained-passage" />
    </div>
  );
}

/** FR-27: simplified Arabic and English side by side. */
function Sides({ ar, en, streaming = false }: { ar: RichBlock[]; en: RichBlock[]; streaming?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="side-by-side" aria-live={streaming ? 'polite' : undefined}>
      <div className="side" lang="ar" dir="rtl">
        <p className="side-label">{t('explanation.simplifiedAr')}</p>
        {ar.length ? <RichTextView blocks={ar} /> : streaming && <Waiting />}
      </div>
      <div className="side" lang="en" dir="ltr">
        <p className="side-label">{t('explanation.english')}</p>
        {en.length ? <RichTextView blocks={en} /> : streaming && <Waiting />}
      </div>
    </div>
  );
}

function Waiting() {
  const { t } = useTranslation();
  return (
    <p className="field-hint waiting">
      <Spinner size={12} /> {t('explain.waiting')}
    </p>
  );
}
