import { z } from 'zod';
import type { SearchAdapter, SearchLanguage, SearchResult } from '../adapters/search';
import { SchemaViolation } from '../guard/contentIntegrityGuard';
import { AgentFailed, BaseAgent, type Agent, type AgentInput, type AgentResult, type BaseAgentDeps } from './agent';

/**
 * Resource Finder (Arch §5.3; FR-64, FR-65). For one topic it writes a search
 * query in Arabic and one in English from the topic's title and key concepts
 * (taken from its material), searches YouTube for videos and Tavily for written
 * references in both languages (one search per language per service, CON-6),
 * and asks the model to rank the results by relevance to the topic. The model
 * only scores results by number: titles, links and languages come from the
 * search services, so no link is ever invented.
 */
export interface ResourceInput {
  title: string;
  /** Key concepts already known for the topic (from its summary), if any. */
  keyConcepts: string[];
  /** The beginning of the topic's material, to write precise queries. */
  excerpt: string;
}

export interface FoundResource {
  kind: 'video' | 'article';
  title: string;
  url: string;
  language: SearchLanguage;
  relevance: number;
  provider: 'youtube' | 'tavily';
}

export const resourcesSchema = z.strictObject({
  resources: z.array(
    z.strictObject({
      kind: z.enum(['video', 'article']),
      title: z.string().min(1),
      url: z.url(),
      language: z.enum(['ar', 'en']),
      relevance: z.number().min(0).max(1),
      provider: z.enum(['youtube', 'tavily']),
    }),
  ),
});

// ---- step 1: the queries

const queriesSchema = z.strictObject({
  arabic: z.string().trim().min(2).max(120),
  english: z.string().trim().min(2).max(120),
});

class ResourceQueryWriter extends BaseAgent<ResourceInput, z.infer<typeof queriesSchema>> {
  protected readonly name = 'resource_finder' as const;
  protected readonly mode = 'batch' as const;
  protected readonly template = { name: 'resource_finder/queries', version: 1 };
  protected readonly schema = queriesSchema;
  protected promptVariables({ data }: AgentInput<ResourceInput>) {
    return { topic: data.title, keyConcepts: data.keyConcepts.join('، ') || '(not known yet)', excerpt: data.excerpt };
  }
  protected override validate(raw: string, input: AgentInput<ResourceInput>) {
    const out = super.validate(raw, input);
    if (!/[ء-ي]/u.test(out.arabic)) throw new SchemaViolation('the "arabic" query must be written in Arabic');
    if (/[ء-ي]/u.test(out.english) || !/[A-Za-z]/u.test(out.english)) throw new SchemaViolation('the "english" query must be written in English letters only');
    return out;
  }
}

// ---- step 2: the ranking

interface RankInput {
  title: string;
  results: SearchResult[];
}

const rankingSchema = z.strictObject({
  ranked: z.array(z.strictObject({ number: z.int().min(1), relevance: z.number().min(0).max(1) })),
});

class ResourceRanker extends BaseAgent<RankInput, z.infer<typeof rankingSchema>> {
  protected readonly name = 'resource_finder' as const;
  protected readonly mode = 'batch' as const;
  protected readonly template = { name: 'resource_finder', version: 2 };
  protected readonly schema = rankingSchema;
  protected promptVariables({ data }: AgentInput<RankInput>) {
    return {
      topic: data.title,
      results: data.results.map((r, i) => `${i + 1} | ${r.kind} | ${r.language} | ${r.title} | ${r.snippet.replace(/\s+/gu, ' ').slice(0, 200)}`).join('\n'),
    };
  }
  protected override validate(raw: string, input: AgentInput<RankInput>) {
    const out = super.validate(raw, input);
    const bad = out.ranked.filter((r) => r.number > input.data.results.length);
    if (bad.length) throw new SchemaViolation(`result numbers ${bad.map((b) => b.number).join(', ')} do not exist; use 1 to ${input.data.results.length}`);
    return out;
  }
}

/** At most this many per kind and language are kept (FR-64: both languages, videos and written references). */
export const KEEP_PER_GROUP = 3;
/** Results the model scores below this are not recommended. */
export const MIN_RELEVANCE = 0.4;

export interface ResourceFinderDeps extends BaseAgentDeps {
  youtube: SearchAdapter;
  web: SearchAdapter;
}

export class ResourceFinder implements Agent<ResourceInput, z.infer<typeof resourcesSchema>> {
  private readonly queries: ResourceQueryWriter;
  private readonly ranker: ResourceRanker;

  constructor(private readonly deps: ResourceFinderDeps) {
    this.queries = new ResourceQueryWriter(deps);
    this.ranker = new ResourceRanker(deps);
  }

  getName() {
    return 'resource_finder' as const;
  }

  getMode() {
    return 'batch' as const;
  }

  async run(input: AgentInput<ResourceInput>): Promise<AgentResult<z.infer<typeof resourcesSchema>>> {
    const q = await this.queries.run(input);
    if (q.status !== 'ok') throw new AgentFailed('resource_finder', `queries: guard returned ${q.status}`, q.attempts);

    // One search per language per service (CON-6: the YouTube quota). A quota error stops the topic.
    const searches = await Promise.all([
      this.deps.youtube.search(q.output.arabic, 'ar'),
      this.deps.youtube.search(q.output.english, 'en'),
      this.deps.web.search(q.output.arabic, 'ar'),
      this.deps.web.search(q.output.english, 'en'),
    ]);
    const seen = new Set<string>();
    const results = searches.flat().filter((r) => !seen.has(r.url) && seen.add(r.url));
    const base = { agent: 'resource_finder' as const, model: q.model, promptVersion: q.promptVersion };
    if (!results.length) return { ...q, ...base, output: { resources: [] } };

    const ranked = await this.ranker.run({ data: { title: input.data.title, results }, context: input.context });
    if (ranked.status !== 'ok') throw new AgentFailed('resource_finder', `ranking: guard returned ${ranked.status}`, ranked.attempts);

    const score = new Map<number, number>();
    for (const r of ranked.output.ranked) score.set(r.number - 1, Math.max(score.get(r.number - 1) ?? 0, r.relevance));
    const scored = results
      .map((r, i) => ({ ...r, relevance: score.get(i) ?? 0 }))
      .filter((r) => r.relevance >= MIN_RELEVANCE)
      .sort((a, b) => b.relevance - a.relevance);
    const kept: FoundResource[] = [];
    const count = new Map<string, number>();
    for (const r of scored) {
      const group = `${r.kind}:${r.language}`;
      if ((count.get(group) ?? 0) >= KEEP_PER_GROUP) continue;
      count.set(group, (count.get(group) ?? 0) + 1);
      kept.push({ kind: r.kind, title: r.title, url: r.url, language: r.language, relevance: r.relevance, provider: r.provider });
    }
    return { ...ranked, agent: 'resource_finder', attempts: Math.max(q.attempts, ranked.attempts), output: { resources: kept } };
  }
}
