import { normalisedWords } from '../arabicNormalise';

/**
 * In-memory n-gram index over the normalised verse text, for finding verse
 * text inside an arbitrary Arabic passage (Integrity Guard check 3; NFR-9,
 * NFR-10). Built once per process from read-only data, so it is not session
 * state (NFR-34).
 *
 * Search: word bigrams of the passage look up candidate verses and their
 * alignment; each candidate is then confirmed by character-level similarity
 * between the aligned passage words and the verse words (spaces removed, so
 * word-splitting differences between the scripts do not matter).
 */

export interface IndexedVerse {
  surah: number;
  ayah: number;
  /** Normalised text (quran_verses.text_normalised). */
  textNormalised: string;
}

export interface QuranMatch {
  surah: number;
  ayah: number;
  /** Similarity (0..1) between the matched passage words and the verse words, by letters or by whole words. */
  similarity: number;
  /** Share of the verse's words covered by the match (1 = whole verse). */
  coverage: number;
  /** Start / end (exclusive) of the matched words in the passage, as offsets into the original text. */
  passageStart: number;
  passageEnd: number;
}

/** Thresholds, chosen and tested on the verse sample and the non-Quran texts in the tests (G19, DECISIONS.md D16). */
export const MATCH_THRESHOLDS = {
  /** Minimum similarity of the aligned words, by letters or by whole words. */
  minSimilarity: 0.8,
  /** A whole verse is reported when it has at least this many normalised words. */
  minWholeVerseWords: 3,
  /** Part of a verse is reported when it spans at least this many verse words. */
  minPartialWords: 4,
} as const;

/** Bigrams found in more verses than this carry no signal and are skipped. */
const MAX_POSTINGS = 400;

interface Verse {
  surah: number;
  ayah: number;
  words: string[];
}

export class QuranIndex {
  private readonly verses: Verse[];
  private readonly postings = new Map<string, Array<{ verse: number; pos: number }>>();

  private constructor(verses: IndexedVerse[]) {
    this.verses = verses.map((v) => ({ surah: v.surah, ayah: v.ayah, words: v.textNormalised.split(' ').filter(Boolean) }));
    this.verses.forEach((v, verse) => {
      for (let pos = 0; pos + 1 < v.words.length; pos++) {
        const key = `${v.words[pos]} ${v.words[pos + 1]}`;
        let list = this.postings.get(key);
        if (!list) this.postings.set(key, (list = []));
        list.push({ verse, pos });
      }
    });
  }

  static build(verses: IndexedVerse[]): QuranIndex {
    return new QuranIndex(verses);
  }

  get size(): number {
    return this.verses.length;
  }

  /** Verses whose text (or a long enough part of it) closely matches part of `text`, best first, non-overlapping. */
  findSimilar(text: string): QuranMatch[] {
    const words = normalisedWords(text);
    if (words.length < 2) return [];

    // Collect bigram hits per verse: (passage position, verse position).
    const hitsByVerse = new Map<number, Array<{ p: number; v: number }>>();
    for (let i = 0; i + 1 < words.length; i++) {
      const list = this.postings.get(`${words[i]!.word} ${words[i + 1]!.word}`);
      if (!list || list.length > MAX_POSTINGS) continue;
      for (const { verse, pos } of list) {
        let h = hitsByVerse.get(verse);
        if (!h) hitsByVerse.set(verse, (h = []));
        h.push({ p: i, v: pos });
      }
    }

    const candidates: QuranMatch[] = [];
    const passage = words.map((w) => w.word);
    for (const [verseIdx, hits] of hitsByVerse) {
      const verse = this.verses[verseIdx]!;
      for (const c of clusters(hits)) {
        const best = this.confirm(passage, verse.words, c);
        if (!best) continue;
        candidates.push({
          surah: verse.surah,
          ayah: verse.ayah,
          similarity: best.similarity,
          coverage: best.verseWords / verse.words.length,
          passageStart: words[best.from]!.start,
          passageEnd: words[best.to]!.end,
        });
      }
    }

    // Prefer the match that covers the most of the passage most closely (near-identical verses
    // exist, e.g. 2:136 and 3:84), then whole verses; keep non-overlapping matches.
    const score = (m: QuranMatch) => (m.passageEnd - m.passageStart) * m.similarity * m.similarity;
    candidates.sort((a, b) => score(b) - score(a) || b.similarity - a.similarity || b.coverage - a.coverage);
    const accepted: QuranMatch[] = [];
    for (const c of candidates) {
      const overlaps = accepted.some((a) => c.passageStart < a.passageEnd && a.passageStart < c.passageEnd);
      if (!overlaps) accepted.push(c);
    }
    return accepted.sort((a, b) => a.passageStart - b.passageStart);
  }

