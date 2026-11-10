import { describe, expect, it, vi } from 'vitest';
import type { LLMAdapter } from '../src/adapters/openrouter';
import { QuotaExceededError } from '../src/adapters/errors';
import type { SearchAdapter, SearchResult } from '../src/adapters/search';
import { AgentFailed, type AgentResult } from '../src/agents/agent';
import { QuizGenerator, StructureExtractor, StudyPlanner, Summariser, TerminologyAgent, termInMaterial, WritingCoachQuestions, type StructureOutput } from '../src/agents/batchAgents';
import { ResourceFinder } from '../src/agents/resourceFinder';
import { stubLlm } from '../src/agents/stubs';
import { agentRichText, repairRichText } from '../src/agents/schemas';
import { packPlan } from '../src/agents/stubPlan';
import { ContentIntegrityGuard } from '../src/guard/contentIntegrityGuard';
import { MemoryQuranRepository } from './helpers/memoryQuranRepository';
import { loadSourceVerses } from '../src/guard/quran/tanzil';
import { addDays, planFrame } from '../src/services/planning/planningService';
import { extractStructure } from '../src/services/orchestrator/structure';

/** The Phase 4 batch agents with a scripted model: format, the rules checked in code, retries (FR-61). */
const guard = new ContentIntegrityGuard(new MemoryQuranRepository(loadSourceVerses()));
const ar = (text: string) => [{ type: 'text', lang: 'ar', text }];
const en = (text: string) => [{ type: 'text', lang: 'en', text }];

function scripted(...responses: unknown[]) {
  const prompts: string[] = [];
  const llm: LLMAdapter = {
    complete: vi.fn(async (prompt: string) => {
      prompts.push(prompt);
      const next = responses.shift();
      return typeof next === 'string' ? next : JSON.stringify(next ?? {});
    }),
    stream: async function* () {},
    embed: async () => [],
  };
  return { llm, prompts };
}
const deps = (llm: LLMAdapter) => ({ llm, guard, model: 'test/model' });
const ok = <T>(r: AgentResult<T>): T => {
  if (r.status !== 'ok') throw new Error(r.status);
  return r.output;
};

const C1 = '11111111-1111-4111-8111-111111111111';
const C2 = '22222222-2222-4222-8222-222222222222';
const topicMaterial = {
  topicId: 't',
  title: 'شروط الصلاة',
  chunks: [
    { id: C1, content: 'مِنْ شُرُوطِ الصَّلَاةِ الطَّهَارَةُ مِنَ الحَدَثِ، وَسَتْرُ العَوْرَةِ.' },
    { id: C2, content: 'والقياس عند الأصوليين إلحاق فرع بأصل في حكم لعلة جامعة.' },
  ],
};
const ctx = { chunks: topicMaterial.chunks.map((c) => ({ ...c, documentId: 'd', recordingId: null, location: { kind: 'page' as const, value: 1 } })) };

