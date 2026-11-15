import type { AgentBlock, RichBlock, Section, StreamPart } from '@muaeen/shared';
import type { ContentIntegrityGuard, GuardContext, GuardReport } from './contentIntegrityGuard';

/**
 * Streaming mode of the Guard for on-demand agents (Arch §9.4: "checked in
 * segments as it streams"; FR-69). The model streams plain text with inline
 * markers instead of JSON:
 *
 *   [[covered:yes]] or [[covered:no]]   first, before anything else
 *   [[verse:2:255]] / [[verse:2:1-5]]   a verse reference
 *   [[quote:<chunkId>:<start>:<end>]]   a quotation from a provided chunk
 *   [[cite:<chunkId>]]                  a citation of a provided chunk
 *   [[lang:ar]] / [[lang:en]]           the simplified-Arabic or English part of a
 *                                       bilingual answer (FR-27, FR-67) begins
 *
 * Text is held back until a sentence ends (and never inside an open marker or
 * an open quotation), then the segment goes through checks 2 and 3. Checked
 * segments are released only once the answer has cited the material (check
 * 4b, UML Figure 3: nothing reaches the student before the Guard has passed
 * it); an answer that never cites the material is never shown. Nothing reaches
 * the student unchecked.
 */
const SENTENCE_END = /[.!?؟\n]/gu;
const MAX_HOLD = 1500; // characters; a very long sentence is checked and released at a space

export interface StreamEnd {
  covered: boolean;
  citations: string[];
  /** True when the answer said it was covered but cited none of the material (check 4b). */
  ungrounded: boolean;
  /** True when the model did not start with the [[covered:…]] marker (FR-61: the response is retried). */
  formatBroken: boolean;
}

export class GuardStream {
  private buffer = '';
  private header: 'pending' | 'yes' | 'no' | 'broken' = 'pending';
  /** Checked parts waiting for the answer's first citation (check 4b). */
  private held: StreamPart[] = [];
  private readonly citations = new Set<string>();
  /** The section the text belongs to, once a [[lang:…]] marker has been seen; until then it is detected. */
  private section: Section | null = null;
  readonly report: GuardReport = { versesResolved: 0, quotesResolved: 0, referencesRemoved: 0, verseTextReplaced: 0, quotationsRemoved: 0 };

  constructor(
    private readonly guard: ContentIntegrityGuard,
    private readonly ctx: GuardContext,
  ) {}

  /** True once the model has said the material does not cover the question, or broke the format. */
  get notCovered(): boolean {
    return this.header === 'no' || this.header === 'broken';
  }

  /** True when the model did not begin with the [[covered:…]] marker. Nothing has been released then. */
  get formatBroken(): boolean {
    return this.header === 'broken';
  }

  /** Adds streamed text; returns the checked blocks that may now be shown. */
  async push(delta: string): Promise<RichBlock[]> {
    return (await this.pushParts(delta)).flatMap((p) => p.blocks);
  }

