import { normalisedWords } from './arabic';

/**
 * Finds glossary terms in Arabic text (FR-28, FR-33). Matching uses the
 * normalised form, so a term written with tashkeel is found where the material
 * writes it without (or with other marks), and a term is also found with a
 * joined prefix: و ف ب ك ل (والقياس, بالطهارة, للصلاة). Longer terms win.
 */
export interface TermPattern {
  id: string;
  words: string[];
}

export interface TermSpan {
  start: number;
  end: number;
  id: string;
}

const PROCLITIC = /^[وفبكل]{1,2}$/u;

export function termPatterns(terms: ReadonlyArray<{ id: string; term: string }>): TermPattern[] {
  return terms
    .map((t) => ({ id: t.id, words: normalisedWords(t.term).map((w) => w.word) }))
    .filter((p) => p.words.length > 0 && p.words.join('').length >= 2)
    .sort((a, b) => b.words.length - a.words.length || b.words.join('').length - a.words.join('').length);
}

function firstWordMatches(word: string, want: string): boolean {
  if (word === want) return true;
  return word.length > want.length && word.endsWith(want) && PROCLITIC.test(word.slice(0, word.length - want.length));
}

export function findTermSpans(text: string, patterns: readonly TermPattern[]): TermSpan[] {
  // One entry per run of Arabic letters (a run that folds into several words keeps them together).
  const words = normalisedWords(text).filter((w, i, all) => i === 0 || w.start !== all[i - 1]!.start);
  const spans: TermSpan[] = [];
  for (let i = 0; i < words.length; ) {
    let matched = 0;
    for (const p of patterns) {
      if (i + p.words.length > words.length) continue;
      if (!firstWordMatches(words[i]!.word, p.words[0]!)) continue;
      if (!p.words.every((w, j) => j === 0 || words[i + j]!.word === w)) continue;
      spans.push({ start: words[i]!.start, end: words[i + p.words.length - 1]!.end, id: p.id });
      matched = p.words.length;
      break;
    }
    i += matched || 1;
  }
  return spans;
}
