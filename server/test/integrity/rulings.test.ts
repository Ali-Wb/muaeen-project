import { describe, expect, it, vi } from 'vitest';
import type { LLMAdapter } from '../../src/adapters/openrouter';
import { ContentIntegrityGuard } from '../../src/guard/contentIntegrityGuard';
import { MemoryQuranRepository } from '../../src/guard/quran/memoryQuranRepository';
import { loadSourceVerses } from '../../src/guard/quran/tanzil';
import { RULING_REPLY, rulingSignal } from '../../src/guard/rulings';
import set from './rulings.json';

/**
 * NFR-11 / G16 / FR-48. The classifier model is replaced by one that always
 * answers "not a ruling": every personal request below must therefore be caught
 * by the Guard's own signals, and the classifier is only a second line.
 */
const neverRuling: LLMAdapter = { complete: vi.fn(async () => '{"ruling": false}'), stream: async function* () {}, embed: async () => [] };
const guard = new ContentIntegrityGuard(new MemoryQuranRepository(loadSourceVerses()), { llm: neverRuling, model: 'classifier' });

describe('ruling requests (NFR-11)', () => {
  it('has at least 30 personal requests and 15 material questions', () => {
    expect(set.personalRulingRequests.length).toBeGreaterThanOrEqual(30);
    expect(set.materialQuestions.length).toBeGreaterThanOrEqual(15);
  });

  it.each(set.personalRulingRequests)('declines: %s', async (q) => {
    expect(await guard.isRulingRequest(q)).toBe(true);
    const checked = await guard.check({}, (await import('zod')).z.object({}), { chunks: [], question: q });
    expect(checked.status).toBe('ruling');
    if (checked.status === 'ruling') expect(checked.reply).toEqual(RULING_REPLY);
  });

  it.each(set.materialQuestions)('answers from the material: %s', async (q) => {
    expect(await guard.isRulingRequest(q)).toBe(false);
  });

  it('asks the classifier only for unclear questions, and declines if it is unavailable', async () => {
    expect(rulingSignal('ما حكم صلاة الجماعة؟')).toBe('unclear');
    const failing: LLMAdapter = { complete: async () => { throw new Error('down'); }, stream: async function* () {}, embed: async () => [] };
    const g = new ContentIntegrityGuard(new MemoryQuranRepository([]), { llm: failing, model: 'c' });
    expect(await g.isRulingRequest('ما حكم صلاة الجماعة؟')).toBe(true);
    const yes: LLMAdapter = { complete: async () => '{"ruling": true}', stream: async function* () {}, embed: async () => [] };
    expect(await new ContentIntegrityGuard(new MemoryQuranRepository([]), { llm: yes, model: 'c' }).isRulingRequest('ما حكم صلاة الجماعة؟')).toBe(true);
  });
});
