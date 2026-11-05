import type { VerseSpan } from '@muaeen/shared';
import type { QuranRepository } from './quranRepository';

/**
 * Where a text quotes verses (FR-50): the Guard's verse detector run over the
 * material's own words, so they can be shown in the sacred-text style. The
 * text is not changed. Consecutive ayahs of one surah become one span.
 */
export async function locateVerses(quran: QuranRepository, text: string): Promise<VerseSpan[]> {
  const matches = (await quran.findSimilar(text)).sort((a, b) => a.passageStart - b.passageStart);
  const spans: VerseSpan[] = [];
  for (const m of matches) {
    const last = spans.at(-1);
    if (last && last.surah === m.surah && m.ayah === last.ayahTo + 1 && m.passageStart <= last.end + 3) {
      last.ayahTo = m.ayah;
      last.end = Math.max(last.end, m.passageEnd);
    } else if (!last || m.passageStart >= last.end) {
      spans.push({ start: m.passageStart, end: m.passageEnd, surah: m.surah, ayahFrom: m.ayah, ayahTo: m.ayah });
    }
  }
  return spans;
}
