import type { LLMAdapter } from '../adapters/openrouter';
import type { AgentName } from './agent';

/**
 * STUB models for Phase 3 (until the real agents are connected in Phase 4).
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
function chunkIdsOf(prompt: string): string[] {
  return [...prompt.matchAll(/\[chunk ([0-9a-f-]{36})\]/gu)].map((m) => m[1]!);
}

const builders: Partial<Record<AgentName, (prompt: string) => unknown>> = {
  structure_extractor(prompt) {
    const existing = new Map([...prompt.matchAll(/^([0-9a-f-]{36}): (.+?)(?: \(in [0-9a-f-]{36}\))?$/gmu)].map((m) => [m[2]!, m[1]!]));
    const lines = [...prompt.matchAll(/^chunk ([0-9a-f-]{36}) \((.+), ([a-z]+ [\d-]+)\): /gmu)].map((m) => ({ id: m[1]!, file: m[2]! }));
    const files = [...new Set(lines.map((l) => l.file))];
    const topics: unknown[] = [];
    files.forEach((file, i) => {
      const chapterTitle = `${file}`;
      const chapterKey = existing.get(chapterTitle) ?? `new:c${i}`;
      topics.push({ key: chapterKey, title: chapterTitle, parentKey: null, estimatedMinutes: 10, chunkIds: [] });
      const chunks = lines.filter((l) => l.file === file);
      for (let j = 0; j < chunks.length; j += 2) {
        const title = `${file} — ${j / 2 + 1}`;
        topics.push({ key: existing.get(title) ?? `new:t${i}-${j}`, title, parentKey: chapterKey, estimatedMinutes: 30, chunkIds: chunks.slice(j, j + 2).map((c) => c.id) });
      }
    });
    return { topics };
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
    const chunk = chunkIdsOf(prompt)[0] ?? '';
    return { terms: [{ term: `مصطلح ${topicOf(prompt).slice(-6)}`, simplifiedAr: [t('ar', `شرح مبسط للمصطلح. ${mark.ar}`)], english: [t('en', `A simple explanation. ${mark.en}`)], chunkId: chunk }] };
  },
  study_planner(prompt) {
    const today = /^Today: (\d{4}-\d{2}-\d{2})/mu.exec(prompt)![1]!;
    const exam = /Exam date: (\d{4}-\d{2}-\d{2})/u.exec(prompt)?.[1];
    const hours = JSON.parse(/^Hours available per weekday: (\{.*\})$/mu.exec(prompt)![1]!) as Record<string, number>;
    const topics = [...prompt.matchAll(/^([0-9a-f-]{36}) \| .* \| (\d+) \| (\w+)$/gmu)].filter((m) => m[3] !== 'excluded').map((m) => ({ id: m[1]!, minutes: Number(m[2]) }));
    const keys = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    const sessions: unknown[] = [];
    const day = new Date(`${today}T00:00:00Z`);
    const last = exam ?? new Date(day.getTime() + 27 * 864e5).toISOString().slice(0, 10);
    let i = 0;
    while (i < topics.length && day.toISOString().slice(0, 10) <= last) {
      let free = Math.floor((hours[keys[day.getUTCDay()]!] ?? 0) * 60);
      while (i < topics.length && free >= 5) {
        const minutes = Math.min(free, topics[i]!.minutes);
        const reading = Math.floor(minutes / 2);
        sessions.push({ date: day.toISOString().slice(0, 10), minutes, topicIds: [topics[i]!.id], activities: { reading, video: 0, practice: minutes - reading } });
        free -= minutes;
        i++;
      }
      day.setUTCDate(day.getUTCDate() + 1);
    }
    return { sessions };
  },
  resource_finder() {
    // The stub invents no links; the real agent searches YouTube and Tavily (Phase 4).
    return { resources: [] };
  },
  quiz_generator(prompt) {
    const topic = topicOf(prompt);
    return {
      questions: [
        {
          kind: 'mcq',
          prompt: [t('ar', `سؤال تجريبي عن «${topic}»؟ ${mark.ar}`)],
          options: [[t('ar', 'الخيار الأول')], [t('ar', 'الخيار الثاني')], [t('ar', 'الخيار الثالث')]],
          correctIndex: 0,
          explanationAr: [t('ar', `شرح مبسط. ${mark.ar}`)],
          explanationEn: [t('en', `A simple explanation. ${mark.en}`)],
        },
        { kind: 'flashcard', prompt: [t('ar', 'الفقه')], answer: [t('ar', 'فهم الأحكام الشرعية العملية.')], explanationAr: [t('ar', mark.ar)], explanationEn: [t('en', mark.en)] },
      ],
    };
  },
  writing_coach(prompt) {
    return { questions: [{ prompt: [t('ar', `اكتب فقرة عن «${topicOf(prompt)}». ${mark.ar}`)], modelAnswer: [t('ar', `إجابة نموذجية تجريبية. ${mark.ar}`)] }] };
  },
};

export function stubLlm(agent: AgentName, alwaysFail = false): LLMAdapter {
  return {
    async complete(prompt) {
      await new Promise((r) => setTimeout(r, 300 + Math.random() * 500)); // a little latency, so parallel runs are visible
      if (alwaysFail) return '{"stub": "this agent is set to fail (STUB_AGENTS_FAIL)"}';
      return JSON.stringify(builders[agent]!(prompt));
    },
    async *stream() {},
    async embed() {
      return [];
    },
  };
}
