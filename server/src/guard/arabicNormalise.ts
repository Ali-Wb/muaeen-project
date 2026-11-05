/**
 * Arabic normalisation for matching (Integrity Guard check 3, glossary terms).
 * The code lives in shared/ so the client underlines glossary terms with
 * exactly the same rules (FR-33); see shared/src/arabic.ts.
 */
export { normaliseArabic, normalisedWords, type NormalisedWord } from '@muaeen/shared';
