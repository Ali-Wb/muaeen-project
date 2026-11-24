import { z, type ZodType } from 'zod';
import type { AgentBlock, BlockLang, QuoteBlock, RichBlock, RichText, VerseBlock } from '@muaeen/shared';
import type { LLMAdapter } from '../adapters/openrouter';
import { loadPrompt, SYSTEM_PROMPT_VERSION } from '../agents/prompts';
import type { QuranRepository } from './quran/quranRepository';
import { findQuotations, locateInChunk } from './quotes';
import { NOT_COVERED_REPLY, REMOVED_QUOTE_NOTE, RULING_REPLY, rulingSignal } from './rulings';

/**
 * Content Integrity Guard (Arch §5.4; UML Figure 6). Every AI output passes
 * through check() before it is stored or sent (NFR-10); BaseAgent calls it, so
 * no agent can skip it. Four checks, in order:
 *   1. validateSchema            — structure, and no 'verse' / 'quote' blocks from an agent (FR-61)
 *   2. resolveReferences         — verse_ref → verified verse text; source_quote → exact chunk text (FR-45..FR-47)
 *   3. detectVerseText           — verse text an agent wrote itself → replaced by the authentic verse (NFR-9, NFR-10);
 *                                  quotations not found in the material → removed (G17)
 *   4. filterRulingAndGrounding  — personal ruling requests → fixed reply (FR-48, G16); answers that
 *                                  do not cite the retrieved material → "not covered" (FR-49, FR-68)
 */

/** A chunk of the student's material given to the agent (its only allowed source). */
export interface SourceChunk {
  id: string;
  content: string;
  documentId: string | null;
  recordingId: string | null;
  location: { kind: string; value: number; to?: number };
}

export interface GuardContext {
  /** The chunks the agent was given. Quotes and citations may point only at these. */
  chunks: SourceChunk[];
  /** The student's question, for on-demand agents (check 4a). */
  question?: string;
  /** Require the output to be grounded in `chunks` (explanations, tutor answers — check 4b). */
  requireGrounding?: boolean;
}

export interface GuardReport {
  versesResolved: number;
  quotesResolved: number;
  referencesRemoved: number;
  verseTextReplaced: number;
  quotationsRemoved: number;
}

export type CheckedOutput<T> =
  | { status: 'ok'; output: T; report: GuardReport }
  | { status: 'ruling'; reply: RichText; report: GuardReport }
  | { status: 'not_covered'; reply: RichText; report: GuardReport };

/** Raised by check 1; BaseAgent retries the model with this message (FR-61). */
export class SchemaViolation extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SchemaViolation';
  }
}

const isBlockArray = (v: unknown): v is AgentBlock[] =>
  Array.isArray(v) && v.length > 0 && v.every((b) => b && typeof b === 'object' && typeof (b as { type?: unknown }).type === 'string');

const ARABIC = /[ء-ي]/u;

export class ContentIntegrityGuard {
  constructor(
    private readonly quran: QuranRepository,
    private readonly classifier?: { llm: LLMAdapter; model: string },
  ) {}

  async check<T>(output: unknown, schema: ZodType<T>, ctx: GuardContext): Promise<CheckedOutput<T>> {
    const report: GuardReport = { versesResolved: 0, quotesResolved: 0, referencesRemoved: 0, verseTextReplaced: 0, quotationsRemoved: 0 };
    const valid = this.validateSchema(output, schema);
    const resolved = (await this.mapBlocks(valid, (blocks) => this.resolveReferences(blocks, ctx, report))) as T;
    const detected = (await this.mapBlocks(resolved, (blocks) => this.detectVerseText(blocks as RichBlock[], ctx, report))) as T;
    const verdict = await this.filterRulingAndGrounding(detected, ctx);
    if (verdict === 'ruling') return { status: 'ruling', reply: RULING_REPLY, report };
    if (verdict === 'not_covered') return { status: 'not_covered', reply: NOT_COVERED_REPLY, report };
    return { status: 'ok', output: detected, report };
  }