describe('Structure Extractor (FR-59, G5)', () => {
  const input = {
    topics: [{ alias: 't1', title: 'الطهارة', parentAlias: null }],
    chunks: [
      { alias: 'c1', fileName: 'a.pdf', location: 'page 1', preview: 'عنوان', currentTopic: null },
      { alias: 'c2', fileName: 'a.pdf', location: 'page 2', preview: 'الطهارة', currentTopic: 't1' },
      { alias: 'c3', fileName: 'a.pdf', location: 'page 3', preview: 'الوضوء', currentTopic: null },
    ],
  };
  it('uses aliases, rejects unknown chunks and keys, drops a chunk given twice, and allows chunks in no topic', async () => {
    const good = { topics: [{ key: 'new:1', title: 'باب', parentKey: null, estimatedMinutes: 0, chunks: [] }, { key: 't1', title: 'الطهارة', parentKey: 'new:1', estimatedMinutes: 20, chunks: ['c2'] }, { key: 'new:2', title: 'الوضوء', parentKey: 'new:1', estimatedMinutes: 15, chunks: ['c3', 'c2'] }] };
    const { llm, prompts } = scripted({ topics: [{ key: 'x', title: 'a', parentKey: null, estimatedMinutes: 5, chunks: [] }] }, { topics: [{ key: 'new:1', title: 'a', parentKey: null, estimatedMinutes: 5, chunks: ['c9'] }] }, good);
    const out = ok(await new StructureExtractor(deps(llm)).run({ data: input, context: { chunks: [] } }));
    expect(prompts[0]).toContain('c2 (a.pdf, page 2) [now in t1]: الطهارة');
    expect(prompts[1]).toContain('neither a listed topic');
    expect(prompts[2]).toContain('unknown chunk ids c9');
    expect(out.topics[2]!.chunks).toEqual(['c3']); // c2 already placed
    expect(out.topics.flatMap((t) => t.chunks)).not.toContain('c1'); // the title page belongs to no topic
  });

  it('rejects a topic inside itself', async () => {
    const loop = { topics: [{ key: 'new:1', title: 'a', parentKey: 'new:2', estimatedMinutes: 5, chunks: [] }, { key: 'new:2', title: 'b', parentKey: 'new:1', estimatedMinutes: 5, chunks: [] }] };
    const { llm } = scripted(loop, loop, loop);
    await expect(new StructureExtractor(deps(llm)).run({ data: input, context: { chunks: [] } })).rejects.toBeInstanceOf(AgentFailed);
  });

  it('processes a large course in batches and merges them in teaching order (NFR-6)', async () => {
    const agent = new StructureExtractor(deps(stubLlm('structure_extractor')));
    const run = vi.spyOn(agent, 'run');
    const chunks = Array.from({ length: 9 }, (_, i) => ({ id: `id-${i}`, fileName: i < 5 ? 'one.pdf' : 'two.pdf', location: `page ${i + 1}`, preview: `نص ${i}`, topicId: null }));
    const checked = (r: AgentResult<StructureOutput>) => ok(r);
    const tree = await extractStructure(agent, [], chunks, checked, 4);
    expect(run).toHaveBeenCalledTimes(3);
    expect(tree.flatMap((t) => t.chunkIds).sort()).toEqual(chunks.map((c) => c.id).sort());
    // "one.pdf" spans batches 1 and 2 but stays one chapter; chapters come in the order of the material.
    expect(tree.filter((t) => t.parentKey === null).map((t) => t.title)).toEqual(['one.pdf', 'two.pdf']);
    const chapter = tree.find((t) => t.title === 'one.pdf')!;
    const children = tree.filter((t) => t.parentKey === chapter.key);
    expect(chapter.estimatedMinutes).toBe(children.reduce((n, t) => n + t.estimatedMinutes, 0));
    // A second extraction with these topics as existing keeps their ids (G5).
    const existing = tree.map((t, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, title: t.title, parentId: null, estimatedMinutes: t.estimatedMinutes }));
    const again = await extractStructure(agent, existing, chunks, checked, 4);
    expect(again.filter((t) => t.parentKey === null).map((t) => t.key)).toEqual(existing.filter((e) => ['one.pdf', 'two.pdf'].includes(e.title)).map((e) => e.id));
  });
});

describe('Summariser (FR-29, FR-30, FR-53)', () => {
  const answer = { summarySimplifiedAr: ar('ملخص.'), summaryEn: en('Summary.'), keyConcepts: [{ term: 'الطهارة', simplifiedAr: ar('شرح.'), en: en('Explanation.') }] };
  it('asks for a length by depth and needs both languages', async () => {
    const { llm, prompts } = scripted({ ...answer, summaryEn: ar('ليس إنجليزيًا') }, answer);
    const out = ok(await new Summariser(deps(llm)).run({ data: { ...topicMaterial, depth: 'deep' }, context: ctx }));
    expect(prompts[0]).toContain('about 250 to 450 words');
    expect(prompts[1]).toContain('summaryEn must contain English');
    expect(out.keyConcepts).toHaveLength(1);
  });
});

describe('Terminology (FR-32..FR-34)', () => {
  it('stores terms as the material writes them, from their chunk, without duplicates', () => {
    expect(termInMaterial('الطهارة', topicMaterial.chunks[0]!.content)).toBe('الطَّهَارَةُ');
    expect(termInMaterial('الطهارة من الحدث', topicMaterial.chunks[0]!.content)).toBe('الطَّهَارَةُ مِنَ الحَدَثِ');
    expect(termInMaterial('ستر العورة', topicMaterial.chunks[0]!.content)).toBe('ستر العورة'); // joined و: kept as given
    expect(termInMaterial('الاستحسان', topicMaterial.chunks[0]!.content)).toBeNull();
  });

  it('keeps tashkeel from the material, drops invented and known terms, retries a wrong chunk id', async () => {
    const term = (t: string, chunkId = C1) => ({ term: t, simplifiedAr: ar('شرح.'), english: en('Explanation.'), chunkId });
    const { llm, prompts } = scripted({ terms: [term('القياس', 'nope')] }, { terms: [term('الطهارة'), term('الاستحسان'), term('القياس', C2), term('الطهارة')] });
    const out = ok(await new TerminologyAgent(deps(llm)).run({ data: { ...topicMaterial, knownTerms: ['القِياس'] }, context: ctx }));
    expect(prompts[0]).toContain('Terms already in this course');
    expect(prompts[0]).toContain('القِياس');
    expect(prompts[1]).toContain('is not one of this topic');
    expect(out.terms.map((t) => t.term)).toEqual(['الطَّهَارَةُ']);
  });
});

