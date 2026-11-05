import type { RichText } from '@muaeen/shared';
import { ArabicText } from './ArabicText';
import { QuoteView, VerseView } from './SacredBlock';

/**
 * RichText renderer (G4): every piece of AI-generated content is shown through
 * it. Arabic text goes through the Arabic renderer (glossary terms underlined),
 * English text is set left to right, and verse and quote blocks are shown in
 * the sacred-text style exactly as the Integrity Guard stored them.
 */
export function RichTextView({ blocks, compact = false, plain = false }: { blocks: RichText; compact?: boolean; plain?: boolean }) {
  return (
    <div className={`rich-text${compact ? ' rich-text-compact' : ''}`}>
      {blocks.map((b, i) => {
        if (b.type === 'verse') return <VerseView key={i} block={b} />;
        if (b.type === 'quote') return <QuoteView key={i} block={b} />;
        if (b.lang === 'ar') {
          return plain ? (
            <p key={i} className="arabic-text" lang="ar" dir="rtl">
              {b.text}
            </p>
          ) : (
            <ArabicText key={i} as="p" text={b.text} />
          );
        }
        return (
          <p key={i} className="english-text" lang="en" dir="ltr">
            {b.text}
          </p>
        );
      })}
    </div>
  );
}