  // ------------------------------------------------------------------ 4

  /**
   * Check 4: a personal ruling request gets the fixed reply (FR-48, G16), and an
   * answer that must come from the material but cites none of it is "not covered"
   * (FR-49, FR-68).
   */
  async filterRulingAndGrounding(output: unknown, ctx: GuardContext): Promise<'ruling' | 'not_covered' | 'ok'> {
    if (ctx.question && (await this.isRulingRequest(ctx.question))) return 'ruling';
    if (ctx.requireGrounding && !this.isGrounded(output, ctx)) return 'not_covered';
    return 'ok';
  }

  // ------------------------------------------------------------------ 1

  /** Check 1: the agent's output matches its schema and contains no block only the Guard may create. */
  validateSchema<T>(output: unknown, schema: ZodType<T>): T {
    const forbidden = findForbiddenBlocks(output);
    if (forbidden) throw new SchemaViolation(`Blocks of type "${forbidden}" are not allowed; use verse_ref or source_quote.`);
    const r = schema.safeParse(output);
    if (!r.success) throw new SchemaViolation(z.prettifyError(r.error));
    return r.data;
  }

  // ------------------------------------------------------------------ 2

  /** Check 2: references → authentic text. A reference that cannot be resolved is removed. */
  async resolveReferences(blocks: AgentBlock[], ctx: GuardContext, report: GuardReport): Promise<RichBlock[]> {
    const out: RichBlock[] = [];
    for (const b of blocks) {
      if (b.type === 'text') {
        out.push(b);
      } else if (b.type === 'verse_ref') {
        const verse = await this.verseBlock(b.surah, b.ayahFrom, b.ayahTo);
        if (verse) {
          out.push(verse);
          report.versesResolved++;
        } else report.referencesRemoved++;
      } else if (b.type === 'source_quote') {
        const chunk = ctx.chunks.find((c) => c.id === b.chunkId);
        const ok = chunk && Number.isInteger(b.start) && Number.isInteger(b.end) && b.start >= 0 && b.end > b.start && b.end <= chunk.content.length;
        if (ok) {
          out.push(quoteBlock(chunk, chunk.content.slice(b.start, b.end)));
          report.quotesResolved++;
        } else report.referencesRemoved++;
      }
    }
    return out;
  }

  /** Verified text for surah:from–to, or null if any verse is missing (FR-46). */
  private async verseBlock(surah: number, from: number, to: number): Promise<VerseBlock | null> {
    if (to < from || to - from > 30) return null;
    const verses = await this.quran.getRange(surah, from, to);
    if (verses.length !== to - from + 1) return null;
    return { type: 'verse', surah, ayahFrom: from, ayahTo: to, text: verses.map((v) => v.textUthmani).join(' ') };
  }

  // ------------------------------------------------------------------ 3

  /**
   * Check 3: Arabic text the agent wrote that matches a verse is replaced by the
   * authentic verse; a quotation that is not in the provided material is removed
   * and one that is becomes a quote block with the material's own text (G17).
   */
  async detectVerseText(blocks: RichBlock[], ctx: GuardContext, report: GuardReport): Promise<RichBlock[]> {
    const out: RichBlock[] = [];
    for (const b of blocks) {
      if (b.type !== 'text' || !ARABIC.test(b.text)) {
        out.push(b);
        continue;
      }
      // 3a: verse text written by the agent.
      const pieces: RichBlock[] = [];
      let rest = 0;
      for (const m of await this.quran.findSimilar(b.text)) {
        const verse = await this.verseBlock(m.surah, m.ayah, m.ayah);
        if (!verse) continue;
        pushText(pieces, b.lang, b.text.slice(rest, m.passageStart));
        pieces.push(verse);
        rest = m.passageEnd;
        report.verseTextReplaced++;
      }
      pushText(pieces, b.lang, b.text.slice(rest));
      // 3b: other quotations (hadith, reports) must come from the material.
      for (const piece of pieces) {
        if (piece.type !== 'text') out.push(piece);
        else out.push(...this.checkQuotations(piece.text, piece.lang, ctx, report));
      }
    }
    return out;
  }