describe('Quiz Generator (FR-72, G7)', () => {
  const q = {
    mcq: { kind: 'mcq', prompt: ar('سؤال؟'), options: [ar('أ'), ar('ب'), ar('ج')], correctIndex: 1, explanationAr: ar('لأن.'), explanationEn: en('Because.') },
    short: { kind: 'short_answer', prompt: ar('عرّف.'), answer: ar('إجابة.'), explanationAr: ar('لأن.'), explanationEn: en('Because.') },
    card: { kind: 'flashcard', prompt: ar('الطهارة'), answer: ar('رفع الحدث'), explanationAr: ar('لأن.'), explanationEn: en('Because.') },
  };
  it('needs every kind, bilingual explanations and distinct options; size follows depth', async () => {
    const { llm, prompts } = scripted({ questions: [q.mcq, q.mcq, q.card] }, { questions: [q.mcq, q.short, { ...q.card, explanationEn: ar('عربي') }] }, { questions: [q.mcq, q.short, q.card] });
    const out = ok(await new QuizGenerator(deps(llm)).run({ data: { ...topicMaterial, depth: 'quick_review' }, context: ctx }));
    expect(prompts[0]).toContain('4 multiple-choice');
    expect(prompts[1]).toContain('no short_answer');
    expect(prompts[2]).toContain('simplified Arabic and in English');
    expect(out.questions.map((x) => x.kind)).toEqual(['mcq', 'short_answer', 'flashcard']);
  });

  it('rejects an mcq whose answer is not one of its options', async () => {
    const bad = { questions: [{ ...q.mcq, correctIndex: 3 }, q.short, q.card] };
    const { llm } = scripted(bad, bad, bad);
    await expect(new QuizGenerator(deps(llm)).run({ data: { ...topicMaterial, depth: 'standard' }, context: ctx })).rejects.toBeInstanceOf(AgentFailed);
  });
});

