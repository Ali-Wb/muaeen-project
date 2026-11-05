/**
 * Word error rate for NFR-12 (transcription accuracy): the minimum number of
 * word substitutions, deletions and insertions that turn the transcript into
 * the reference, divided by the number of reference words. Both texts are
 * normalised first, so tashkeel, tatweel, punctuation and the usual spelling
 * variants (أ إ آ ا, ى ي, ة ه) are not counted as errors.
 */
const MARKS = /[ؐ-ًؚ-ٰٟۖ-ۭـ]/gu; // tashkeel, Quranic marks, tatweel

export function normaliseForWer(text: string): string[] {
  return text
    .normalize('NFKC')
    .replace(MARKS, '')
    .replace(/[أإآٱ]/gu, 'ا')
    .replace(/ى/gu, 'ي')
    .replace(/ة/gu, 'ه')
    .replace(/[٠-٩]/gu, (d) => String(d.charCodeAt(0) - 0x0660))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

export interface WerResult {
  wer: number;
  referenceWords: number;
  substitutions: number;
  deletions: number;
  insertions: number;
}

export function wordErrorRate(reference: string, hypothesis: string): WerResult {
  const ref = normaliseForWer(reference);
  const hyp = normaliseForWer(hypothesis);
  // Edit distance over words, keeping how each cell was reached to count the error kinds.
  type Cell = { cost: number; s: number; d: number; i: number };
  let prev: Cell[] = Array.from({ length: hyp.length + 1 }, (_, j) => ({ cost: j, s: 0, d: 0, i: j }));
  for (let r = 1; r <= ref.length; r++) {
    const row: Cell[] = [{ cost: r, s: 0, d: r, i: 0 }];
    for (let h = 1; h <= hyp.length; h++) {
      const same = ref[r - 1] === hyp[h - 1];
      const diag = prev[h - 1]!;
      const up = prev[h]!;
      const left = row[h - 1]!;
      const options: Cell[] = [
        { cost: diag.cost + (same ? 0 : 1), s: diag.s + (same ? 0 : 1), d: diag.d, i: diag.i },
        { cost: up.cost + 1, s: up.s, d: up.d + 1, i: up.i },
        { cost: left.cost + 1, s: left.s, d: left.d, i: left.i + 1 },
      ];
      row.push(options.reduce((a, b) => (b.cost < a.cost ? b : a)));
    }
    prev = row;
  }
  const end = prev[hyp.length]!;
  return { wer: ref.length ? end.cost / ref.length : hyp.length ? 1 : 0, referenceWords: ref.length, substitutions: end.s, deletions: end.d, insertions: end.i };
}