  private checkQuotations(text: string, lang: BlockLang, ctx: GuardContext, report: GuardReport): RichBlock[] {
    const out: RichBlock[] = [];
    let rest = 0;
    for (const q of findQuotations(text)) {
      let quote: QuoteBlock | null = null;
      for (const chunk of ctx.chunks) {
        const span = locateInChunk(q.text, chunk.content);
        if (span) {
          quote = quoteBlock(chunk, chunk.content.slice(span.start, span.end));
          break;
        }
      }
      pushText(out, lang, text.slice(rest, q.start));
      if (quote) {
        out.push(quote);
        report.quotesResolved++;
      } else {
        pushText(out, lang, REMOVED_QUOTE_NOTE[lang]);
        report.quotationsRemoved++;
      }
      rest = q.end;
    }
    pushText(out, lang, text.slice(rest));
    return out;
  }

  // ------------------------------------------------------------------ 4

  /**
   * Check 4a: is this a request for a ruling on the student's own situation (G16)?
   * Clear cases are decided by keyword signals; unclear ones by the classifier model.
   */
  async isRulingRequest(question: string): Promise<boolean> {
    const signal = rulingSignal(question);
    if (signal !== 'unclear') return signal === 'ruling';
    if (!this.classifier) return false;
    try {
      const raw = await this.classifier.llm.complete(
        loadPrompt('ruling-classifier', 1, { system: loadPrompt('_system', SYSTEM_PROMPT_VERSION), question }),
        this.classifier.model,
        { json: true, maxTokens: 20 },
      );
      return (JSON.parse(raw) as { ruling?: unknown }).ruling === true;
    } catch {
      // If the classifier is unavailable, decline rather than risk giving a ruling.
      return true;
    }
  }

  /**
   * Check 4b: a grounded output says it is covered and cites at least one of the
   * chunks it was given, and nothing else (FR-49, FR-66, FR-68).
   */
  private isGrounded(output: unknown, ctx: GuardContext): boolean {
    const o = output as { covered?: unknown; citations?: unknown };
    if (o.covered !== true || !Array.isArray(o.citations) || o.citations.length === 0) return false;
    const ids = new Set(ctx.chunks.map((c) => c.id));
    return o.citations.every((c) => typeof c === 'string' && ids.has(c));
  }

  // ------------------------------------------------------------------ helpers

  /** Applies fn to every RichText array anywhere in the output (fields, nested objects, arrays of items). */
  private async mapBlocks(value: unknown, fn: (blocks: AgentBlock[]) => Promise<RichBlock[]>): Promise<unknown> {
    if (isBlockArray(value)) return fn(value);
    if (Array.isArray(value)) return Promise.all(value.map((v) => this.mapBlocks(v, fn)));
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) out[k] = await this.mapBlocks(v, fn);
      return out;
    }
    return value;
  }
}

function pushText(out: RichBlock[], lang: BlockLang, text: string): void {
  if (!text.trim()) return;
  const last = out[out.length - 1];
  if (last?.type === 'text' && last.lang === lang) last.text += text;
  else out.push({ type: 'text', lang, text });
}

function quoteBlock(chunk: SourceChunk, text: string): QuoteBlock {
  return { type: 'quote', chunkId: chunk.id, text, location: { documentId: chunk.documentId, recordingId: chunk.recordingId, ...chunk.location } };
}

/** The first Guard-only block type found anywhere in an agent's output. */
function findForbiddenBlocks(value: unknown): string | null {
  if (Array.isArray(value)) {
    for (const v of value) {
      const f = findForbiddenBlocks(v);
      if (f) return f;
    }
    return null;
  }
  if (value && typeof value === 'object') {
    const t = (value as { type?: unknown }).type;
    if (t === 'verse' || t === 'quote') return t;
    for (const v of Object.values(value)) {
      const f = findForbiddenBlocks(v);
      if (f) return f;
    }
  }
  return null;
}