describe('Free-model slips (FR-61)', () => {
  it('repairs plain text, a lone block and a sentence in "lang"; rejects what it cannot repair', () => {
    expect(repairRichText('الصلاة واجبة')).toEqual([{ type: 'text', lang: 'ar', text: 'الصلاة واجبة' }]);
    expect(repairRichText({ type: 'text', lang: 'en', text: 'Prayer' })).toEqual([{ type: 'text', lang: 'en', text: 'Prayer' }]);
    expect(repairRichText([{ type: 'text', lang: 'الإنسان مسؤول عن أفعاله' }])).toEqual([{ type: 'text', lang: 'ar', text: 'الإنسان مسؤول عن أفعاله' }]);
    expect(repairRichText([{ type: 'text', text: 'Prayer' }])).toEqual([{ type: 'text', lang: 'en', text: 'Prayer' }]);
    expect(agentRichText.safeParse([{ type: 'text', lang: 'ar' }]).success).toBe(false);
    expect(agentRichText.safeParse([{ type: 'verse_ref', surah: 2 }]).success).toBe(false);
  });

  it('a quiz leaves out one broken question instead of failing', async () => {
    const q = {
      mcq: { kind: 'mcq', prompt: ar('سؤال؟'), options: [ar('أ'), ar('ب'), ar('ج')], correctIndex: 1, explanationAr: ar('لأن.'), explanationEn: en('Because.') },
      short: { kind: 'short_answer', prompt: ar('عرّف.'), answer: ar('إجابة.'), explanationAr: ar('لأن.'), explanationEn: en('Because.') },
      card: { kind: 'flashcard', prompt: ar('الطهارة'), answer: ar('رفع الحدث'), explanationAr: ar('لأن.'), explanationEn: en('Because.') },
    };
    const broken = { ...q.mcq, explanationEn: undefined };
    const { llm } = scripted({ questions: [q.mcq, broken, q.short, q.card, { ...q.mcq, prompt: ar('سؤال آخر') }] });
    const out = ok(await new QuizGenerator(deps(llm)).run({ data: { ...topicMaterial, depth: 'standard' }, context: ctx }));
    expect(out.questions).toHaveLength(4);
    expect(out.questions.map((x) => x.kind)).toEqual(['mcq', 'short_answer', 'flashcard', 'mcq']);
  });

  it('a quiz whose explanations came as separate items is joined again in order', async () => {
    const ex = (n: number) => ({ explanationAr: ar(`لأن ${n}.`), explanationEn: en(`Because ${n}.`) });
    const strip = ({ explanationAr: _a, explanationEn: _e, ...rest }: Record<string, unknown>) => rest;
    const base = [
      { kind: 'mcq', prompt: ar('سؤال؟'), options: [ar('أ'), ar('ب'), ar('ج')], correctIndex: 1 },
      { kind: 'short_answer', prompt: ar('عرّف.'), answer: ar('إجابة.') },
      { kind: 'flashcard', prompt: ar('الطهارة'), answer: ar('رفع الحدث') },
    ];
    // all the questions, then all the explanations (as in the owner's log)
    const grouped = { questions: [...base, ex(1), ex(2), ex(3)] };
    // alternating
    const alternating = { questions: base.flatMap((q, i) => [q, { kind: q.kind, ...ex(i + 1) }]) };
    for (const reply of [grouped, alternating]) {
      const { llm } = scripted(reply);
      const out = ok(await new QuizGenerator(deps(llm)).run({ data: { ...topicMaterial, depth: 'standard' }, context: ctx }));
      expect(out.questions.map((x) => [x.kind, (x.explanationEn[0] as { text: string }).text])).toEqual([['mcq', 'Because 1.'], ['short_answer', 'Because 2.'], ['flashcard', 'Because 3.']]);
      expect(out.questions.map((x) => strip(x as unknown as Record<string, unknown>))).toEqual(base);
    }
  });

  it('agent output may carry fields of its own; they are dropped', async () => {
    const { llm } = scripted({ questions: [{ prompt: ar('اشرح.'), modelAnswer: ar('الجواب.'), source_quotes: ['x'] }] });
    const out = ok(await new WritingCoachQuestions(deps(llm)).run({ data: { ...topicMaterial, depth: 'standard' }, context: ctx }));
    expect(out.questions[0]).not.toHaveProperty('source_quotes');
  });
});

describe('Writing Coach questions (FR-38, FR-42)', () => {
  it('model answers are in Arabic only', async () => {
    const { llm, prompts } = scripted({ questions: [{ prompt: ar('اشرح.'), modelAnswer: [...ar('الجواب.'), ...en('The answer.')] }] }, { questions: [{ prompt: ar('اشرح.'), modelAnswer: ar('الجواب.') }] });
    ok(await new WritingCoachQuestions(deps(llm)).run({ data: { ...topicMaterial, depth: 'standard' }, context: ctx }));
    expect(prompts[0]).toContain('2 or 3');
    expect(prompts[1]).toContain('academic Arabic only');
  });
});

describe('Study Planner (FR-60, G18)', () => {
  const today = '2026-11-08';
  const topics = [
    { id: 'a', title: 'A', standardMinutes: 60, priority: 'normal' as const, completed: false },
    { id: 'b', title: 'B', standardMinutes: 60, priority: 'high' as const, completed: false },
  ];
  const input = { today, examDate: addDays(today, 6), hoursPerWeekday: { sun: 1, mon: 1, tue: 0, wed: 1, thu: 1, fri: 1, sat: 1 }, depth: 'standard' as const, learningStyle: 'practice' as const, topics };
  const frame = planFrame(input);
  it('a plan that breaks a rule is retried with the reasons', async () => {
    const tooMuch = { sessions: [{ date: today, minutes: 120, topicIds: ['b', 'a'], activities: { reading: 20, video: 20, practice: 80 } }] };
    const { llm, prompts } = scripted(tooMuch, { sessions: packPlan(frame, 'practice') });
    const out = ok(await new StudyPlanner(deps(llm)).run({ data: { frame, today, examDate: input.examDate, depth: 'standard', learningStyle: 'practice', topics }, context: { chunks: [] } }));
    expect(prompts[0]).toContain(`${today}: 60`);
    expect(prompts[0]).not.toContain(`${addDays(today, 2)}: `); // Tuesday has no free time
    expect(prompts[1]).toContain('120 minutes planned on 2026-11-08, only 60 available');
    expect(out.sessions[0]!.topicIds).toEqual(['b']); // priority first
  });
});

