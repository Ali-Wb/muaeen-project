import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { SHORT_ANSWER_TEXT_MAX, richTextToPlain, type QuizAnswer, type QuizAttemptResult, type QuizQuestion, type RichText } from '@muaeen/shared';
import { RichTextView } from '../../components/text/RichTextView';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { Notice } from '../../components/ui/Notice';
import { api } from '../../services/apiClient';
import { percent } from './PracticeTab';

/** An Arabic answer is laid out right to left in either interface language, its letter beside its text. */
const isArabic = (s: string) => (s.match(/[\u0600-\u06FF]/gu) ?? []).length >= (s.match(/[A-Za-z]/gu) ?? []).length;

interface Given {
  choice?: number;
  text?: string;
  revealed: boolean;
  selfMark?: 'right' | 'wrong';
}

/**
 * Taking a quiz (FR-72, FR-73, G7), one question at a time. A multiple-choice
 * answer is shown right or wrong at once; a short answer shows the model
 * answer and the student marks it. After each answer its explanation appears
 * in simplified Arabic and English. The server scores and keeps the attempt.
 */
export function QuizRunner({ quizId, topicId, onClose }: { quizId: string; topicId: string; onClose(): void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const quiz = useQuery({ queryKey: ['quiz', quizId], queryFn: () => api.quiz(quizId) });
  const [index, setIndex] = useState(0);
  const [given, setGiven] = useState<Record<string, Given>>({});
  const submit = useMutation({
    mutationFn: (answers: QuizAnswer[]) => api.submitQuiz(quizId, answers),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['practice', topicId] });
      void queryClient.invalidateQueries({ queryKey: ['quiz', quizId] });
    },
  });

  const questions = quiz.data?.questions ?? [];
  const restart = () => {
    setIndex(0);
    setGiven({});
    submit.reset();
  };

  if (quiz.isError) return <Notice tone="error">{t('errors.internal')}</Notice>;
  if (!quiz.data) return <div className="skeleton" aria-busy="true"><span className="skeleton-bar" style={{ inlineSize: '100%', blockSize: 160 }} /></div>;
  if (submit.data) return <QuizResult result={submit.data} questions={questions} onAgain={restart} onClose={onClose} />;

  const q = questions[index]!;
  const g = given[q.id] ?? { revealed: false };
  const set = (patch: Partial<Given>) => setGiven((old) => ({ ...old, [q.id]: { ...(old[q.id] ?? { revealed: false }), ...patch } }));
  const done = q.kind === 'mcq' ? g.revealed : !!g.selfMark;
  const last = index === questions.length - 1;

  function finish() {
    submit.mutate(
      questions.map((x): QuizAnswer => {
        const a = given[x.id]!;
        return x.kind === 'mcq' ? { questionId: x.id, choice: a.choice! } : { questionId: x.id, selfMark: a.selfMark!, ...(a.text?.trim() ? { text: a.text.trim() } : {}) };
      }),
    );
  }

  return (
    <div className="quiz">
      <div className="quiz-top">
        <button type="button" className="back-link quiz-back" onClick={onClose}>
          <Icon name="back" size={14} />
          <span>{t('quiz.stop')}</span>
        </button>
        <p className="quiz-progress-label num" aria-live="polite">
          {t('quiz.position', { n: index + 1, total: questions.length })}
        </p>
      </div>
      <div className="quiz-progress" role="progressbar" aria-valuemin={0} aria-valuemax={questions.length} aria-valuenow={index + (done ? 1 : 0)} aria-label={t('quiz.progress')}>
        <span style={{ inlineSize: `${((index + (done ? 1 : 0)) / questions.length) * 100}%` }} />
      </div>

      <article className="question" aria-labelledby={`q-${q.id}`}>
        <p className="side-label">{t(q.kind === 'mcq' ? 'quiz.kindMcq' : 'quiz.kindShort')}</p>
        <div id={`q-${q.id}`} className="question-prompt">
          <RichTextView blocks={q.prompt} />
        </div>

        {q.kind === 'mcq' ? (
          <Options question={q} given={g} onChoose={(choice) => set({ choice, revealed: true })} />
        ) : (
          <ShortAnswer question={q} given={g} onChange={set} />
        )}

        {g.revealed && <Explanation ar={q.explanationAr} en={q.explanationEn} />}
      </article>

      {submit.isError && <Notice tone="error">{t('quiz.saveFailed')}</Notice>}
      <div className="quiz-nav">
        {last ? (
          <Button variant="primary" disabled={!done} loading={submit.isPending} onClick={finish}>
            {t('quiz.finish')}
          </Button>
        ) : (
          <Button variant="primary" disabled={!done} onClick={() => setIndex(index + 1)}>
            {t('quiz.next')}
          </Button>
        )}
        {!done && <p className="field-hint">{t(q.kind === 'mcq' ? 'quiz.chooseFirst' : g.revealed ? 'quiz.markFirst' : 'quiz.revealFirst')}</p>}
      </div>
    </div>
  );
}

