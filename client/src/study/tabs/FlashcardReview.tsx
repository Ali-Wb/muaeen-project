import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { richTextToPlain, type Flashcard } from '@muaeen/shared';
import { RichTextView } from '../../components/text/RichTextView';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { Explanation } from './QuizRunner';

/**
 * Flashcards (FR-36, FR-72): the topic's flashcards and its glossary
 * flashcards, one at a time. Tap the card (or press Space) to turn it over.
 */
export function FlashcardReview({ cards, onClose }: { cards: Flashcard[]; onClose(): void }) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const card = cards[index];

  const go = (to: number) => {
    setIndex(to);
    setFlipped(false);
    // The new card takes the focus, so Space turns it straight away.
    cardRef.current?.focus({ preventScroll: true });
  };

  // Space or Enter turns the card when nothing else on the page has the focus.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!card || e.target !== document.body) return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        setFlipped((f) => !f);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [card]);

  return (
    <div className="cards">
      <div className="quiz-top">
        <button type="button" className="back-link quiz-back" onClick={onClose}>
          <Icon name="back" size={14} />
          <span>{t('cards.close')}</span>
        </button>
        <p className="quiz-progress-label num" aria-live="polite">
          {t('cards.position', { n: Math.min(index + 1, cards.length), total: cards.length })}
        </p>
      </div>

      <div className="quiz-progress" aria-hidden="true">
        <span style={{ inlineSize: `${cards.length ? ((index + 1) / cards.length) * 100 : 0}%` }} />
      </div>

      {card && (
        <>
          <div
            ref={cardRef}
            role="button"
            tabIndex={0}
            className={`flashcard${flipped ? ' flashcard-flipped' : ''}`}
            onClick={() => setFlipped((f) => !f)}
            onKeyDown={(e) => {
              if (e.key === ' ' || e.key === 'Enter') {
                e.preventDefault();
                setFlipped((f) => !f);
              }
            }}
            aria-label={flipped ? t('cards.showFront') : t('cards.showBack')}
            aria-pressed={flipped}
          >
            <div className="flashcard-inner">
              <div className="flashcard-face flashcard-front" aria-hidden={flipped}>
                <span className="side-label">{t(card.source === 'glossary' ? 'cards.termLabel' : 'cards.frontLabel')}</span>
                <div className="flashcard-front-text">
                  <RichTextView blocks={card.front} plain />
                </div>
                <span className="flashcard-hint">{t('cards.tapToTurn')}</span>
              </div>
              <div className="flashcard-face flashcard-back" aria-hidden={!flipped}>
                <p className="flashcard-back-term" dir="auto">
                  {richTextToPlain(card.front)}
                </p>
                {card.source === 'quiz' && (
                  <div className="flashcard-answer">
                    <RichTextView blocks={card.back} plain />
                  </div>
                )}
                {flipped && <Explanation ar={card.explanationAr} en={card.explanationEn} plain />}
              </div>
            </div>
          </div>
          <div className="cards-actions">
            <Button variant="secondary" disabled={index === 0} onClick={() => go(index - 1)}>
              {t('cards.previous')}
            </Button>
            {index + 1 < cards.length ? (
              <Button variant="primary" onClick={() => go(index + 1)}>
                {t('cards.next')}
              </Button>
            ) : (
              <Button variant="primary" onClick={onClose}>
                {t('quiz.backToPractice')}
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
