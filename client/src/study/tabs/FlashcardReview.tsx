import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { richTextToPlain, type Flashcard } from '@muaeen/shared';
import { RichTextView } from '../../components/text/RichTextView';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { Explanation } from './QuizRunner';

type Filter = 'all' | 'quiz' | 'glossary';

/**
 * Flashcard review (FR-36, FR-72): the topic's flashcards and its glossary
 * flashcards. Tap the card (or press Space) to turn it over; "Still learning"
 * puts it back at the end of the round, "I knew it" takes it out.
 */
export function FlashcardReview({ cards, onClose }: { cards: Flashcard[]; onClose(): void }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<Filter>('all');
  const deck = useMemo(() => cards.filter((c) => filter === 'all' || c.source === filter), [cards, filter]);
  const [queue, setQueue] = useState<string[]>(() => deck.map((c) => c.id));
  const [known, setKnown] = useState<string[]>([]);
  const [flipped, setFlipped] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const byId = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  const card = queue[0] ? byId.get(queue[0]) : undefined;

  const start = (ids: string[]) => {
    setQueue(ids);
    setKnown([]);
    setFlipped(false);
  };
  const answer = (knew: boolean) => {
    if (!card) return;
    setFlipped(false);
    setQueue((q) => (knew ? q.slice(1) : [...q.slice(1), q[0]!]));
    if (knew) setKnown((k) => [...k, card.id]);
    // The next card takes the focus, so Space turns it straight away.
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

  const counts = { all: cards.length, quiz: cards.filter((c) => c.source === 'quiz').length, glossary: cards.filter((c) => c.source === 'glossary').length };

  return (
    <div className="cards">
      <div className="quiz-top">
        <button type="button" className="back-link quiz-back" onClick={onClose}>
          <Icon name="back" size={14} />
          <span>{t('cards.close')}</span>
        </button>
        <p className="quiz-progress-label num" aria-live="polite">
          {t('cards.progress', { known: known.length, total: deck.length })}
        </p>
      </div>

      {counts.quiz > 0 && counts.glossary > 0 && (
        <div className="cards-filter" role="group" aria-label={t('cards.which')}>
          {(['all', 'quiz', 'glossary'] as const).map((f) => (
            <button
              key={f}
              type="button"
              className="chip"
              aria-pressed={filter === f}
              onClick={() => {
                setFilter(f);
                start(cards.filter((c) => f === 'all' || c.source === f).map((c) => c.id));
              }}
            >
              {t(`cards.filter.${f}`)} <span className="num">{counts[f]}</span>
            </button>
          ))}
        </div>
      )}

      <div className="quiz-progress" aria-hidden="true">
        <span style={{ inlineSize: `${deck.length ? (known.length / deck.length) * 100 : 0}%` }} />
      </div>

      {card ? (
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
            <Button variant="secondary" disabled={!flipped} onClick={() => answer(false)}>
              {t('cards.again')}
            </Button>
            <Button variant="primary" disabled={!flipped} icon={<Icon name="check" />} onClick={() => answer(true)}>
              {t('cards.knew')}
            </Button>
          </div>
          {!flipped && <p className="field-hint cards-tip">{t('cards.turnFirst')}</p>}
        </>
      ) : (
        <div className="cards-done">
          <p className="quiz-result-score num">{t('cards.done', { count: deck.length })}</p>
          <div className="quiz-nav">
            <Button variant="primary" icon={<Icon name="replay" />} onClick={() => start(deck.map((c) => c.id))}>
              {t('cards.restart')}
            </Button>
            <Button variant="ghost" onClick={onClose}>
              {t('quiz.backToPractice')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
