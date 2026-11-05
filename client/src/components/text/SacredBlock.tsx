import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import '@fontsource/amiri-quran/arabic-400.css';
import { surahName, type QuoteBlock, type VerseBlock } from '@muaeen/shared';
import { useGlossary } from './GlossaryContext';
import { placeLabel } from './location';

/** "Al-Baqara 2:255", "سورة الفاتحة، الآيات 6–7" (FR-46). */
export function verseReference(v: { surah: number; ayahFrom: number; ayahTo: number }, lang: 'ar' | 'en', t: TFunction): string {
  const ayahs = v.ayahFrom === v.ayahTo ? String(v.ayahFrom) : `${v.ayahFrom}–${v.ayahTo}`;
  return t(v.ayahFrom === v.ayahTo ? 'sacred.verseRef' : 'sacred.versesRef', { surah: surahName(v.surah, lang), number: v.surah, ayahs });
}

/**
 * Sacred-text block (FR-45, FR-46, FR-50): a verse exactly as stored in the
 * verified Quran table, in a Quran face, read-only, with its surah and ayah
 * numbers. Never altered, simplified or paraphrased.
 */
export function VerseView({ block }: { block: VerseBlock }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage === 'ar' ? 'ar' : 'en';
  return (
    <figure className="sacred sacred-verse" dir="rtl" data-surah={block.surah} data-ayah-from={block.ayahFrom} data-ayah-to={block.ayahTo}>
      <blockquote lang="ar" className="sacred-verse-text">
        {block.text}
      </blockquote>
      <figcaption className="sacred-caption" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
        <span className="sacred-kind">{t('sacred.quran')}</span>
        <bdi>{verseReference(block, lang, t)}</bdi>
      </figcaption>
    </figure>
  );
}

/**
 * A quotation copied exactly from the student's material (FR-47, G17), with
 * where it is in the material.
 */
export function QuoteView({ block }: { block: QuoteBlock }) {
  const { t, i18n } = useTranslation();
  const g = useGlossary();
  const file = g?.fileNames?.get(block.location.documentId ?? block.location.recordingId ?? '');
  const place = placeLabel({ kind: block.location.kind as 'page', value: block.location.value, to: block.location.to }, t);
  return (
    <figure className="sacred sacred-quote" dir="rtl">
      <blockquote lang="ar" className="sacred-quote-text">
        {block.text}
      </blockquote>
      <figcaption className="sacred-caption" dir={i18n.resolvedLanguage === 'ar' ? 'rtl' : 'ltr'}>
        <span className="sacred-kind">{t('sacred.fromMaterial')}</span>
        <bdi>{file ? `${file} · ${place}` : place}</bdi>
      </figcaption>
    </figure>
  );
}
