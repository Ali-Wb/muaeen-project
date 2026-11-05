import { useTranslation } from 'react-i18next';
import type { TopicDetail } from '@muaeen/shared';

/**
 * Practice tab (Arch §4.2). The quizzes, flashcards and writing questions are
 * generated with the course (FR-36, FR-38, FR-72); answering them comes with
 * the assessment phase. Until then the tab says what is ready.
 */
export function PracticeTab({ topic }: { topic: TopicDetail }) {
  const { t } = useTranslation();
  const p = topic.practice;
  const rows = [
    { key: 'questions', n: p.questions },
    { key: 'flashcards', n: p.flashcards },
    { key: 'writing', n: p.writingQuestions },
  ];
  return (
    <div className="practice">
      <dl className="practice-counts">
        {rows.map((r) => (
          <div key={r.key} className="practice-count">
            <dt>{t(`practice.${r.key}`)}</dt>
            <dd className="num">{r.n}</dd>
          </div>
        ))}
      </dl>
      <p className="field-hint">{t('practice.soon')}</p>
    </div>
  );
}
