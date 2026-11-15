import { describe, expect, it, vi } from 'vitest';
import type { LLMAdapter } from '../src/adapters/openrouter';
import { AgentFailed } from '../src/agents/agent';
import { WritingCoachEvaluator } from '../src/agents/onDemandAgents';
import { ContentIntegrityGuard } from '../src/guard/contentIntegrityGuard';
import { GuardStream } from '../src/guard/guardStream';
import { MemoryQuranRepository } from './helpers/memoryQuranRepository';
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
    expect(end.result).toEqual({ covered: true, citations: ['c1'], ungrounded: false, formatBroken: false });
  });
});

describe('GuardStream grounding and verse safety (UML Figure 3, check 4b; FR-45, FR-61)', () => {
  const ctx = { chunks: [{ id: 'c1', content: 'نص', documentId: 'd', recordingId: null, location: { kind: 'page' as const, value: 1 } }] };
  const run = async (pieces: string[]) => {
    const s = new GuardStream(guard, ctx);
    const released: Array<{ after: number; text: string }> = [];
    for (const [i, p] of pieces.entries()) for (const part of await s.pushParts(p)) for (const b of part.blocks) released.push({ after: i, text: b.type === 'text' || b.type === 'verse' ? b.text : b.type });
    const end = await s.endParts();
    for (const part of end.parts) for (const b of part.blocks) released.push({ after: pieces.length, text: b.type === 'text' || b.type === 'verse' ? b.text : b.type });
    return { released, result: end.result };
  };

  it('shows nothing of an answer that never cites the material', async () => {
    const { released, result } = await run(['[[covered:yes]][[lang:ar]]جملة أولى. ', 'جملة ثانية. ', '[[lang:en]]An answer from nowhere. ']);
    expect(released).toEqual([]);
    expect(result.ungrounded).toBe(true);
  });

  it('reads markers as real models write them: spaces, capitals, "chunk <id>", several ids; unknown ids still do not count', async () => {
    const loose = await run(['[[ Covered: YES ]]\n[[lang: ar]] الفقه هو الفهم. [[cite: chunk C1, zzz]]\n', '[[ lang:en ]] Fiqh is understanding. [[Cite:c1]]']);
    expect([loose.result.covered, loose.result.ungrounded, loose.result.citations]).toEqual([true, false, ['c1']]);
    expect(loose.released.map((r) => r.text).join(' ')).toContain('Fiqh is understanding.');
    expect(loose.released.map((r) => r.text).join(' ')).not.toContain('[[');
    const unknown = await run(['[[covered:yes]][[lang:ar]]جملة. [[cite:chunk zzz]]\n[[lang:en]]A sentence. [[cite:other]]']);
    expect([unknown.released, unknown.result.ungrounded]).toEqual([[], true]);
  });

  it('holds checked text until the first citation, then releases it in order', async () => {
    const { released } = await run(['[[covered:yes]][[lang:ar]]الجملة الأولى. ', 'الجملة الثانية. ', 'من المادة [[cite:c1]]. ', 'بعدها. ']);
    // Nothing before the piece with the citation; then everything held, in order; then the rest as it comes.
    expect(Math.min(...released.map((r) => r.after))).toBe(2);
    const text = released.map((r) => r.text).join('');
    expect(text.indexOf('الجملة الأولى')).toBeLessThan(text.indexOf('الجملة الثانية'));
    expect(released.at(-1)).toMatchObject({ after: 3 });
  });

  it('catches a verse the model writes itself even when it arrives split across two pieces', async () => {
    const v = verses.find((x) => x.surah === 2 && x.ayah === 255)!.text;
    const half = Math.floor(v.length / 2);
    const { released } = await run([`[[covered:yes]][[lang:ar]]قال تعالى: ${v.slice(0, half)}`, `${v.slice(half)}. [[cite:c1]]`]);
    const texts = released.map((r) => r.text).join(' ');
    // The model's own copy never reaches the screen as text; what is shown is the verified verse.
    expect(released.some((r) => r.text === v)).toBe(true);
    expect(released.filter((r) => r.text !== v).some((r) => r.text.includes(v.slice(10, 40)))).toBe(false);
    expect(texts.length).toBeGreaterThan(0);
  });

  it('a verse with one word changed is not shown as a verse, and the altered words do not pass as Quran', async () => {
    const v = verses.find((x) => x.surah === 2 && x.ayah === 255)!.text;
    const words = v.split(' ');
    words[6] = 'الناس';
    const altered = words.join(' ');
    const { released } = await run([`[[covered:yes]][[lang:ar]]${altered}. [[cite:c1]]`]);
    expect(released.some((r) => r.text === v)).toBe(true); // the verified verse replaces the near-copy
    expect(released.some((r) => r.text.includes(altered))).toBe(false);
  });

  it('a reference to a verse that does not exist is removed (surah 115, ayah 0)', async () => {
    const { released } = await run(['[[covered:yes]][[lang:ar]]انظر [[verse:115:1]] و[[verse:2:0]]. [[cite:c1]]']);
    expect(released.some((r) => r.text === 'verse')).toBe(false);
  });

  it('a verse range (2:255–257) is resolved from the verified source', async () => {
    const { released } = await run(['[[covered:yes]][[lang:ar]][[verse:2:255-257]] [[cite:c1]]. ']);
    const expected = verses.filter((x) => x.surah === 2 && x.ayah >= 255 && x.ayah <= 257).map((x) => x.text);
    const shown = released.find((r) => expected.every((e) => r.text.includes(e)));
    expect(shown).toBeDefined();
  });
});

describe('streamed format retries (FR-61)', () => {
  it('asks again when the model does not start with the covered marker, without showing the broken attempt', async () => {
    const { Tutor } = await import('../src/agents/onDemandAgents');
    const answers = ['Sure! Here is a long answer that ignores the required marker format entirely.', '[[covered:yes]][[lang:ar]]الجواب من المادة [[cite:c1]].\n[[lang:en]]The answer [[cite:c1]].'];
    let calls = 0;
    const llm: LLMAdapter = { complete: async () => '', embed: async () => [], async *stream() { calls++; yield answers.shift() ?? ''; } };
    const tutor = new Tutor({ llm, guard, model: 'm' });
    const chunks = [{ id: 'c1', content: 'نص', documentId: 'd', recordingId: null, location: { kind: 'page' as const, value: 1 } }];
    const out: string[] = [];
    let end: unknown;
    for await (const x of tutor.runStreamParts({ data: { question: 'سؤال', chunks: chunks.map((c) => ({ id: c.id, label: 'p1', content: c.content })), history: [] }, context: { chunks } })) {
      if ('parts' in x) {
        for (const p of x.parts) for (const b of p.blocks) if (b.type === 'text') out.push(b.text);
      } else end = x.end;
    }
    expect(calls).toBe(2);
    expect(out.join(' ')).not.toContain('Sure!');
    expect(end).toMatchObject({ covered: true, formatBroken: false });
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
