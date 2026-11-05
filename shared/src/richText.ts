/**
 * RichText (CLAUDE.md G4; UML Figure 5: SacredTextRef / VerseReference / SourceQuote).
 * All AI-generated text is stored as an array of blocks.
 *
 * Agents may output only `text`, `verse_ref` and `source_quote`. The Content
 * Integrity Guard replaces every reference with the authentic text and is the
 * ONLY producer of `verse` and `quote` blocks (FR-45..FR-47, NFR-10).
 */

export type BlockLang = 'ar' | 'en';

export interface TextBlock {
  type: 'text';
  lang: BlockLang;
  text: string;
}

/** A Quran verse (or consecutive verses) by reference — what agents output. */
export interface VerseRefBlock {
  type: 'verse_ref';
  surah: number;
  ayahFrom: number;
  ayahTo: number;
}

/** A pointer to an exact span of a stored chunk of the student's material — what agents output. */
export interface SourceQuoteBlock {
  type: 'source_quote';
  chunkId: string;
  start: number;
  end: number;
}

/** Verified verse text from quran_verses — created only by the Guard. */
export interface VerseBlock {
  type: 'verse';
  surah: number;
  ayahFrom: number;
  ayahTo: number;
  /** The verses' text exactly as stored, consecutive verses separated by one space. */
  text: string;
}

/** Text copied character for character from the student's material — created only by the Guard. */
export interface QuoteBlock {
  type: 'quote';
  chunkId: string;
  text: string;
  /** Where it is in the material: the document or recording and its page / slide / paragraph / time. */
  location: { documentId: string | null; recordingId: string | null; kind: string; value: number; to?: number };
}

export type AgentBlock = TextBlock | VerseRefBlock | SourceQuoteBlock;
export type RichBlock = TextBlock | VerseBlock | QuoteBlock;
/** What is stored and shown. */
export type RichText = RichBlock[];

export const AGENT_BLOCK_TYPES = ['text', 'verse_ref', 'source_quote'] as const;
export const GUARD_BLOCK_TYPES = ['verse', 'quote'] as const;
