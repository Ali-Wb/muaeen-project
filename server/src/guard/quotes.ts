/**
 * Quotations in agent text (Guard check 3, G17; FR-47, NFR-10): Arabic text in
 * quotation marks, or after a narration formula, that the agent wrote itself.
 * Such a quotation is kept only if it exists in the student's material, and
 * then its text is taken from the material, not from the agent.
 */

const MARKS = '[\\u0610-\\u061A\\u064B-\\u065F\\u0670\\u06D6-\\u06ED\\u0640]';
const MARKS_RE = new RegExp(MARKS, 'gu');
const ARABIC_LETTER = /[ء-يٱ-ۓ]/u;

/** Narration formulas that introduce a hadith or a report. */
const NARRATION = [
  'قال رسول الله',
  'قال النبي',
  'عن النبي',
  'عن رسول الله',
  'أن رسول الله',
  'أن النبي',
  'قال صلى الله عليه وسلم',
  'رُوي',
  'روي',
  'في الحديث',
  'حديث',
];

export interface Quotation {
  /** Offsets in the block text of the quoted words (without the quotation marks). */
  start: number;
  end: number;
  text: string;
}

/** Number of Arabic words; very short spans ("قال", a single term in quotes) are not quotations. */
function arabicWords(s: string): number {
  return s.split(/\s+/u).filter((w) => ARABIC_LETTER.test(w)).length;
}

/** Finds Arabic quotations in a text: «…», "…", “…”, and the words after a narration formula up to the sentence end. */
export function findQuotations(text: string, minWords = 3): Quotation[] {
  const found: Quotation[] = [];
  for (const m of text.matchAll(/«([^»]+)»|"([^"]+)"|“([^”]+)”|﴿([^﴾]+)﴾/gu)) {
    const inner = m[1] ?? m[2] ?? m[3] ?? m[4]!;
    const start = m.index + 1;
    if (arabicWords(inner) >= minWords) found.push({ start, end: start + inner.length, text: inner });
  }
  for (const formula of NARRATION) {
    for (const hit of text.matchAll(new RegExp(flexible(formula), 'gu'))) {
      const from = hit.index + hit[0].length;
      // Skip honorifics and a colon after the formula, then take the words up to the sentence end.
      const rest = text.slice(from);
      const lead = /^(?:\s*(?:ﷺ|صلى الله عليه وسلم|صَلَّى اللَّهُ عَلَيْهِ وَسَلَّمَ|عليه السلام|أنه قال|قال))*\s*[:：]?\s*/u.exec(rest)![0];
      const bodyStart = from + lead.length;
      const body = /^[^.!؟?\n«"“]+/u.exec(text.slice(bodyStart))?.[0] ?? '';
      if (arabicWords(body) >= minWords && !found.some((q) => bodyStart < q.end && q.start < bodyStart + body.length)) {
        found.push({ start: bodyStart, end: bodyStart + body.trimEnd().length, text: body.trimEnd() });
      }
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/**
 * Finds a quotation in a chunk, ignoring differences in tashkeel, tatweel and
 * spacing. Returns the exact span of the chunk (with the chunk's own marks), or
 * null when the words do not appear there in this order.
 */
export function locateInChunk(quote: string, content: string): { start: number; end: number } | null {
  const source = flexible(quote);
  if (!source) return null;
  const m = new RegExp(source, 'u').exec(content);
  return m ? { start: m.index, end: m.index + m[0].length } : null;
}

/**
 * A pattern for a phrase that tolerates tashkeel and tatweel after any letter and
 * any spacing or punctuation between words, so vocalised and plain writing match.
 */
function flexible(phrase: string): string {
  const words = phrase.replace(MARKS_RE, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/u).filter(Boolean);
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return words.map((w) => [...w].map((c) => `${escape(c)}${MARKS}*`).join('')).join('[\\s\\p{P}]+');
}
