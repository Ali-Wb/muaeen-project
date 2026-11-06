import { createRequire } from 'node:module';
import type { StudyEnvironment, TopicDetail } from '@muaeen/shared';
import { loadConfigOrExit } from '../config';

/**
 * npm run measure:performance -- <app url> <email> <password> <workspace id> [runs]
 *
 * Times the response-time requirements against a RUNNING app (the API serving
 * the built client), as a student would meet them:
 *  - NFR-1  the study environment and the plan become usable (browser: the topic text is on screen);
 *  - NFR-5  a glossary term's explanation appears after a tap (browser);
 *  - NFR-4  the explanation of a passage of up to 300 words starts to appear (first checked part);
 *  - NFR-7  the first words of a tutor answer appear (first checked part, or the fixed reply).
 * NFR-2 and NFR-3 are measured by `measure:transcription` and the live
 * walkthrough, NFR-6 by `measure:processing`. Each step reports the median and
 * the slowest of `runs` attempts. AI answers count against the student's rate
 * limit (D35); keep `runs` at 5 or less, or raise STUDENT_AI_PER_MINUTE.
 *
 * The browser steps use Playwright when it is installed (`npx playwright install chromium`);
 * without it they are skipped and said so.
 */
const config = loadConfigOrExit('measure');
const [base, email, password, workspaceId, runsArg] = process.argv.slice(2);
if (!base || !email || !password || !workspaceId) {
  console.error('usage: npm run measure:performance -- <app url> <email> <password> <workspace id> [runs]');
  process.exit(1);
}
const runs = Math.max(1, Number(runsArg ?? 5));
const app = base.replace(/\/$/u, '');

// ---------------------------------------------------------------- helpers

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const fmt = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
const results: Array<{ id: string; what: string; limitMs: number; times: number[] | null; note?: string }> = [];

async function signIn(): Promise<{ accessToken: string; session: unknown }> {
  const r = await fetch(`${config.supabase.url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: config.supabase.anonKey, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!r.ok) throw new Error(`sign-in failed: HTTP ${r.status}`);
  const session = (await r.json()) as { access_token: string };
  return { accessToken: session.access_token, session };
}

/** Milliseconds from sending the request to the first `part` (or the `end` of a fixed reply) of an SSE answer. */
async function firstPart(token: string, path: string, body: unknown): Promise<{ ms: number; kind: string }> {
  const t0 = performance.now();
  const r = await fetch(`${app}/api${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'text/event-stream', 'x-time-zone': 'Asia/Riyadh' },
    body: JSON.stringify(body),
  });
  if (!r.ok || !r.body) throw new Error(`${path}: HTTP ${r.status} ${await r.text()}`);
  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`${path}: the stream ended without an answer`);
    buffer += decoder.decode(value, { stream: true });
    const m = /event: (part|end|error)\n/u.exec(buffer);
    if (m) {
      const ms = performance.now() - t0;
      await reader.cancel();
      return { ms, kind: m[1]! };
    }
  }
}

