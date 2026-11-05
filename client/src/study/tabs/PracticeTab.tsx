import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { QuizSummary, TopicDetail } from '@muaeen/shared';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { Notice } from '../../components/ui/Notice';
import { formatDateTime } from '../../lib/format';
import { api } from '../../services/apiClient';
import { FlashcardReview } from './FlashcardReview';
import { QuizRunner } from './QuizRunner';
import { WritingPractice } from './WritingPractice';

type Mode = { kind: 'overview' } | { kind: 'quiz'; quizId: string } | { kind: 'cards' };

export const percent = (score: number) => `${Math.round(score * 100)}%`;

/**
 * Practice tab (Arch §4.2): the topic's quiz (FR-72, FR-73), its flashcards
 * and glossary flashcards (FR-36), and writing practice (FR-38..FR-44).
 */
export function PracticeTab({ topic }: { topic: TopicDetail }) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>({ kind: 'overview' });
  const practice = useQuery({ queryKey: ['practice', topic.id], queryFn: () => api.practice(topic.id) });

  if (mode.kind === 'quiz') return <QuizRunner quizId={mode.quizId} topicId={topic.id} onClose={() => setMode({ kind: 'overview' })} />;
  if (mode.kind === 'cards' && practice.data) return <FlashcardReview cards={practice.data.flashcards} onClose={() => setMode({ kind: 'overview' })} />;

  const quizzes = practice.data?.quizzes ?? [];
  const cards = practice.data?.flashcards ?? [];
  const [current, ...earlier] = quizzes;
  const glossaryCards = cards.filter((c) => c.source === 'glossary').length;

  return (
    <div className="practice">
      <section aria-labelledby="quiz-title" className="practice-section">
        <h3 id="quiz-title" className="tab-section-title">
          {t('quiz.title')}
        </h3>
        {practice.isError ? (
          <Notice tone="error">{t('errors.internal')}</Notice>
        ) : practice.isPending ? (
          <div className="skeleton" aria-busy="true">
            <span className="skeleton-bar" style={{ inlineSize: '100%', blockSize: 96 }} />
          </div>
        ) : !current ? (
          <p className="tab-empty">{t('quiz.none')}</p>
        ) : (
          <>
            <QuizCard quiz={current} onStart={() => setMode({ kind: 'quiz', quizId: current.id })} />
            {earlier.length > 0 && (
              <details className="earlier-quizzes">
                <summary>{t('quiz.earlier', { count: earlier.length })}</summary>
                <ul className="earlier-list">
                  {earlier.map((q) => (
                    <li key={q.id} className="earlier-row">
                      <span>
                        {t('quiz.madeOn', { date: formatDateTime(q.createdAt) })} · {t('quiz.questions', { count: q.mcq + q.shortAnswer })}
                        {q.attempts[0] && <> · {t('quiz.lastScore', { score: percent(q.attempts[0].score) })}</>}
                      </span>
                      <Button variant="ghost" onClick={() => setMode({ kind: 'quiz', quizId: q.id })}>
                        {t('quiz.take')}
                      </Button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </section>

      <section aria-labelledby="cards-title" className="practice-section">
        <h3 id="cards-title" className="tab-section-title">
          {t('cards.title')} <span className="count num">{cards.length}</span>
        </h3>
        {practice.isPending ? null : cards.length === 0 ? (
          <p className="tab-empty">{t('cards.none')}</p>
        ) : (
          <div className="cards-start">
            <p className="cards-start-text">
              {t('cards.summary', { count: cards.length })}
              {glossaryCards > 0 && <> · {t('cards.fromGlossary', { count: glossaryCards })}</>}
            </p>
            <Button variant="primary" icon={<Icon name="replay" />} onClick={() => setMode({ kind: 'cards' })}>
              {t('cards.review')}
            </Button>
          </div>
        )}
      </section>

      <WritingPractice topicId={topic.id} />
    </div>
  );
}

/** The newest quiz, its last score and its history of attempts (FR-73). */
function QuizCard({ quiz, onStart }: { quiz: QuizSummary; onStart(): void }) {
  const { t } = useTranslation();
  const last = quiz.attempts[0];
  const best = quiz.attempts.reduce<number | null>((b, a) => (b === null || a.score > b ? a.score : b), null);
  return (
    <div className="quiz-card">
      <div className="quiz-card-head">
        <div className="quiz-card-text">
          <p className="quiz-card-count">{t('quiz.questions', { count: quiz.mcq + quiz.shortAnswer })}</p>
          <p className="field-hint">
            {t('quiz.kinds', { mcq: quiz.mcq, short: quiz.shortAnswer })} · {t(`settings.depthOption.${quiz.depth}`)}
          </p>
        </div>
        {last && (
          <dl className="quiz-scores">
            <div>
              <dt>{t('quiz.last')}</dt>
              <dd className="num">{percent(last.score)}</dd>
            </div>
            <div>
              <dt>{t('quiz.best')}</dt>
              <dd className="num">{percent(best ?? 0)}</dd>
            </div>
          </dl>
        )}
      </div>
      <Button variant="primary" icon={<Icon name="play" />} onClick={onStart} className="quiz-start">
        {last ? t('quiz.again') : t('quiz.start')}
      </Button>
      {quiz.attempts.length > 0 && (
        <div className="quiz-history">
          <p className="side-label">{t('quiz.history')}</p>
          <table className="history-table">
            <thead>
              <tr>
                <th scope="col">{t('quiz.when')}</th>
                <th scope="col">{t('quiz.correct')}</th>
                <th scope="col">{t('quiz.score')}</th>
              </tr>
            </thead>
            <tbody>
              {quiz.attempts.map((a) => (
                <tr key={a.id}>
                  <td>{formatDateTime(a.submittedAt)}</td>
                  <td className="num">
                    <bdi>{t('quiz.ofTotal', { n: a.correct, total: a.total })}</bdi>
                  </td>
                  <td className="num">
                    <span className="score-bar" aria-hidden="true">
                      <span style={{ inlineSize: `${a.score * 100}%` }} />
                    </span>
                    {percent(a.score)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
