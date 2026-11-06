import { QuotaExceededError, ServiceUnavailableError, withRetries } from './errors';
import { createRateLimiter, type RateLimiter } from './rateLimit';

/**
 * Search adapters for the Resource Finder (Arch §7; FR-64, FR-65): YouTube
 * Data API v3 for videos and Tavily for written references. Timeouts, retries
 * of temporary failures and quota errors are handled here (NFR-27, CON-6).
 * Keys stay on the server (NFR-17).
 */
export type SearchLanguage = 'ar' | 'en';

export interface SearchResult {
  kind: 'video' | 'article';
  title: string;
  url: string;
  snippet: string;
  /** The language of the result itself (from its title and text), FR-64. */
  language: SearchLanguage;
  provider: 'youtube' | 'tavily';
}

export interface SearchAdapter {
  search(query: string, language: SearchLanguage): Promise<SearchResult[]>;
}

interface Options {
  apiKey: string;
  baseUrl: string;
  /** Requests started per minute at most (Arch §14; YOUTUBE_/TAVILY_REQUESTS_PER_MINUTE). */
  requestsPerMinute: number;
  timeoutMs?: number;
  maxResults?: number;
}

/** After a quota error, no further request is sent for this long (the limit will not have reset sooner). */
const QUOTA_PAUSE_MS = 60 * 60_000;

/** Arabic if at least a third of its letters are Arabic; otherwise the language that was searched for, if that was English. */
export function languageOf(text: string, searched: SearchLanguage): SearchLanguage {
  const arabic = (text.match(/[؀-ۿ]/gu) ?? []).length;
  const latin = (text.match(/[A-Za-z]/gu) ?? []).length;
  if (arabic + latin === 0) return searched;
  return arabic / (arabic + latin) >= 1 / 3 ? 'ar' : 'en';
}

function decodeEntities(s: string): string {
  return s
    .replace(/&quot;/gu, '"')
    .replace(/&#39;/gu, "'")
    .replace(/&amp;/gu, '&')
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>');
}

async function request(service: string, limiter: RateLimiter, url: string, init: RequestInit, timeoutMs: number): Promise<{ status: number; text: string }> {
  try {
    const res = await limiter.run(() => fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) }));
    return { status: res.status, text: await res.text() };
  } catch (err) {
    throw new ServiceUnavailableError(service, `request failed: ${(err as Error).message}`, true, { cause: err });
  }
}

function parse<T>(service: string, text: string): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ServiceUnavailableError(service, 'response was not JSON');
  }
}

/** YouTube Data API v3 search.list — 100 quota units per call; one call per language per topic. */
export function createYouTubeAdapter({ apiKey, baseUrl, requestsPerMinute, timeoutMs = 15_000, maxResults = 8 }: Options): SearchAdapter {
  const limiter = createRateLimiter(requestsPerMinute);
  let pausedUntil = 0;
  return {
    async search(query, language) {
      if (Date.now() < pausedUntil) throw new QuotaExceededError('youtube', 'the daily search quota is used up');
      const params = new URLSearchParams({ part: 'snippet', type: 'video', maxResults: String(maxResults), q: query, relevanceLanguage: language, safeSearch: 'strict', key: apiKey });
      const res = await withRetries(async () => {
        const r = await request('youtube', limiter, `${baseUrl}/search?${params}`, { method: 'GET' }, timeoutMs);
        if (r.status === 200) return r;
        const reasons = parse<{ error?: { errors?: Array<{ reason?: string }> } }>('youtube', r.text).error?.errors?.map((e) => e.reason) ?? [];
        if (r.status === 403 && reasons.some((x) => x === 'quotaExceeded' || x === 'dailyLimitExceeded')) {
          pausedUntil = Date.now() + QUOTA_PAUSE_MS;
          throw new QuotaExceededError('youtube', 'the daily search quota is used up');
        }
        const retryable = r.status === 429 || r.status >= 500 || reasons.includes('rateLimitExceeded') || reasons.includes('userRateLimitExceeded');
        throw new ServiceUnavailableError('youtube', `HTTP ${r.status}: ${r.text.slice(0, 200)}`, retryable);
      });
      const body = parse<{ items?: Array<{ id?: { videoId?: string }; snippet?: { title?: string; description?: string } }> }>('youtube', res.text);
      return (body.items ?? [])
        .filter((i) => i.id?.videoId && i.snippet?.title)
        .map((i) => {
          const title = decodeEntities(i.snippet!.title!);
          const snippet = decodeEntities(i.snippet!.description ?? '');
          return { kind: 'video' as const, title, url: `https://www.youtube.com/watch?v=${i.id!.videoId!}`, snippet, language: languageOf(title, language), provider: 'youtube' as const };
        });
    },
  };
}

/** Tavily search — written references. 432/433 = plan limit reached; 429 = too many requests (temporary). */
export function createTavilyAdapter({ apiKey, baseUrl, requestsPerMinute, timeoutMs = 20_000, maxResults = 6 }: Options): SearchAdapter {
  const limiter = createRateLimiter(requestsPerMinute);
  let pausedUntil = 0;
  return {
    async search(query, language) {
      if (Date.now() < pausedUntil) throw new QuotaExceededError('tavily', 'the search plan limit is reached');
      const res = await withRetries(async () => {
        const r = await request(
          'tavily',
          limiter,
          `${baseUrl}/search`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ query, search_depth: 'basic', max_results: maxResults, include_answer: false }),
          },
          timeoutMs,
        );
        if (r.status === 200) return r;
        if (r.status === 432 || r.status === 433) {
          pausedUntil = Date.now() + QUOTA_PAUSE_MS;
          throw new QuotaExceededError('tavily', 'the search plan limit is reached');
        }
        throw new ServiceUnavailableError('tavily', `HTTP ${r.status}: ${r.text.slice(0, 200)}`, r.status === 429 || r.status >= 500);
      });
      const body = parse<{ results?: Array<{ title?: string; url?: string; content?: string }> }>('tavily', res.text);
      return (body.results ?? [])
        .filter((x) => x.title && x.url && /^https?:\/\//u.test(x.url))
        .map((x) => ({
          kind: 'article' as const,
          title: x.title!,
          url: x.url!,
          snippet: (x.content ?? '').slice(0, 400),
          language: languageOf(`${x.title!} ${x.content ?? ''}`, language),
          provider: 'tavily' as const,
        }));
    },
  };
}
