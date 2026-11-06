import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { appendBlocks, CHAT_QUESTION_MAX, type ChatEnd, type ChatMessage, type ChatRequest, type Citation, type MaterialLocation, type RichBlock, type StreamPart } from '@muaeen/shared';
import { locationLabel } from '../components/text/location';
import { RichTextView } from '../components/text/RichTextView';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';
import { Spinner } from '../components/ui/Spinner';
import { postEventStream } from '../lib/eventStream';
import { ApiError, api } from '../services/apiClient';

interface Live {
  question: string;
  ar: RichBlock[];
  en: RichBlock[];
  error?: string;
}

/**
 * The tutor (UML Figure 3, Arch §9.4; FR-66..FR-71): questions in Arabic or
 * English, answers in simplified Arabic and English from the student's own
 * material, shown as they are checked (FR-69), with the places they come from
 * (FR-66). The conversation is kept per course (FR-70); the student can limit
 * the tutor to the topic open now (FR-71).
 */
export function TutorPanel({ workspaceId, topic, onOpenLocation }: { workspaceId: string; topic: { id: string; title: string } | null; onOpenLocation(loc: MaterialLocation, topicId: string | null): void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const history = useQuery({ queryKey: ['chat', workspaceId], queryFn: () => api.chatHistory(workspaceId) });
  const [question, setQuestion] = useState('');
  const [onlyTopic, setOnlyTopic] = useState(false);
  const [live, setLive] = useState<Live | null>(null);
  const controller = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const messages = history.data ?? [];

  // Follow the conversation as it grows.
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, live]);
  useEffect(() => () => controller.current?.abort(), []);

  async function ask(e?: FormEvent) {
    e?.preventDefault();
    const q = question.trim();
    // Only one answer streams at a time; after a failed one the student can ask again.
    if (q.length < 2 || (live && !live.error)) return;
    const c = new AbortController();
    controller.current = c;
    let state: Live = { question: q, ar: [], en: [] };
    setLive(state);
    setQuestion('');
    try {
      await postEventStream(
        `/workspaces/${workspaceId}/chat`,
        { question: q, topicId: onlyTopic && topic ? topic.id : null } satisfies ChatRequest,
        (event, data) => {
          if (event === 'part') {
            const p = data as StreamPart;
            state = { ...state, [p.section]: appendBlocks(state[p.section], p.blocks) };
            setLive(state);
          } else if (event === 'end') {
            const end = data as ChatEnd;
            queryClient.setQueryData<ChatMessage[]>(['chat', workspaceId], (old) => [...(old ?? []), end.question, end.reply]);
            state = { question: '', ar: [], en: [] };
            setLive(null);
          } else if (event === 'error') {
            state = { ...state, error: (data as { code: string }).code };
            setLive(state);
            // The question goes back into the box so it is not lost.
            setQuestion((current) => current || q);
          }
        },
        c.signal,
      );
    } catch (err) {
      if (c.signal.aborted) return;
      setLive({ ...state, error: err instanceof ApiError ? err.code : 'internal' });
      setQuestion((current) => current || q);
    }
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends; Shift+Enter starts a new line (not while an input method is composing).
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void ask();
    }
  }

  const busy = !!live && !live.error;
  return (
    <section className="tutor" aria-labelledby="tutor-title">
      <header className="tutor-head">
        <h2 id="tutor-title" className="pane-title">
          {t('tutor.title')}
        </h2>
      </header>
      <div className="tutor-body" ref={scroller}>
        {messages.length === 0 && !live && (
          <div className="tutor-intro">
            <p>{t('tutor.what')}</p>
            <ul className="tutor-rules">
              <li>{t('tutor.ruleMaterial')}</li>
              <li>{t('tutor.ruleCite')}</li>
              <li>{t('tutor.ruleRulings')}</li>
            </ul>
          </div>
        )}
        <ol className="chat" aria-live="polite">
          {messages.map((m) =>
            m.role === 'student' ? (
              <li key={m.id} className="chat-question" dir="auto">
                {m.question}
              </li>
            ) : (
              <li key={m.id} className={`chat-answer chat-${m.kind ?? 'answer'}`}>
                <Answer ar={m.answer?.ar ?? []} en={m.answer?.en ?? []} />
                {m.citations.length > 0 && <Citations citations={m.citations} onOpen={onOpenLocation} />}
              </li>
            ),
          )}
          {live && (
            <>
              <li className="chat-question" dir="auto">
                {live.question}
              </li>
              <li className="chat-answer" aria-busy={busy}>
                {live.error ? (
                  <p className="chat-error">{t(`tutor.error.${['service_unavailable', 'network', 'rate_limited'].includes(live.error) ? live.error : 'internal'}`)}</p>
                ) : live.ar.length || live.en.length ? (
                  <Answer ar={live.ar} en={live.en} />
                ) : (
                  <p className="field-hint waiting">
                    <Spinner size={12} /> {t('tutor.thinking')}
                  </p>
                )}
              </li>
            </>
          )}
        </ol>
      </div>
      <form className="tutor-composer" onSubmit={(e) => void ask(e)}>
        {topic && (
          <label className="check-row tutor-scope">
            <input type="checkbox" checked={onlyTopic} onChange={(e) => setOnlyTopic(e.target.checked)} />
            <span>
              {t('tutor.onlyTopic')} <bdi className="tutor-scope-topic">{topic.title}</bdi>
            </span>
          </label>
        )}
        <label className="visually-hidden" htmlFor="tutor-input">
          {t('tutor.ask')}
        </label>
        <div className="tutor-input-row">
          <textarea
            id="tutor-input"
            rows={2}
            dir="auto"
            value={question}
            maxLength={CHAT_QUESTION_MAX}
            placeholder={t('tutor.ask')}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={onKey}
          />
          <Button type="submit" variant="primary" className="tutor-send" loading={busy} disabled={question.trim().length < 2} aria-label={t('tutor.send')}>
            <Icon name="send" size={16} />
          </Button>
        </div>
      </form>
    </section>
  );
}

/** FR-67: the answer in simplified Arabic, then in English. */
function Answer({ ar, en }: { ar: RichBlock[]; en: RichBlock[] }) {
  return (
    <div className="chat-answer-parts">
      {ar.length > 0 && (
        <div lang="ar" dir="rtl">
          <RichTextView blocks={ar} compact />
        </div>
      )}
      {en.length > 0 && (
        <div lang="en" dir="ltr" className="chat-answer-en">
          <RichTextView blocks={en} compact />
        </div>
      )}
    </div>
  );
}

/** FR-66: each source, by document and page, slide or time; opens that place. */
function Citations({ citations, onOpen }: { citations: Citation[]; onOpen(loc: MaterialLocation, topicId: string | null): void }) {
  const { t } = useTranslation();
  return (
    <div className="chat-sources">
      <p className="side-label">{t('tutor.sources')}</p>
      <ul>
        {citations.map((c) => (
          <li key={c.chunkId}>
            <button type="button" className="link-button" onClick={() => onOpen(c.location, c.topicId)}>
              <Icon name="text" size={12} />
              <bdi>{locationLabel(c.location, t)}</bdi>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