  /** As push, with each block's section (simplified Arabic or English). */
  async pushParts(delta: string): Promise<StreamPart[]> {
    this.buffer += delta;
    if (this.header === 'pending') {
      const m = /^\s*\[\[\s*covered\s*:\s*(yes|no)\s*\]\]/iu.exec(this.buffer);
      if (!m) {
        if (this.buffer.length > 40 && !/^\s*\[\[/u.test(this.buffer)) this.header = 'broken';
        return [];
      }
      this.header = m[1]!.toLowerCase() as 'yes' | 'no';
      this.buffer = this.buffer.slice(m[0].length);
    }
    if (this.header !== 'yes') return [];
    const cut = this.safeCut();
    if (cut <= 0) return [];
    const segment = this.buffer.slice(0, cut);
    this.buffer = this.buffer.slice(cut);
    return this.release(await this.checkSegment(segment));
  }

  /** Holds checked parts until the answer has cited the material, then releases everything held. */
  private release(parts: StreamPart[]): StreamPart[] {
    this.held = merge([...this.held, ...parts]);
    if (!this.citations.size) return [];
    const out = this.held;
    this.held = [];
    return out;
  }

  /** Flushes what is left and reports grounding. */
  async end(): Promise<{ blocks: RichBlock[]; result: StreamEnd }> {
    const { parts, result } = await this.endParts();
    return { blocks: parts.flatMap((p) => p.blocks), result };
  }

  async endParts(): Promise<{ parts: StreamPart[]; result: StreamEnd }> {
    const last = this.header === 'yes' && this.buffer.trim() ? await this.checkSegment(this.buffer) : [];
    this.buffer = '';
    const covered = this.header === 'yes';
    // An answer that never cited the material is dropped whole (check 4b).
    const parts = this.release(last);
    this.held = [];
    return { parts, result: { covered, citations: [...this.citations], ungrounded: covered && this.citations.size === 0, formatBroken: this.header === 'broken' } };
  }

  /** The last position where the text can be cut: after a sentence end, outside markers and quotations. */
  private safeCut(): number {
    let cut = -1;
    for (const m of this.buffer.matchAll(SENTENCE_END)) {
      const upto = this.buffer.slice(0, m.index + 1);
      if (isOpen(upto)) continue;
      cut = m.index + 1;
    }
    if (cut < 0 && this.buffer.length > MAX_HOLD) {
      const space = this.buffer.lastIndexOf(' ', MAX_HOLD);
      if (space > 0 && !isOpen(this.buffer.slice(0, space))) cut = space + 1;
    }
    return cut;
  }

  private async checkSegment(segment: string): Promise<StreamPart[]> {
    // Split at the section markers first; each run is checked on its own.
    const runs: Array<{ section: Section | null; text: string }> = [];
    let at = 0;
    for (const m of segment.matchAll(/\[\[\s*lang\s*:\s*(ar|en)\s*\]\]/giu)) {
      runs.push({ section: this.section, text: segment.slice(at, m.index) });
      this.section = m[1]!.toLowerCase() as Section;
      at = m.index + m[0].length;
    }
    runs.push({ section: this.section, text: segment.slice(at) });
    const parts: StreamPart[] = [];
    for (const run of runs) {
      if (!run.text) continue;
      const blocks = await this.checkRun(run.text, run.section);
      if (!blocks.length) continue;
      const section: Section = run.section ?? (blocks.find((b) => b.type === 'text')?.lang === 'en' ? 'en' : 'ar');
      const last = parts.at(-1);
      if (last && last.section === section) last.blocks.push(...blocks);
      else parts.push({ section, blocks });
    }
    return parts;
  }

  private async checkRun(segment: string, section: Section | null): Promise<RichBlock[]> {
    const blocks: AgentBlock[] = [];
    let rest = 0;
    const text = (s: string) => {
      if (!s.trim() && !s.includes('\n')) return;
      if (s) blocks.push({ type: 'text', lang: section ?? (/[ء-ي]/u.test(s) ? 'ar' : 'en'), text: s });
    };
    // Models write the markers with small variations (spaces, "chunk <id>", several ids in one citation);
    // these are read as meant. An id still has to be one of the chunks given, or it is dropped.
    for (const m of segment.matchAll(/\[\[\s*(verse|quote|cite)\s*:([^\]]*)\]\]/giu)) {
      text(segment.slice(rest, m.index));
      rest = m.index + m[0].length;
      const kind = m[1]!.toLowerCase();
      const parts = m[2]!.split(':').map((x) => x.trim());
      if (kind === 'verse') {
        const [from, to] = (parts[1] ?? '').split('-').map(Number);
        blocks.push({ type: 'verse_ref', surah: Number(parts[0]), ayahFrom: from!, ayahTo: to ?? from! });
      } else if (kind === 'quote') {
        blocks.push({ type: 'source_quote', chunkId: chunkId(parts[0] ?? ''), start: Number(parts[1]), end: Number(parts[2]) });
      } else {
        // Citations are kept as data; invalid ones are dropped.
        for (const id of m[2]!.split(/[,;،\s]+/u).map(chunkId)) if (this.ctx.chunks.some((c) => c.id === id)) this.citations.add(id);
      }
    }
    text(segment.slice(rest));
    const resolved = await this.guard.resolveReferences(blocks, this.ctx, this.report);
    return this.guard.detectVerseText(resolved, this.ctx, this.report);
  }
}

/** A chunk id as the model wrote it: "chunk <id>", "<id>" in brackets or upper case mean the id. */
function chunkId(raw: string): string {
  return raw.trim().replace(/^chunk\s*/iu, '').replace(/^[<[(]+|[>\])]+$/gu, '').toLowerCase();
}

/** Joins consecutive parts of the same section. */
function merge(parts: StreamPart[]): StreamPart[] {
  const out: StreamPart[] = [];
  for (const p of parts) {
    const last = out.at(-1);
    if (last && last.section === p.section) last.blocks = [...last.blocks, ...p.blocks];
    else out.push({ section: p.section, blocks: [...p.blocks] });
  }
  return out;
}

/** True when the text ends inside an unfinished [[marker]] or an unclosed quotation. */
function isOpen(text: string): boolean {
  if (text.lastIndexOf('[[') > text.lastIndexOf(']]')) return true;
  const count = (c: string) => text.split(c).length - 1;
  if (count('«') > count('»') || count('“') > count('”') || count('﴿') > count('﴾')) return true;
  return count('"') % 2 === 1;
}