describe('Resource Finder (FR-64, FR-65)', () => {
  const r = (kind: 'video' | 'article', language: 'ar' | 'en', n: number): SearchResult => ({
    kind,
    title: `${kind} ${language} ${n}`,
    url: `https://example.org/${kind}/${language}/${n}`,
    snippet: '',
    language,
    provider: kind === 'video' ? 'youtube' : 'tavily',
  });
  const adapter = (make: (q: string, lang: 'ar' | 'en') => SearchResult[]) => {
    const calls: Array<[string, string]> = [];
    const a: SearchAdapter = {
      search: vi.fn(async (q: string, lang: 'ar' | 'en') => {
        calls.push([q, lang]);
        return make(q, lang);
      }),
    };
    return { a, calls };
  };
  const input = { data: { title: 'شروط الصلاة', excerpt: 'من شروط الصلاة الطهارة' }, context: ctx };

  it('searches once per language per service, ranks by number and keeps links from the search only', async () => {
    const yt = adapter((_q, lang) => [r('video', lang, 1), r('video', lang, 2), r('video', lang, 3), r('video', lang, 4)]);
    const web = adapter((_q, lang) => [r('article', lang, 1), { ...r('article', lang, 2), url: 'https://example.org/video/ar/1' }]);
    const { llm, prompts } = scripted(
      { arabic: 'Prayer conditions', english: 'conditions of prayer' },
      { arabic: 'شروط الصلاة الفقه', english: 'conditions of prayer fiqh' },
      { ranked: [{ number: 99, relevance: 1 }] },
      { ranked: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => ({ number: n, relevance: n === 9 ? 0.1 : 1 - n * 0.01 })) },
    );
    const out = ok(await new ResourceFinder({ ...deps(llm), youtube: yt.a, web: web.a }).run(input));
    // Queries come from the topic and its material alone; the Summariser runs at the same time (audit B-11).
    expect(prompts[0]).toContain('من شروط الصلاة الطهارة');
    expect(prompts[0]).not.toContain('Key concepts');
    expect(prompts[1]).toContain('must be written in Arabic');
    expect(yt.calls).toEqual([['شروط الصلاة الفقه', 'ar'], ['conditions of prayer fiqh', 'en']]);
    expect(web.calls).toEqual([['شروط الصلاة الفقه', 'ar'], ['conditions of prayer fiqh', 'en']]);
    expect(prompts[3]).toContain('do not exist; use 1 to');
    // 10 results: the article with the same link as a video was dropped as a duplicate.
    expect(prompts[2]).toContain('10 | article | en |');
    const searched = new Set(['ar', 'en'].flatMap((l) => [1, 2, 3, 4].map((n) => `https://example.org/video/${l}/${n}`)).concat(['ar', 'en'].map((l) => `https://example.org/article/${l}/1`)));
    for (const x of out.resources) expect(searched.has(x.url)).toBe(true);
    // At most 3 per kind and language; the low-scored result is dropped; both languages present.
    const group = (k: string, l: string) => out.resources.filter((x) => x.kind === k && x.language === l).length;
    expect(group('video', 'ar')).toBe(3);
    expect(group('video', 'en')).toBe(3);
    expect(group('article', 'en')).toBe(1);
    expect(out.resources.every((x) => x.relevance >= 0.4)).toBe(true);
  });

  it('makes no ranking call when nothing is found, and reports a quota error', async () => {
    const none = adapter(() => []);
    const { llm, prompts } = scripted({ arabic: 'شروط الصلاة', english: 'conditions of prayer' });
    expect(ok(await new ResourceFinder({ ...deps(llm), youtube: none.a, web: none.a }).run(input)).resources).toEqual([]);
    expect(prompts).toHaveLength(1);
    const quota: SearchAdapter = { search: async () => Promise.reject(new QuotaExceededError('youtube', 'quota')) };
    const s = scripted({ arabic: 'شروط الصلاة', english: 'conditions of prayer' });
    await expect(new ResourceFinder({ ...deps(s.llm), youtube: quota, web: none.a }).run(input)).rejects.toMatchObject({ code: 'quota_exceeded' });
  });
});
