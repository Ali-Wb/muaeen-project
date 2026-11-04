/**
 * Repairs Arabic text extracted from documents (FR-16) WITHOUT removing
 * tashkeel: presentation forms → standard letters, visual (reversed) order →
 * logical order, marks split from their letter → re-attached. Also measures
 * whether the text is too damaged to use (FR-17).
 */

const MARK = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/u;
const MARKS_G = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/gu;
const ARABIC_LETTER = /[\u0621-\u063A\u0641-\u064A\u0671-\u06D3]/u;

/** Unicode presentation forms (U+FB50–FDFF, U+FE70–FEFF) → their standard letters; tashkeel kept. */
export function fixPresentationForms(text: string): string {
  return text.replace(/[\uFB50-\uFDFF\uFE70-\uFEFE]/gu, (ch) => ch.normalize('NFKC')).replace(/\uFEFF/gu, '');
}

/** Re-attaches marks that extraction separated from their letter with spaces ("الفِقْه ُ" → "الفِقْهُ"). */
export function rejoinMarks(text: string): string {
  return text.replace(/(?<=[\u0621-\u064A\u0671-\u06D3]|[\u064B-\u065F\u0670])[ \t]+(?=[\u064B-\u065F\u0670\u06D6-\u06ED])/gu, '');
}

/**
 * True when a line looks like Arabic in visual (reversed) order: many words
 * begin with a letter that can only end a word (ة, ى) or end with "لا" (a
 * reversed "ال"), and few look like normal words.
 */
export function looksReversed(line: string): boolean {
  const words = line
    .replace(MARKS_G, '')
    .split(/\s+/)
    .filter((w) => ARABIC_LETTER.test(w) && w.length >= 2);
  if (words.length < 3) return false;
  let reversed = 0;
  let normal = 0;
  for (const w of words) {
    if (/^[\u0629\u0649]/u.test(w)) reversed++;
    if (/[\u0629\u0649]$/u.test(w)) normal++;
    if (w.length > 3 && w.endsWith('لا')) reversed++;
    if (w.length > 3 && w.startsWith('ال')) normal++;
  }
  return reversed >= 2 && reversed > normal * 2;
}

/** Reverses a visual-order line to logical order, keeping each mark after its letter. */
export function reverseLine(line: string): string {
  const reversed = [...line].reverse();
  const out: string[] = [];
  let pendingMarks: string[] = [];
  for (const ch of reversed) {
    if (MARK.test(ch)) {
      pendingMarks.push(ch); // in visual order the mark came after its letter, so now it comes before
      continue;
    }
    out.push(ch, ...pendingMarks.reverse());
    pendingMarks = [];
  }
  out.push(...pendingMarks);
  return out.join('');
}

/** Normalises one extracted line: presentation forms, order, marks, spaces. Tashkeel is kept. */
export function repairLine(line: string): string {
  // pdf.js gives NUL (and other control characters) for glyphs it cannot map; they are not text.
  let s = fixPresentationForms(line.replace(/[\p{Cc}]/gu, (c) => (c === '\t' ? ' ' : '')));
  if (looksReversed(s)) s = reverseLine(s);
  s = rejoinMarks(s);
  return s.normalize('NFC').replace(/[ \t\u00A0]+/gu, ' ').trim();
}

export interface TextQuality {
  letters: number;
  marks: number;
  /** Marks standing alone: after two or more spaces, or after another mark across a space. */
  strayMarks: number;
  /** Replacement characters and private-use characters (unmapped glyphs). */
  unmapped: number;
}

export function measureText(text: string): TextQuality {
  const q: TextQuality = { letters: 0, marks: 0, strayMarks: 0, unmapped: 0 };
  const chars = [...text];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    if (/\p{L}/u.test(ch) && !MARK.test(ch)) q.letters++;
    if (ch === '�' || /[\uE000-\uF8FF]/u.test(ch)) q.unmapped++;
    if (!MARK.test(ch)) continue;
    q.marks++;
    let j = i - 1;
    let spaces = 0;
    while (j >= 0 && /[\s\p{Cc}]/u.test(chars[j]!)) {
      spaces++;
      j--;
    }
    if (spaces >= 2 || (spaces >= 1 && j >= 0 && MARK.test(chars[j]!))) q.strayMarks++;
  }
  return q;
}

/** Thresholds for unusable text (G19, DECISIONS.md D18). */
export const QUALITY_LIMITS = {
  /** Fewer letters than this per page means there is no text layer (G12). */
  minLettersPerPage: 20,
  /** More stray marks than this share of all marks means the text layer is scrambled. */
  maxStrayMarkShare: 0.15,
  /** More unmapped characters than this share of letters means the font has no usable mapping. */
  maxUnmappedShare: 0.15,
} as const;

/** The FR-17 verdict for raw (unrepaired) extracted text, or null when it is usable. */
export function unusableReason(raw: string, pages: number): 'empty_document' | 'scanned_pdf' | 'garbled_text' | null {
  const q = measureText(raw);
  if (q.letters === 0 && q.unmapped === 0) return pages > 0 ? 'scanned_pdf' : 'empty_document';
  if (q.unmapped > q.letters * QUALITY_LIMITS.maxUnmappedShare) return 'garbled_text';
  if (q.letters < QUALITY_LIMITS.minLettersPerPage * Math.max(1, pages)) return 'scanned_pdf';
  if (q.marks >= 20 && q.strayMarks > q.marks * QUALITY_LIMITS.maxStrayMarkShare) return 'garbled_text';
  return null;
}
