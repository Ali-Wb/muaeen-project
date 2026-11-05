import { describe, expect, it, vi } from 'vitest';
import type { LLMAdapter } from '../src/adapters/openrouter';
import { AgentFailed } from '../src/agents/agent';
import { WritingCoachEvaluator } from '../src/agents/onDemandAgents';
import { ContentIntegrityGuard } from '../src/guard/contentIntegrityGuard';
import { GuardStream } from '../src/guard/guardStream';
import { MemoryQuranRepository } from '../src/guard/quran/memoryQuranRepository';
import { loadSourceVerses } from '../src/guard/quran/tanzil';

const verses = loadSourceVerses();
const guard = new ContentIntegrityGuard(new MemoryQuranRepository(verses));
const ar = (text: string) => [{ type: 'text', lang: 'ar', text }];
const en = (text: string) => [{ type: 'text', lang: 'en', text }];

describe('GuardStream sections (FR-27, FR-67)', () => {
  it('splits a bilingual answer into its simplified-Arabic and English parts, across pieces', async () => {
    const s = new GuardStream(guard, { chunks: [{ id: 'c1', content: 'نص', documentId: 'd', recordingId: null, location: { kind: 'page', value: 1 } }] });
    const pieces = ['[[covered:yes]][[la', 'ng:ar]]الفقه هو الفهم. [[cite:c1]]', '\n[[verse:1:2]]\n[[lang:en]]Fiqh is ', 'understanding (الفقه). [[cite:c1]]'];
    const parts = [];
    for (const p of pieces) parts.push(...(await s.pushParts(p)));
    const end = await s.endParts();
    parts.push(...end.parts);
    const ar = parts.filter((p) => p.section === 'ar').flatMap((p) => p.blocks);
    const enBlocks = parts.filter((p) => p.section === 'en').flatMap((p) => p.blocks);
    expect(ar.some((b) => b.type === 'verse' && b.text === verses.find((v) => v.surah === 1 && v.ayah === 2)!.text)).toBe(true);
    // English text that contains an Arabic word stays in the English part.
    expect(enBlocks.filter((b) => b.type === 'text').every((b) => b.type === 'text' && b.lang === 'en')).toBe(true);
    expect(end.result).toEqual({ covered: true, citations: ['c1'], ungrounded: false });
  });
});

describe('Writing Coach evaluation (FR-40, FR-41, FR-44)', () => {
  const item = { explanationAr: ar('شرح'), explanationEn: en('why') };
  const good = (extra: object = {}) => ({
    language: { summaryAr: ar('جيد'), summaryEn: en('good'), corrections: [{ kind: 'spelling', original: 'الفقة', suggestion: ar('الفقه'), ...item }, { kind: 'grammar', original: 'كلمة غير موجودة', suggestion: ar('x'), ...item }] },
    content: { summaryAr: ar('جيد'), summaryEn: en('good'), points: [{ verdict: 'correct', point: ar('التعريف'), ...item }] },
    improvement: null,
    ...extra,
  });
  const scripted = (...answers: unknown[]): { llm: LLMAdapter; prompts: string[] } => {
    const prompts: string[] = [];
    return {
      prompts,
      llm: { complete: vi.fn(async (p: string) => (prompts.push(p), JSON.stringify(answers.shift()))), async *stream() {}, embed: async () => [] },
    };
  };
  const input = (previous: boolean) => ({
    data: { question: 'عرّف الفقه', modelAnswer: 'الفقه لغة الفهم', material: [], answer: 'الفقة هو الفهم', previous: previous ? { answer: 'الفهم', languageSummary: 'ok', contentSummary: 'short' } : null },
    context: { chunks: [] },
  });

  it('keeps only corrections of words the student wrote', async () => {
    const { llm } = scripted(good());
    const r = await new WritingCoachEvaluator({ llm, guard, model: 'm' }).run(input(false));
    if (r.status !== 'ok') throw new Error();
    expect(r.output.language.corrections.map((c) => c.original)).toEqual(['الفقة']);
  });

  it('needs both explanations, and an improvement exactly when there was a previous attempt', async () => {
    const noEn = good({ content: { summaryAr: ar('جيد'), summaryEn: en('good'), points: [{ verdict: 'missing', point: ar('الدليل'), explanationAr: ar('شرح'), explanationEn: ar('عربي') }] } });
    const { llm, prompts } = scripted(noEn, good(), good({ improvement: { summaryAr: ar('أفضل'), summaryEn: en('better') } }));
    const r = await new WritingCoachEvaluator({ llm, guard, model: 'm' }).run(input(true));
    expect(prompts[1]).toContain('in simplified Arabic and in English');
    expect(prompts[2]).toContain('"improvement" is required');
    expect(r.attempts).toBe(3);
    const bad = scripted(good(), good(), good());
    await expect(new WritingCoachEvaluator({ llm: bad.llm, guard, model: 'm' }).run(input(true))).rejects.toBeInstanceOf(AgentFailed);
  });
});
