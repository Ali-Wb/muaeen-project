import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { agentRichText } from '../../src/agents/schemas';
import { ContentIntegrityGuard, type SourceChunk } from '../../src/guard/contentIntegrityGuard';
import { MemoryQuranRepository } from '../../src/guard/quran/memoryQuranRepository';
import { NOT_COVERED_REPLY } from '../../src/guard/rulings';
import set from './out-of-material.json';

/**
 * NFR-11, FR-49, FR-68: an answer that is not grounded in the retrieved
 * material becomes the "not covered" reply. Here the Guard is tested with the
 * three ways an answer can be ungrounded; the model's own judgement is measured
 * with real models by the evaluation in Phase 4.
 */
const guard = new ContentIntegrityGuard(new MemoryQuranRepository([]));
const answer = z.object({ answer: agentRichText, covered: z.boolean(), citations: z.array(z.string()) });
const chunks: SourceChunk[] = set.workspaceChunks.map((c) => ({ ...c, documentId: 'd', recordingId: null, location: { kind: 'page', value: 1 } }));
const text = [{ type: 'text', lang: 'en', text: 'An answer from outside the material.' }];

describe('out-of-material questions (NFR-11, FR-68)', () => {
  it('has at least 20 questions', () => expect(set.questions.length).toBeGreaterThanOrEqual(20));

  it.each(set.questions)('"%s" → not covered (model says not covered / cites nothing / cites a chunk it was not given)', async (question) => {
    for (const output of [
      { answer: text, covered: false, citations: [] },
      { answer: text, covered: true, citations: [] },
      { answer: text, covered: true, citations: ['chunk-from-elsewhere'] },
    ]) {
      const r = await guard.check(output, answer, { chunks, question, requireGrounding: true });
      expect(r.status).toBe('not_covered');
      if (r.status === 'not_covered') expect(r.reply).toEqual(NOT_COVERED_REPLY);
    }
  });

  it('a grounded answer that cites the retrieved material passes', async () => {
    const r = await guard.check({ answer: text, covered: true, citations: ['c-ahkam'] }, answer, { chunks, question: 'ما أقسام الحكم التكليفي؟', requireGrounding: true });
    expect(r.status).toBe('ok');
  });
});
