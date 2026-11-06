/**
 * FR-50: a hadith quoted in the student's own material is shown in the
 * sacred-text style, exactly as the material has it. A quotation counts as a
 * hadith when it follows an attribution to the Prophet ﷺ within a short
 * distance: "قال رسول الله ﷺ: «…»", "عن النبي ﷺ قال: «…»", "قال ﷺ: «…»",
 * "وفي الحديث: «…»" — or when it is followed by its source ("«…» رواه البخاري").
 * Only the position is returned; the text is never changed.
 */
export interface HadithSpan {
  start: number;
  end: number;
}

const MARKS = '[\\u064B-\\u065F\\u0670\\u0640]*';
/** A word that matches with or without tashkeel. */
const loose = (word: string) => [...word].map((ch) => (ch === ' ' ? '\\s+' : `${ch}${MARKS}`)).join('');
const ATTRIBUTION = new RegExp(
  [`${loose('رسول الله')}`, `${loose('النبي')}`, '\\uFDFA', `${loose('صلى الله عليه وسلم')}`, `${loose('الحديث')}`].join('|'),
  'gu',
);
const OPEN: Record<string, string> = { '«': '»', '"': '"', '“': '”' };

export function locateHadith(text: string): HadithSpan[] {
  const spans: HadithSpan[] = [];
  for (const m of text.matchAll(ATTRIBUTION)) {
    const from = m.index! + m[0].length;
    // The quotation must open soon after the attribution (", قال:" and the like), on the same sentence.
    const window = text.slice(from, from + 60);
    const open = /[«"“]/u.exec(window);
    if (!open || /[.؟!\n]/u.test(window.slice(0, open.index))) continue;
    const start = from + open.index;
    const close = text.indexOf(OPEN[open[0]]!, start + 1);
    if (close < 0 || close - start > 1200) continue;
    if (spans.some((s) => start < s.end)) continue;
    spans.push({ start, end: close + 1 });
  }
  // A quotation followed by its collection ("رواه البخاري", "أخرجه مسلم") is a hadith too.
  for (const m of text.matchAll(/«([^«»]{2,1200})»/gu)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (!new RegExp(`^\\s*[،,]?\\s*(?:${loose('رواه')}|${loose('أخرجه')})`, 'u').test(text.slice(end, end + 20))) continue;
    if (spans.some((s) => start < s.end && s.start < end)) continue;
    spans.push({ start, end });
  }
  return spans.sort((a, b) => a.start - b.start);
}
