import type { LLMAdapter } from '../adapters/openrouter';
import type { LearningStyle } from '@muaeen/shared';
import type { AgentName } from './agent';
import { packPlan } from './stubPlan';

/**
 * STUB models for development without API keys (USE_STUB_AGENTS=true).
 * Each returns fixed, valid output for its agent, clearly marked as test data,
 * so a processing run can be exercised end to end. The output still goes
 * through BaseAgent and the Content Integrity Guard like real output.
 * An agent listed in STUB_AGENTS_FAIL always answers with invalid output.
 */
const mark = { ar: '(بيانات تجريبية)', en: '(test data)' };
const t = (lang: 'ar' | 'en', text: string) => ({ type: 'text', lang, text });

function topicOf(prompt: string): string {
  return /^Topic: (.+)$/mu.exec(prompt)?.[1]?.split('. Depth')[0] ?? 'topic';
}

const builders: Partial<Record<AgentName, (prompt: string) => unknown>> = {
  structure_extractor(prompt) {
    const known = new Map([...prompt.matchAll(/^(t\d+): (.+?)(?: \(in t\d+\))?$/gmu)].map((m) => [m[2]!, m[1]!]));
    const lines = [...prompt.matchAll(/^(c\d+) \((.+), ([a-z]+ [\d.:-]+)\)(?: \[now in (t\d+)\])?: /gmu)].map((m) => ({ id: m[1]!, file: m[2]!, now: m[4] ?? null }));
    const files = [...new Set(lines.map((l) => l.file))];
    const topics: unknown[] = [];
    files.forEach((file, i) => {
      const chapterKey = known.get(file) ?? `new:c${i}`;
      topics.push({ key: chapterKey, title: file, parentKey: null, estimatedMinutes: 0, chunks: [] });
      const chunks = lines.filter((l) => l.file === file);
      for (let j = 0; j < chunks.length; j += 2) {
        const pair = chunks.slice(j, j + 2);
        const title = `${file} — ${chunks[0]!.id}-${j / 2 + 1}`;
        topics.push({ key: pair[0]!.now ?? known.get(title) ?? `new:t${i}-${j}`, title, parentKey: chapterKey, estimatedMinutes: 20 + 10 * pair.length, chunks: pair.map((c) => c.id) });
      }
    });
    // A topic key may appear only once (two pairs that were in the same topic last time).
    const seen = new Set<string>();
    return { topics: (topics as Array<{ key: string }>).map((t, k) => (seen.has(t.key) ? { ...t, key: `new:d${k}` } : (seen.add(t.key), t))) };
  },
  summariser(prompt) {
    const topic = topicOf(prompt);
    return {
      summarySimplifiedAr: [t('ar', `ملخص مبسط لموضوع «${topic}». ${mark.ar}`), { type: 'verse_ref', surah: 1, ayahFrom: 2, ayahTo: 2 }],
      summaryEn: [t('en', `A short summary of "${topic}". ${mark.en}`)],
      keyConcepts: [{ term: 'الفقه', simplifiedAr: [t('ar', `فهم الأحكام الشرعية العملية. ${mark.ar}`)], en: [t('en', `Understanding practical rulings. ${mark.en}`)] }],
    };
  },
  terminology(prompt) {
    // Words that really occur in the material and are not in the glossary yet, so the agent's checks keep them.
    const known = new Set((/^Terms already in this course's glossary \(do not repeat them\): (.*)$/mu.exec(prompt)?.[1] ?? '').split('، ').map((x) => x.trim()));
    const chunks = [...prompt.matchAll(/\[chunk ([0-9a-f-]{36})\]\n([\s\S]*?)(?=\n\n\[chunk |$)/gu)].map((m) => ({ id: m[1]!, text: m[2]! }));
    const used = new Set<string>();
    const terms = chunks.slice(0, 3).flatMap((c) =>
      c.text
        .split(/[\s،:.؛()«»"]+/u)
        .filter((w) => /^\p{Script=Arabic}{5,}$/u.test(w) && !known.has(w) && !used.has(w) && used.add(w))
        .slice(0, 2)
        .map((word) => ({ term: word, simplifiedAr: [t('ar', `شرح مبسط للمصطلح. ${mark.ar}`)], english: [t('en', `A simple explanation. ${mark.en}`)], chunkId: c.id })),
    );
    return { terms };
  },
  study_planner(prompt) {
    const style = /Preferred way to learn: (\w+)\./u.exec(prompt)![1] as LearningStyle;
    const days = [...prompt.matchAll(/^(\d{4}-\d{2}-\d{2}): (\d+)$/gmu)].map((m) => ({ date: m[1]!, minutes: Number(m[2]) }));
    const section = prompt.split('Topics to schedule')[1]!.split('Topics that do not fit')[0]!;
    const toSchedule = [...section.matchAll(/^([0-9a-f-]{36}) \| .* \| (\d+) \| (\w+)$/gmu)].map((m) => ({ id: m[1]!, title: '', minutes: Number(m[2]), priority: m[3] as 'normal' | 'high' }));
    return { sessions: packPlan({ days, toSchedule, unscheduled: [], lastDay: '', requiredMinutes: 0, availableMinutes: 0 }, style) };
  },
  resource_finder(prompt) {
    if (prompt.includes('write two web search queries')) return { arabic: `شرح ${topicOf(prompt).replace(/[^\u0621-\u064A\s]/gu, '').trim() || 'الفقه'}`, english: 'Islamic studies lesson explained' };
    // Ranking: every result is fairly relevant; earlier results a little more.
    const numbers = [...prompt.matchAll(/^(\d+) \| (video|article) \|/gmu)].map((m) => Number(m[1]));
    return { ranked: numbers.map((n) => ({ number: n, relevance: Math.max(0.5, 0.95 - n * 0.03) })) };
  },
  quiz_generator(prompt) {
    const topic = topicOf(prompt);
    const explain = { explanationAr: [t('ar', `شرح مبسط. ${mark.ar}`)], explanationEn: [t('en', `A simple explanation. ${mark.en}`)] };
    return {
      questions: [
        { kind: 'mcq', prompt: [t('ar', `سؤال تجريبي عن «${topic}»؟ ${mark.ar}`)], options: [[t('ar', 'الخيار الأول')], [t('ar', 'الخيار الثاني')], [t('ar', 'الخيار الثالث')]], correctIndex: 0, ...explain },
        { kind: 'short_answer', prompt: [t('ar', `عرّف الموضوع باختصار. ${mark.ar}`)], answer: [t('ar', `إجابة نموذجية قصيرة. ${mark.ar}`)], ...explain },
        { kind: 'flashcard', prompt: [t('ar', 'الفقه')], answer: [t('ar', 'فهم الأحكام الشرعية العملية.')], ...explain },
      ],
    };
  },
  writing_coach(prompt) {
    return { questions: [{ prompt: [t('ar', `اكتب فقرة عن «${topicOf(prompt)}». ${mark.ar}`)], modelAnswer: [t('ar', `إجابة نموذجية تجريبية. ${mark.ar}`)] }] };
  },
};

const chunkIds = (prompt: string) => [...prompt.matchAll(/\[chunk ([0-9a-f-]{36})\]/gu)].map((m) => m[1]!);
const ar = (text: string) => [t('ar', text)];
const en = (text: string) => [t('en', text)];

/** Streamed answers of the on-demand agents, in the marker format the Guard's streaming mode reads. */
const streamBuilders: Partial<Record<AgentName, (prompt: string) => string>> = {
  simplifier(prompt) {
    const [c1] = chunkIds(prompt);
    const cite = c1 ? `[[cite:${c1}]]` : '';
    const passage = /<<<\n([\s\S]*?)\n>>>/u.exec(prompt)?.[1] ?? '';
    const verse = /الحمد لله/u.test(passage) ? '[[verse:1:2]]\n' : '';
    return (
      `[[covered:yes]][[lang:ar]]يشرح هذا النص من مادتك المعنى الوارد فيه بألفاظ سهلة، ويبيّن المصطلحات بحسب استعمالها في المقرر. ${cite}\n${verse}` +
      `وهذا شرح تجريبي يوضح طريقة العرض فقط. ${mark.ar}\n` +
      `[[lang:en]]This passage from your material is explained here in plain words, with its technical terms in the sense the course uses. ${cite}\n` +
      `This is a test explanation that shows the layout only. ${mark.en}`
    );
  },
  tutor(prompt) {
    const ids = chunkIds(prompt);
    if (!ids.length) return '[[covered:no]]';
    const cites = ids.slice(0, 2).map((id) => `[[cite:${id}]]`).join('');
    return (
      `[[covered:yes]][[lang:ar]]تجيب مادتك عن هذا السؤال في المواضع المذكورة أدناه. ${cites}\nهذه إجابة تجريبية توضح طريقة العرض فقط. ${mark.ar}\n` +
      `[[lang:en]]Your material answers this question in the places listed below. ${cites}\nThis is a test answer that shows the layout only. ${mark.en}`
    );
  },
};

/** The Writing Coach's evaluation (JSON), from the student's own answer. */
function evaluation(prompt: string): unknown {
  const answer = /The student's answer:\n<<<\n([\s\S]*?)\n>>>/u.exec(prompt)?.[1] ?? '';
  const word = answer.split(/\s+/u).find((w) => /^\p{Script=Arabic}{3,}$/u.test(w));
  const previous = prompt.includes("The student's previous attempt");
  const explain = { explanationAr: ar(`شرح مبسط. ${mark.ar}`), explanationEn: en(`A simple explanation. ${mark.en}`) };
  return {
    language: {
      summaryAr: ar(`اللغة جيدة في عمومها، مع ملاحظة واحدة. ${mark.ar}`),
      summaryEn: en(`The language is good overall, with one note. ${mark.en}`),
      corrections: word ? [{ kind: 'style', original: word, suggestion: ar(word), ...explain }] : [],
    },
    content: {
      summaryAr: ar(`أصبتَ في الفكرة الأساسية، وفاتتك نقطة من المادة. ${mark.ar}`),
      summaryEn: en(`You have the main idea; one point from the material is missing. ${mark.en}`),
      points: [
        { verdict: 'correct', point: ar('ذكرتَ التعريف.'), ...explain },
        { verdict: 'missing', point: ar('لم تذكر الدليل الوارد في المادة.'), ...explain },
      ],
    },
    improvement: previous ? { summaryAr: ar(`تحسّنت الإجابة عن المحاولة السابقة. ${mark.ar}`), summaryEn: en(`The answer improved since the previous attempt. ${mark.en}`) } : null,
  };
}

export function stubLlm(agent: AgentName, alwaysFail = false): LLMAdapter {
  return {
    async complete(prompt) {
      await new Promise((r) => setTimeout(r, 300 + Math.random() * 500)); // a little latency, so parallel runs are visible
      if (alwaysFail) return '{"stub": "this agent is set to fail (STUB_AGENTS_FAIL)"}';
      if (agent === 'writing_coach' && prompt.includes("give feedback on a student's written answer")) return JSON.stringify(evaluation(prompt));
      return JSON.stringify(builders[agent]!(prompt));
    },
    async *stream(prompt) {
      const text = alwaysFail ? 'not the expected format' : (streamBuilders[agent]?.(prompt) ?? '[[covered:no]]');
      // Small pieces with a little delay, like a model streaming.
      for (let i = 0; i < text.length; i += 16) {
        await new Promise((r) => setTimeout(r, 20));
        yield text.slice(i, i + 16);
      }
    },
    async embed() {
      return [];
    },
  };
}

/**
 * STUB ruling classifier (USE_STUB_AGENTS only): every unclear question is
 * "not a ruling". The Guard's own rules still catch personal ruling requests.
 */
export const stubClassifier: LLMAdapter = {
  async complete() {
    return '{"ruling": false}';
  },
  async *stream() {},
  async embed() {
    return [];
  },
};