async function get<T>(token: string, path: string): Promise<T> {
  const r = await fetch(`${app}/api${path}`, { headers: { authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return (await r.json()) as T;
}

// ---------------------------------------------------------------- API steps (NFR-4, NFR-7)

const { accessToken, session } = await signIn();
const study = await get<StudyEnvironment>(accessToken, `/workspaces/${workspaceId}/study`);
const firstTopic = study.topics.find((t) => t.hasContent)?.id;
if (!firstTopic) throw new Error('the course has no built topic; build it first');
const topic = await get<TopicDetail>(accessToken, `/topics/${firstTopic}`);
const chunks = topic.sources.flatMap((s) => s.chunks).filter((c) => c.content.trim().length > 40);
if (!chunks.length) throw new Error('the first topic has no text to explain');

// A random span of a random chunk each time, so the explanation cache (FR-63) is rarely what is timed;
// a cached passage is answered at once and reported separately.
const allWords = chunks.map((c) => ({ id: c.id, words: c.content.split(/\s+/u).filter(Boolean) }));
const explainTimes: number[] = [];
let explained = 0;
let cachedHits = 0;
for (let i = 0; i < runs; i++) {
  const c = allWords[Math.floor(Math.random() * allWords.length)]!;
  const length = Math.min(c.words.length, 20 + Math.floor(Math.random() * 281));
  const from = Math.floor(Math.random() * Math.max(1, c.words.length - length + 1));
  const passage = c.words.slice(from, from + length).join(' ');
  const r = await firstPart(accessToken, `/workspaces/${workspaceId}/explain`, { passage, topicId: firstTopic, chunkId: c.id });
  if (r.kind === 'part') {
    explainTimes.push(r.ms);
    explained += 1;
  } else if (r.kind === 'end') cachedHits += 1;
}
results.push({ id: 'NFR-4', what: 'explanation of a passage (≤ 300 words) starts to appear', limitMs: 5000, times: explainTimes.length ? explainTimes : null, note: `${explained} new explanations timed; ${cachedHits} passages were already explained (cache)` });

// Questions about the topic's own words, so they are answered from the material rather than refused.
const topicWords = chunks[0]!.content.split(/\s+/u).filter((w) => w.length > 3).slice(0, 12);
const questions = [0, 3, 6, 9, 2].map((k) => `ما معنى ${topicWords.slice(k, k + 3).join(' ')} في المادة؟`);
const chatTimes: number[] = [];
let answered = 0;
for (let i = 0; i < runs; i++) {
  const r = await firstPart(accessToken, `/workspaces/${workspaceId}/chat`, { question: questions[i % questions.length], topicId: firstTopic });
  chatTimes.push(r.ms);
  if (r.kind === 'part') answered += 1;
}
results.push({ id: 'NFR-7', what: 'first words of a tutor answer appear', limitMs: 4000, times: chatTimes, note: `${answered} of ${runs} were answers from the material (others: fixed replies)` });

// ---------------------------------------------------------------- browser steps (NFR-1, NFR-5)

interface Page {
  goto(url: string): Promise<unknown>;
  waitForSelector(selector: string, options?: { timeout?: number }): Promise<unknown>;
  click(selector: string): Promise<void>;
  evaluate<R, A>(fn: (arg: A) => R, arg: A): Promise<R>;
}
interface Browser {
  newContext(options: { viewport: { width: number; height: number } }): Promise<{ newPage(): Promise<Page>; close(): Promise<void> }>;
  close(): Promise<void>;
}
/** Playwright is optional, not a dependency of the app: found wherever Node finds globally installed packages. */
function loadChromium(): { launch(): Promise<Browser> } | null {
  try {
    return (createRequire(import.meta.url)('playwright') as { chromium: { launch(): Promise<Browser> } }).chromium;
  } catch {
    return null; // reported in the table as skipped
  }
}
const chromium = loadChromium();

if (chromium) {
  const browser = await chromium.launch();
  const storageKey = `sb-${new URL(config.supabase.url).hostname.split('.')[0]}-auth-token`;
  const pageTimes: number[] = [];
  const planTimes: number[] = [];
  const termTimes: number[] = [];
  for (let i = 0; i < runs; i++) {
    // A fresh browser each time: nothing cached, as on a first visit.
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const page = await context.newPage();
    await page.goto(`${app}/sign-in`);
    await page.evaluate(([key, value]: [string, string]) => localStorage.setItem(key, value), [storageKey, JSON.stringify(session)] as [string, string]);
    let t0 = performance.now();
    await page.goto(`${app}/workspaces/${workspaceId}`);
    await page.waitForSelector('.source-text, .topic-title', { timeout: 15000 });
    pageTimes.push(performance.now() - t0);
    if (i === 0) {
      // NFR-5: the glossary is loaded with the topic; a tap shows the term at once.
      for (let j = 0; j < runs; j++) {
        const t = performance.now();
        await page.click(`.term >> nth=${j}`);
        await page.waitForSelector('.term-popover', { timeout: 5000 });
        termTimes.push(performance.now() - t);
        await page.click('.topic-title');
      }
    }
    t0 = performance.now();
    await page.goto(`${app}/workspaces/${workspaceId}/plan`);
    await page.waitForSelector('.plan-view-title', { timeout: 15000 });
    planTimes.push(performance.now() - t0);
    await context.close();
  }
  await browser.close();
  results.unshift(
    { id: 'NFR-1', what: 'study environment usable (topic text on screen, cold browser)', limitMs: 3000, times: pageTimes },
    { id: 'NFR-1', what: 'plan page usable (cold browser, after the study page)', limitMs: 3000, times: planTimes },
    { id: 'NFR-5', what: 'term explanation shown after a tap', limitMs: 1000, times: termTimes },
  );
} else {
  results.unshift({ id: 'NFR-1, NFR-5', what: 'browser steps', limitMs: 0, times: null, note: 'skipped: Playwright is not installed' });
}

// ---------------------------------------------------------------- report

console.log(`\nMu'een response times — ${app}, course ${workspaceId}, ${runs} runs each\n`);
console.log('| Requirement | What | Limit | Median | Slowest | Met | Note |');
console.log('|---|---|---|---|---|---|---|');
for (const r of results) {
  if (!r.times) {
    console.log(`| ${r.id} | ${r.what} | — | — | — | — | ${r.note} |`);
    continue;
  }
  const slowest = Math.max(...r.times);
  console.log(`| ${r.id} | ${r.what} | ${fmt(r.limitMs)} | ${fmt(median(r.times))} | ${fmt(slowest)} | ${slowest <= r.limitMs ? 'yes' : 'NO'} | ${r.note ?? ''} |`);
}
