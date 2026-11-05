import { useTranslation } from 'react-i18next';
import type { TopicDetail } from '@muaeen/shared';
import { WritingPractice } from './WritingPractice';

/**
 * Practice tab (Arch §4.2): writing practice (FR-38..FR-44), and what is ready
 * for quizzes and flashcards (FR-36, FR-72), which open with the assessment phase.
 */
export function PracticeTab({ topic }: { topic: TopicDetail }) {
  const { t } = useTranslation();
  const p = topic.practice;
  const rows = [
    { key: 'questions', n: p.questions },
    { key: 'flashcards', n: p.flashcards },
  ];
  return (
    <div className="practice">
      <WritingPractice topicId={topic.id} />
      <h3 className="tab-section-title">{t('practice.quizTitle')}</h3>
      <dl className="practice-counts">
        {rows.map((r) => (
          <div key={r.key} className="practice-count">
            <dt>{t(`practice.${r.key}`)}</dt>
            <dd className="num">{r.n}</dd>
          </div>
        ))}
      </dl>
      <p className="field-hint">{t('practice.soonQuiz')}</p>
    </div>
  );
}