  /**
   * Takes a cluster of aligned hits (passage words pFrom..pTo against verse words
   * vFrom..vTo) and, when the verse's own first or last words are within two
   * words of it, also tries widening it to those edges (so a changed first or
   * last word still counts). Returns the variant that fits best — more verse
   * words, weighted by the square of the similarity, so widening into
   * unrelated neighbouring words does not win — if it passes the thresholds.
   */
  private confirm(passage: string[], verse: string[], c: Cluster) {
    const variants: Cluster[] = [c];
    const head = c.vFrom <= 2 ? { pFrom: Math.max(0, c.pFrom - c.vFrom), vFrom: 0 } : null;
    const tailGap = verse.length - 1 - c.vTo;
    const tail = tailGap <= 2 ? { pTo: Math.min(passage.length - 1, c.pTo + tailGap), vTo: verse.length - 1 } : null;
    if (head) variants.push({ ...c, ...head });
    if (tail) variants.push({ ...c, ...tail });
    if (head && tail) variants.push({ ...c, ...head, ...tail });

    let best: { from: number; to: number; verseWords: number; similarity: number; fit: number } | null = null;
    for (const { pFrom, pTo, vFrom, vTo } of variants) {
      const verseWords = vTo - vFrom + 1;
      const whole = vFrom === 0 && vTo === verse.length - 1;
      const enough = whole ? verseWords >= MATCH_THRESHOLDS.minWholeVerseWords : verseWords >= MATCH_THRESHOLDS.minPartialWords;
      if (!enough) continue;
      const passageSpan = passage.slice(pFrom, pTo + 1);
      const verseSpan = verse.slice(vFrom, vTo + 1);
      // Close in letters (spelling, a dropped mark) or in words (one word in five replaced).
      const similarity = Math.max(charSimilarity(passageSpan.join(''), verseSpan.join('')), editSimilarity(passageSpan, verseSpan));
      if (similarity < MATCH_THRESHOLDS.minSimilarity) continue;
      const fit = verseWords * similarity * similarity;
      if (!best || fit > best.fit) best = { from: pFrom, to: pTo, verseWords, similarity, fit };
    }
    return best;
  }
}

interface Cluster {
  pFrom: number;
  pTo: number;
  vFrom: number;
  vTo: number;
}

/**
 * Groups one verse's bigram hits into aligned runs. Hits stay in one run while
 * the alignment (verse position − passage position) drifts by at most two words
 * (an inserted, dropped or changed word) and the passage gap is at most five
 * words; a bigger jump starts a new run (e.g. the same verse quoted twice).
 */
function clusters(hits: Array<{ p: number; v: number }>): Cluster[] {
  const sorted = [...hits].sort((a, b) => a.p - b.p || a.v - b.v);
  const open: Array<Cluster & { lastP: number; lastD: number }> = [];
  for (const h of sorted) {
    const d = h.v - h.p;
    // Join the run with the closest alignment that is still near enough; a verse that repeats
    // a phrase produces hits for several alignments at the same passage position.
    let target: (typeof open)[number] | undefined;
    for (const c of open) {
      if (h.p - c.lastP > 5 || Math.abs(d - c.lastD) > 2 || h.v < c.vFrom) continue;
      if (!target || Math.abs(d - c.lastD) < Math.abs(d - target.lastD)) target = c;
    }
    if (target) {
      target.pTo = Math.max(target.pTo, h.p + 1);
      target.vTo = Math.max(target.vTo, h.v + 1);
      target.lastP = h.p;
      target.lastD = d;
    } else {
      open.push({ pFrom: h.p, pTo: h.p + 1, vFrom: h.v, vTo: h.v + 1, lastP: h.p, lastD: d });
    }
  }
  return open.map(({ pFrom, pTo, vFrom, vTo }) => ({ pFrom, pTo, vFrom, vTo }));
}

/** 1 − Levenshtein distance between two strings / length of the longer one. */
export function charSimilarity(a: string, b: string): number {
  return editSimilarity([...a], [...b]);
}

/** 1 − Levenshtein distance between two sequences / length of the longer one. */
function editSimilarity(a: readonly string[], b: readonly string[]): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  let cur = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    [prev, cur] = [cur, prev];
  }
  return 1 - prev[b.length]! / Math.max(a.length, b.length);
}
