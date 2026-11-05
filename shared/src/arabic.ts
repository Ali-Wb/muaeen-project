/**
 * Arabic normalisation for MATCHING ONLY (Integrity Guard check 3, Arch §5.4;
 * NFR-9, NFR-10). The output is a search key and is never displayed: verse text
 * shown to students always comes unchanged from quran_verses.text_uthmani.
 *
 * The key must make the Uthmani script of the verified text and the ordinary
 * (imla'i) spelling a model or a book uses come out the same, so it:
 *  - folds presentation forms to base letters (NFKC);
 *  - removes tashkeel, Quranic annotation marks, small letters and tatweel;
 *  - drops every alef form (ا أ إ آ ٱ and the superscript alef), because the
 *    two scripts differ mostly in where an alef is written (ذَٰلِكَ / ذلك,
 *    ٱلرَّحْمَٰنِ / الرحمن, ٱلْعَٰلَمِينَ / العالمين); a waw carrying a
 *    superscript alef directly after it stands for an alef (ٱلصَّلَوٰةَ / الصلاة) and is dropped too;
 *  - unifies ya forms (ى ی ئ → ي), ta marbuta (ة → ه), waw with hamza (ؤ → و)
 *    and keh (ک → ك);
 *  - folds a word-final waw + ha to ha, so Uthmani text with its marks stripped
 *    (الصلوة, الزكوة) keys like the ordinary spelling (الصلاة, الزكاة);
 *  - turns everything that is not an Arabic letter into a single space.
 */

// Tashkeel, Quranic annotation marks, small high/low letters, superscript alef, tatweel.
const MARKS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
// A waw followed directly by a superscript alef is only the alef's seat (ٱلصَّلَوٰةَ, حَيَوٰة).
// A waw with its own vowel before the superscript alef is a real consonant (إِخْوَٰن, ٱلسَّمَٰوَٰت) and stays.
const WAW_AS_ALEF = /\u0648(?=\u0670)/g;
const ALEFS = /[\u0627\u0623\u0625\u0622\u0671\u0672\u0673\u0675]/g;
const NOT_ARABIC_LETTER = /[^\u0621-\u063A\u0641-\u064A\u066E-\u06D3\u06FA-\u06FF]+/g;

export function normaliseArabic(text: string): string {
  return text
    .normalize('NFKC')
    .replace(WAW_AS_ALEF, '')
    .replace(MARKS, '')
    .replace(ALEFS, '')
    .replace(/[\u0649\u06CC\u0626]/g, 'ي') // ى ی ئ → ي
    .replace(/ة/g, 'ه') // ة → ه
    .replace(/ؤ/g, 'و') // ؤ → و
    .replace(/ک/g, 'ك') // ک → ك
    .replace(NOT_ARABIC_LETTER, ' ')
    // Uthmani text stripped of its marks keeps the waw that stands for an alef (الصلوة for الصلاة).
    .replace(/\u0648\u0647(?= |$)/g, '\u0647')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface NormalisedWord {
  /** The normalised word (the matching key). */
  word: string;
  /** Start offset of the original word in the input text (UTF-16 code units). */
  start: number;
  /** End offset (exclusive) of the original word in the input text. */
  end: number;
}

// A run of Arabic letters with their marks, in the original text (presentation forms included,
// the ornate parentheses U+FD3E/U+FD3F excluded).
const ARABIC_RUN = /[\u0610-\u061A\u0621-\u065F\u066E-\u06D3\u06D5-\u06ED\u06FA-\u06FF\uFB50-\uFD3D\uFD40-\uFDFF\uFE70-\uFEFF]+/g;

/**
 * Splits a text into normalised words, keeping where each word sits in the
 * original text, so a match can be located and replaced there.
 */
export function normalisedWords(text: string): NormalisedWord[] {
  const out: NormalisedWord[] = [];
  for (const m of text.matchAll(ARABIC_RUN)) {
    const start = m.index;
    const parts = normaliseArabic(m[0]).split(' ').filter(Boolean);
    // Folding can split a run (e.g. a presentation-form ligature with a space); keep the run's span for each part.
    for (const word of parts) out.push({ word, start, end: start + m[0].length });
  }
  return out;
}