function Options({ question: q, given: g, onChoose }: { question: Extract<QuizQuestion, { kind: 'mcq' }>; given: Given; onChoose(i: number): void }) {
  const { t } = useTranslation();
  const right = g.revealed && g.choice === q.correctIndex;
  return (
    <>
      <div className="options" role="group" aria-label={t('quiz.options')}>
        {q.options.map((o, i) => {
          const state = !g.revealed ? '' : i === q.correctIndex ? ' option-correct' : i === g.choice ? ' option-wrong' : ' option-dim';
          return (
            <button key={i} type="button" className={`option${state}`} dir={isArabic(richTextToPlain(o)) ? 'rtl' : 'ltr'} disabled={g.revealed} aria-pressed={g.choice === i} onClick={() => onChoose(i)}>
              <span className="option-letter" aria-hidden="true">
                {g.revealed && i === q.correctIndex ? <Icon name="check" size={14} /> : g.revealed && i === g.choice ? <Icon name="close" size={14} /> : (t('quiz.letters').split(' ')[i] ?? String(i + 1))}
              </span>
              <span className="option-text" dir="auto">
                {richTextToPlain(o)}
              </span>
            </button>
          );
        })}
      </div>
      {g.revealed && (
        <p className={`verdict ${right ? 'verdict-right' : 'verdict-wrong'}`} role="status">
          <Icon name={right ? 'check' : 'close'} size={14} />
          {t(right ? 'quiz.right' : 'quiz.wrong')}
        </p>
      )}
    </>
  );
}

function ShortAnswer({ question: q, given: g, onChange }: { question: Extract<QuizQuestion, { kind: 'short_answer' }>; given: Given; onChange(p: Partial<Given>): void }) {
  const { t } = useTranslation();
  return (
    <div className="short-answer">
      <label className="field">
        <span>{t('quiz.yourAnswer')}</span>
        <textarea
          className="short-answer-input arabic-text"
          dir="auto"
          rows={3}
          maxLength={SHORT_ANSWER_TEXT_MAX}
          value={g.text ?? ''}
          readOnly={g.revealed}
          placeholder={t('quiz.yourAnswerHint')}
          onChange={(e) => onChange({ text: e.target.value })}
        />
      </label>
      {!g.revealed ? (
        <Button variant="secondary" icon={<Icon name="eye" />} onClick={() => onChange({ revealed: true })}>
          {t('quiz.showModel')}
        </Button>
      ) : (
        <>
          <div className="model-answer">
            <p className="side-label">{t('quiz.modelAnswer')}</p>
            <RichTextView blocks={q.modelAnswer} />
          </div>
          {/* G7: the student marks a short answer themselves. */}
          <fieldset className="self-mark">
            <legend>{t('quiz.selfMarkQuestion')}</legend>
            <div className="self-mark-buttons">
              <button type="button" className={`self-mark-button${g.selfMark === 'right' ? ' self-mark-right' : ''}`} aria-pressed={g.selfMark === 'right'} onClick={() => onChange({ selfMark: 'right' })}>
                <Icon name="check" size={14} /> {t('quiz.markRight')}
              </button>
              <button type="button" className={`self-mark-button${g.selfMark === 'wrong' ? ' self-mark-wrong' : ''}`} aria-pressed={g.selfMark === 'wrong'} onClick={() => onChange({ selfMark: 'wrong' })}>
                <Icon name="close" size={14} /> {t('quiz.markWrong')}
              </button>
            </div>
          </fieldset>
        </>
      )}
    </div>
  );
}

/** FR-72: every question's explanation in simplified Arabic and English. */
/** `plain` drops glossary-term highlighting (inside a flashcard, a tap turns the card). */
export function Explanation({ ar, en, plain = false }: { ar: RichText; en: RichText; plain?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="side-by-side question-explanation">
      <div className="side" lang="ar" dir="rtl">
        <p className="side-label">{t('explanation.simplifiedAr')}</p>
        <RichTextView blocks={ar} plain={plain} />
      </div>
      <div className="side" lang="en" dir="ltr">
        <p className="side-label">{t('explanation.english')}</p>
        <RichTextView blocks={en} plain={plain} />
      </div>
    </div>
  );
}

function QuizResult({ result, questions, onAgain, onClose }: { result: QuizAttemptResult; questions: QuizQuestion[]; onAgain(): void; onClose(): void }) {
  const { t } = useTranslation();
  const byId = new Map(result.results.map((r) => [r.questionId, r.correct]));
  return (
    <div className="quiz-result">
      <p className="side-label">{t('quiz.resultTitle')}</p>
      <p className="quiz-result-score num">
        {percent(result.score)} <span className="quiz-result-of">{t('quiz.ofTotal', { n: result.correct, total: result.total })}</span>
      </p>
      <p className="field-hint">{t('quiz.saved')}</p>
      <ol className="result-list">
        {questions.map((q) => {
          const ok = byId.get(q.id);
          return (
            <li key={q.id} className={ok ? 'result-right' : 'result-wrong'}>
              <Icon name={ok ? 'check' : 'close'} size={14} />
              <span className="visually-hidden">{t(ok ? 'quiz.right' : 'quiz.wrong')}</span>
              <span className="result-prompt" dir="auto">
                {richTextToPlain(q.prompt)}
              </span>
            </li>
          );
        })}
      </ol>
      <div className="quiz-nav">
        <Button variant="primary" icon={<Icon name="replay" />} onClick={onAgain}>
          {t('quiz.again')}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          {t('quiz.backToPractice')}
        </Button>
      </div>
    </div>
  );
}
