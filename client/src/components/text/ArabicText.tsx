import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { findTermSpans, type HadithSpan, type VerseSpan } from '@muaeen/shared';
import { useGlossary } from './GlossaryContext';
import { verseReference } from './SacredBlock';

/**
 * Arabic text renderer (FR-16, FR-28, NFR-20). Shows the text exactly as it is,
 * with its tashkeel, in the Arabic reading face. Glossary terms are underlined
 * and open their explanation (FR-33); verses the material quotes are shown in
 * the sacred-text style with their reference, their words untouched (FR-50).
 * The text can be selected to ask for an explanation (`data-explainable`).
 */
export function ArabicText({
  text,
  verses = [],
  hadith = [],
  as = 'div',
  className,
}: {
  text: string;
  verses?: VerseSpan[];
  /** FR-50: hadith quoted in the material, in the sacred-text style. */
  hadith?: HadithSpan[];
  as?: 'div' | 'p' | 'span';
  className?: string;
}) {
  const g = useGlossary();
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage === 'ar' ? 'ar' : 'en';

  const parts = useMemo(() => {
    const out: ReactNode[] = [];
    const sacred = [...verses, ...hadith];
    const terms = g ? findTermSpans(text, g.patterns).filter((s) => !sacred.some((v) => s.start < v.end && v.start < s.end)) : [];
    // The ornate brackets around a quoted verse belong to it visually (the text itself is not changed).
    const widen = (v: VerseSpan) => {
      let { start, end } = v;
      if (/[\uFD3E\uFD3F]/u.test(text[start - 1] ?? '')) start -= 1;
      if (/[\uFD3E\uFD3F]/u.test(text[end] ?? '')) end += 1;
      return { ...v, start, end };
    };
    const marks = [
      ...verses.map((v) => ({ kind: 'verse' as const, ...widen(v) })),
      ...hadith.filter((h) => !verses.some((v) => h.start < v.end && v.start < h.end)).map((h) => ({ kind: 'hadith' as const, ...h })),
      ...terms.map((s) => ({ kind: 'term' as const, ...s })),
    ].sort((a, b) => a.start - b.start);
    let at = 0;
    for (const [i, m] of marks.entries()) {
      if (m.start < at) continue;
      if (m.start > at) out.push(text.slice(at, m.start));
      const slice = text.slice(m.start, m.end);
      if (m.kind === 'verse') {
        out.push(
          <span key={`v${i}`} className="sacred-inline" data-surah={m.surah} data-ayah-from={m.ayahFrom} data-ayah-to={m.ayahTo}>
            <span className="sacred-inline-text">{slice}</span>
            <span className="sacred-ref" lang={lang} dir="auto">
              {verseReference(m, lang, t)}
            </span>
          </span>,
        );
      } else if (m.kind === 'hadith') {
        out.push(
          <span key={`h${i}`} className="sacred-inline sacred-inline-hadith">
            <span className="sacred-inline-text">{slice}</span>
            <span className="sacred-ref" lang={lang} dir="auto">
              {t('sacred.hadith')}
            </span>
          </span>,
        );
      } else {
        out.push(<TermButton key={`t${i}`} id={m.id} text={slice} />);
      }
      at = m.end;
    }
    if (at < text.length) out.push(text.slice(at));
    return out;
  }, [text, verses, hadith, g, lang, t]);

  const Tag = as;
  return (
    <Tag className={['arabic-text', className].filter(Boolean).join(' ')} lang="ar" dir="rtl" data-explainable="">
      {parts}
    </Tag>
  );
}

function TermButton({ id, text }: { id: string; text: string }) {
  const g = useGlossary()!;
  const { t } = useTranslation();
  const open = g.openId === id;
  return (
    <button
      type="button"
      className="term"
      aria-expanded={open}
      aria-controls={open ? `term-popover-${id}` : undefined}
      aria-label={t('glossary.termLabel', { term: text })}
      onPointerEnter={(e) => e.pointerType === 'mouse' && g.open(id, e.currentTarget, false)}
      onPointerLeave={(e) => e.pointerType === 'mouse' && g.closeSoon()}
      onClick={(e) => g.open(id, e.currentTarget, true)}
    >
      {text}
    </button>
  );
}
