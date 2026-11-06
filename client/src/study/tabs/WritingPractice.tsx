import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { WRITING_ANSWER_MAX, WRITING_ANSWER_MIN, type WritingAttempt, type WritingQuestionDetail } from '@muaeen/shared';
import { RichTextView } from '../../components/text/RichTextView';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { Notice } from '../../components/ui/Notice';
import { formatDateTime } from '../../lib/format';
import { ApiError, api } from '../../services/apiClient';

/**
 * Writing practice (Arch §4.2, §9.5; FR-38..FR-44): the topic's exam-style
 * questions; an Arabic answer; feedback in two parts — language and content —
 * each item explained in simplified Arabic and English; the model answer beside
 * the student's; every attempt kept; revise and resubmit to see what improved.
 */
export function WritingPractice({ topicId }: { topicId: string }) {
  const { t } = useTranslation();
  const list = useQuery({ queryKey: ['writing', topicId], queryFn: () => api.writingQuestions(topicId) });
  const [open, setOpen] = useState<string | null>(null);

  if (open) return <WritingQuestion id={open} topicId={topicId} onBack={() => setOpen(null)} />;
  const questions = list.data ?? [];
  return (
    <section aria-labelledby="writing-title">
      <h3 id="writing-title" className="tab-section-title">
        {t('writing.title')} <span className="count num">{questions.length}</span>
      </h3>
      {list.isPending ? null : questions.length === 0 ? (
        <p className="tab-empty">{t('writing.empty')}</p>
      ) : (
        <ul className="writing-list">
          {questions.map((q, i) => (
            <li key={q.id}>
              <button type="button" className="writing-item" onClick={() => setOpen(q.id)}>
                <span className="writing-item-n num">{i + 1}</span>
                <span className="writing-item-text">
                  <RichTextView blocks={q.prompt} compact plain />
                  <span className="writing-item-meta">{q.attempts ? t('writing.attempts', { count: q.attempts }) : t('writing.notTried')}</span>
                </span>
                <Icon name="chevron" size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function WritingQuestion({ id, topicId, onBack }: { id: string; topicId: string; onBack(): void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: ['writing-question', id], queryFn: () => api.writingQuestion(id) });
  const [draft, setDraft] = useState<string | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const attempts = useMemo(() => q.data?.attempts ?? [], [q.data]);
  const current = attempts.find((a) => a.id === shown) ?? attempts.at(-1) ?? null;
  // The editor is open for a first answer, or when the student chooses to revise.
  const editing = draft !== null || attempts.length === 0;
  const text = draft ?? '';

  const submit = useMutation({
    mutationFn: () => api.submitWriting(id, text.trim()),
    onMutate: () => setError(null),
    onSuccess: (attempt) => {
      queryClient.setQueryData<WritingQuestionDetail>(['writing-question', id], (old) => (old ? { ...old, attempts: [...old.attempts, attempt] } : old));
      void queryClient.invalidateQueries({ queryKey: ['writing', topicId] });
      setDraft(null);
      setShown(attempt.id);
    },
    onError: (err) => setError(t(`writing.error.${err instanceof ApiError && ['service_unavailable', 'network', 'rate_limited'].includes(err.code) ? err.code : 'internal'}`)),
  });

  if (!q.data) return null;
  const words = text.trim() ? text.trim().split(/\s+/u).length : 0;
  return (
    <section className="writing" aria-labelledby="writing-question">
      <button type="button" className="link-button writing-back" onClick={onBack}>
        <Icon name="back" size={14} />
        {t('writing.all')}
      </button>
      <div id="writing-question" className="writing-prompt">
        <p className="side-label">{t('writing.question')}</p>
        <RichTextView blocks={q.data.prompt} />
      </div>

      {attempts.length > 0 && (
        <div className="attempts" role="group" aria-label={t('writing.history')}>
          <span className="side-label">{t('writing.history')}</span>
          {attempts.map((a, i) => (
            <button key={a.id} type="button" className="attempt-chip" aria-pressed={current?.id === a.id && !editing} onClick={() => (setShown(a.id), setDraft(null))}>
              {t('writing.attemptN', { n: i + 1 })} <span className="num">{formatDateTime(a.submittedAt)}</span>
            </button>
          ))}
        </div>
      )}

      {editing ? (
        <form
          className="writing-editor"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim().length < WRITING_ANSWER_MIN) return setError(t('writing.tooShort'));
            submit.mutate();
          }}
          noValidate
        >
          <label htmlFor="writing-answer" className="side-label">
            {t('writing.yourAnswer')}
          </label>
          <textarea
            id="writing-answer"
            lang="ar"
            dir="rtl"
            rows={8}
            maxLength={WRITING_ANSWER_MAX}
            value={text}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t('writing.placeholder')}
          />
          <div className="writing-editor-foot">
            <span className="field-hint num">{t('writing.words', { count: words })}</span>
            <div className="form-actions">
              {attempts.length > 0 && (
                <Button variant="secondary" onClick={() => setDraft(null)}>
                  {t('common.cancel')}
                </Button>
              )}
              <Button type="submit" variant="primary" loading={submit.isPending}>
                {t(attempts.length ? 'writing.resubmit' : 'writing.submit')}
              </Button>
            </div>
          </div>
          {submit.isPending && <p className="field-hint">{t('writing.evaluating')}</p>}
          {error && <Notice tone="error">{error}</Notice>}
        </form>
      ) : (
        current && (
          <>
            <Feedback attempt={current} modelAnswer={q.data} />
            <Button variant="primary" icon={<Icon name="pen" size={14} />} onClick={() => setDraft(current.answer)}>
              {t('writing.revise')}
            </Button>
          </>
        )
      )}
    </section>
  );
}

function Feedback({ attempt, modelAnswer }: { attempt: WritingAttempt; modelAnswer: WritingQuestionDetail }) {
  const { t } = useTranslation();
  const lang = attempt.languageFeedback;
  const content = attempt.contentFeedback;
  return (
    <div className="feedback">
      {attempt.improvement && (
        <div className="feedback-improvement">
          <p className="feedback-part-title">{t('writing.improvement')}</p>
          <Bilingual ar={attempt.improvement.summaryAr} en={attempt.improvement.summaryEn} />
        </div>
      )}

      <section className="feedback-part" aria-labelledby={`lang-${attempt.id}`}>
        <h4 id={`lang-${attempt.id}`} className="feedback-part-title">
          {t('writing.language')}
        </h4>
        <Bilingual ar={lang.summaryAr} en={lang.summaryEn} />
        {lang.corrections.length === 0 ? (
          <p className="field-hint">{t('writing.noCorrections')}</p>
        ) : (
          <ol className="corrections">
            {lang.corrections.map((c, i) => (
              <li key={i} className="correction">
                <p className="correction-line" lang="ar" dir="rtl">
                  <span className="pill">{t(`writing.kind.${c.kind}`)}</span>
                  <del className="correction-original">{c.original}</del>
                  <Icon name="back" size={12} />
                  <span className="correction-suggestion">
                    <RichTextView blocks={c.suggestion} compact plain />
                  </span>
                </p>
                <Bilingual ar={c.explanationAr} en={c.explanationEn} />
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="feedback-part" aria-labelledby={`content-${attempt.id}`}>
        <h4 id={`content-${attempt.id}`} className="feedback-part-title">
          {t('writing.content')}
        </h4>
        <Bilingual ar={content.summaryAr} en={content.summaryEn} />
        <ol className="corrections">
          {content.points.map((p, i) => (
            <li key={i} className="correction">
              <p className="correction-line">
                <span className={`pill pill-${p.verdict === 'correct' ? 'positive' : p.verdict === 'incorrect' ? 'negative' : 'warning'}`}>{t(`writing.verdict.${p.verdict}`)}</span>
              </p>
              <RichTextView blocks={p.point} compact />
              <Bilingual ar={p.explanationAr} en={p.explanationEn} />
            </li>
          ))}
        </ol>
      </section>

      {/* FR-42: the model answer beside the student's. */}
      <div className="side-by-side answers">
        <div className="side answer-box" lang="ar" dir="rtl">
          <p className="side-label">{t('writing.yourAnswer')}</p>
          <p className="arabic-text answer-text">{attempt.answer}</p>
        </div>
        <div className="side answer-box" lang="ar" dir="rtl">
          <p className="side-label">{t('writing.modelAnswer')}</p>
          <RichTextView blocks={modelAnswer.modelAnswer} />
        </div>
      </div>
    </div>
  );
}

/** FR-41: an explanation in simplified Arabic and English, side by side. */
function Bilingual({ ar, en }: { ar: WritingAttempt['contentFeedback']['summaryAr']; en: WritingAttempt['contentFeedback']['summaryEn'] }) {
  return (
    <div className="bilingual">
      <div lang="ar" dir="rtl">
        <RichTextView blocks={ar} compact />
      </div>
      <div lang="en" dir="ltr">
        <RichTextView blocks={en} compact />
      </div>
    </div>
  );
}
