import { normaliseArabic } from '@muaeen/shared';

/**
 * A deterministic stand-in for an embedding model in tests: a bag of content
 * words hashed into 1536 dimensions, so texts that share words are similar.
 * Arabic is normalised, a joined و is dropped and common function words are
 * ignored. Not a model; real similarity is measured with the configured one.
 */
const STOP = new Set(
  ['ما', 'من', 'في', 'علي', 'عن', 'هو', 'هي', 'لي', 'ان', 'او', 'ثم', 'هل', 'كيف', 'لماذا', 'ماذا', 'متي', 'اين', 'هذا', 'هذه', 'ذلك', 'التي', 'الذي', 'مع', 'كل', 'بين', 'حسب', 'عند', 'قال', 'اشرح', 'يقول', 'المادة', 'الكتاب', 'the', 'a', 'an', 'of', 'in', 'is', 'what', 'how', 'and', 'to', 'does', 'explain', 'about', 'my'].map((w) => normaliseArabic(w) || w),
);

function hash(s: string): number {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619);
  return (h >>> 0) % 1536;
}

export function wordVector(text: string): number[] {
  const v = new Array<number>(1536).fill(0);
  const words = [...normaliseArabic(text).split(' '), ...(text.toLowerCase().match(/[a-z]{3,}/gu) ?? [])]
    .map((w) => (w.length > 3 && w.startsWith('و') ? w.slice(1) : w))
    .filter((w) => w.length > 1 && !STOP.has(w));
  for (const w of words) v[hash(w)]! += 1;
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}
