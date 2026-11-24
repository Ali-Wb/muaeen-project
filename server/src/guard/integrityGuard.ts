import { type BilingualText, type Citation, type MaterialLocation, type RichBlock, type ChatMessage } from '@muaeen/shared';
import type { Database } from '../data/database';
import type { RetrievedChunk } from '../services/retrieval/retrievalService';
import type { ContentIntegrityGuard } from './contentIntegrityGuard';
import type { StreamEnd } from './guardStream';
import { NOT_COVERED_REPLY } from './rulings';
import { normaliseArabic } from '../domain';

/** The tutor's streamed draft (message 12): what was shown, how the stream ended, the chunks it was given. */
export interface TutorDraft {
  answer: BilingualText;
  end: StreamEnd | 'ruling' | null;
  chunks: RetrievedChunk[];
}

/** 16: checkedAnswer. */
export interface CheckedAnswer {
  answer: BilingualText;
  kind: ChatMessage['kind'];
  citations: Citation[];
}

const split = (blocks: RichBlock[]): BilingualText => ({ ar: blocks.filter((b) => b.type !== 'text' || b.lang === 'ar'), en: blocks.filter((b) => b.type === 'text' && b.lang === 'en') });
const locationOf = (c: RetrievedChunk): MaterialLocation => ({ documentId: c.documentId, recordingId: c.recordingId, fileName: c.fileName, ...(c.location as Omit<MaterialLocation, 'documentId' | 'recordingId' | 'fileName'>) });

/**
 * "guard : IntegrityGuard" of the Ask-the-tutor sequence diagram (UML Figure 3): the
 * Content Integrity Guard (Figure 6) as the tutor path uses it, before retrieval
 * (3: isRulingRequest) and on the finished draft (13: check).
 */
export class IntegrityGuard {
  constructor(
    private readonly guard: ContentIntegrityGuard,
    private readonly db: Database,
  ) {}

  /** 3: isRulingRequest(question) → 4: Boolean (FR-48, G16). */
  isRulingRequest(question: string): Promise<boolean> {
    return this.guard.isRulingRequest(question);
  }

  /**
   * 13: check(draft) → 16: checkedAnswer. Each part was checked while it streamed; here the
   * whole answer is judged: not covered or citing none of the material → the fixed reply
   * (FR-49, FR-68); every verse shown is compared once more with the verified text
   * (14: Database.getVerse, NFR-9, NFR-10); the citations become material locations.
   */
  async check(draft: TutorDraft): Promise<CheckedAnswer> {
    const end = draft.end && typeof draft.end === 'object' ? draft.end : null;
    if (!end || !end.covered || end.ungrounded || !draft.answer.ar.length) {
      const why = !end ? 'no end of stream' : end.formatBroken ? 'the model did not start with [[covered:…]]' : !end.covered ? 'the model said the material does not cover it' : end.ungrounded ? 'the answer cited none of the material' : 'the answer was empty';
      console.info(`[tutor] fixed "not covered" reply after the model's answer: ${why} (${draft.chunks.length} chunks given)`);
      return { answer: split(NOT_COVERED_REPLY), kind: 'not_covered', citations: [] };
    }
    const ar: RichBlock[] = [];
    for (const block of draft.answer.ar) {
      if (block.type === 'verse' && !(await this.isVerified(block.surah, block.ayahFrom, block.ayahTo, block.text))) continue;
      ar.push(block);
    }
    const byId = new Map(draft.chunks.map((c) => [c.id, c]));
    const citations = end.citations.flatMap((id) => {
      const c = byId.get(id);
      return c ? [{ chunkId: c.id, topicId: c.topicId, location: locationOf(c) }] : [];
    });
    return { answer: { ar, en: draft.answer.en }, kind: 'answer', citations };
  }

  /** The verse text shown equals the verified text of those verses (14: getVerse → 15: verifiedVerseText). */
  private async isVerified(surah: number, from: number, to: number, shown: string): Promise<boolean> {
    const verses: string[] = [];
    for (let ayah = from; ayah <= to; ayah++) {
      const verse = await this.db.getVerse(surah, ayah);
      if (!verse) return false;
      verses.push(verse.textUthmani);
    }
    return normaliseArabic(verses.join(' ')) === normaliseArabic(shown);
  }
}
