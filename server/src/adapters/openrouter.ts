import { QuotaExceededError, ServiceUnavailableError, withRetries } from './errors';
import { createRateLimiter } from './rateLimit';

/**
 * LLM adapter (UML Figure 6: LLMAdapter / OpenRouterAdapter; Arch §7).
 * The model is always passed in from configuration (NFR-32). Timeouts, retries
 * and provider errors are handled here and surface as ServiceUnavailableError
 * (NFR-27). The API key never leaves the server (NFR-17).
 */
export const EMBEDDING_DIMENSIONS = 1536; // UML: Chunk.embedding Vector(1536)

export interface ImageInput {
  data: Buffer;
  mimeType: string;
}

export interface CompleteOptions {
  images?: ImageInput[];
  maxTokens?: number;
  /** Ask the model for a JSON object (structured agents). */
  json?: boolean;
  /**
   * The exact JSON format the reply must follow (structured outputs). Models
   * that support it cannot leave a required field out; others ignore it and
   * answer as with `json`. Implies `json`.
   */
  jsonSchema?: { name: string; schema: Record<string, unknown> };
}

/** UML Figure 6: «interface» LLMAdapter. */
export interface LLMAdapter {
  /** A single completion (structured agents, OCR). */
  complete(prompt: string, model: string, options?: CompleteOptions): Promise<string>;
  /** The completion as it is generated, piece by piece (on-demand agents, FR-69). */
  stream(prompt: string, model: string, options?: { maxTokens?: number; signal?: AbortSignal }): AsyncIterable<string>;
  /** One embedding per input, in order, each of EMBEDDING_DIMENSIONS numbers. */
  embed(inputs: string[], model: string): Promise<number[][]>;
}

interface Options {
  apiKey: string;
  baseUrl: string;
  /** Requests started per minute at most (Arch §14; OPENROUTER_REQUESTS_PER_MINUTE). */
  requestsPerMinute: number;
  timeoutMs?: number;
}

const EMBED_BATCH = 64;

/**
 * Every agent asks for a direct answer (JSON or streamed text), so models that
 * think before answering are told not to (DECISIONS.md D4). Without this, the
 * free NVIDIA models spend the whole token budget thinking and return no text.
 */
const NO_REASONING = { enabled: false } as const;

/** Some models (e.g. google/gemini-3.8-flash) refuse to answer without reasoning: HTTP 400 "Reasoning is mandatory". */
const isReasoningMandatory = (text: string) => /reasoning is mandatory/iu.test(text);

/**
 * 402: the account has no credit. 429 "free-models-per-day": an account without
 * credit may make 50 requests a day to free models. Neither gets better by
 * retrying now (NFR-27), unlike an ordinary 429.
 */
const isQuotaExhausted = (status: number, body: string) => status === 402 || (status === 429 && body.includes('free-models-per-day'));

/** UML Figure 6: OpenRouterAdapter implements «interface» LLMAdapter (NFR-32). */
export class OpenRouterAdapter implements LLMAdapter {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly limiter: ReturnType<typeof createRateLimiter>;
  /** Models that refused NO_REASONING; they are asked again, and from then on, without it. */
  private readonly mustReason = new Set<string>();
  /** Models whose provider refused a JSON schema; they get plain JSON mode from then on. */
  private readonly noSchema = new Set<string>();

  constructor({ apiKey, baseUrl, requestsPerMinute, timeoutMs = 60_000 }: Options) {
    this.apiKey = apiKey;
    this.baseUrl = baseUrl;
    this.timeoutMs = timeoutMs;
    this.limiter = createRateLimiter(requestsPerMinute);
  }

  private reasoningFor(model: string) {
    return this.mustReason.has(model) ? {} : { reasoning: NO_REASONING };
  }
  private async post<T>(path: string, body: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.limiter.run(() => fetch(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'X-Title': "Mu'een",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      }));
    } catch (err) {
      throw new ServiceUnavailableError('openrouter', `request failed: ${(err as Error).message}`, true, { cause: err });
    }
    const text = await res.text();
    // 402: the OpenRouter account has no credit left. Retrying cannot help, and the
    // student must not be told to "try again in a few minutes" (NFR-27).
    if (isQuotaExhausted(res.status, text)) throw new QuotaExceededError('openrouter', `the AI credit or daily free-model limit is used up: ${text.slice(0, 200)}`);
    if (!res.ok) {
      // 408/429/5xx are temporary; 400/401/402/403/404 will not get better by retrying.
      const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
      throw new ServiceUnavailableError('openrouter', `HTTP ${res.status}: ${text.slice(0, 300)}`, retryable);
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ServiceUnavailableError('openrouter', 'response was not JSON');
    }
  }

    async embed(inputs: string[], model: string): Promise<number[][]> {
      const out: number[][] = [];
      for (let i = 0; i < inputs.length; i += EMBED_BATCH) {
        const batch = inputs.slice(i, i + EMBED_BATCH);
        const body = await withRetries(() =>
          // `dimensions` asks models that can return several sizes (e.g. the free NVIDIA
          // embedders) for exactly the size the database stores (DECISIONS.md D5).
          this.post<{ data?: Array<{ index: number; embedding: number[] }>; error?: { message: string } }>('/embeddings', { model, input: batch, dimensions: EMBEDDING_DIMENSIONS }),
        );
        const data = [...(body.data ?? [])].sort((a, b) => a.index - b.index);
        if (data.length !== batch.length) throw new ServiceUnavailableError('openrouter', `expected ${batch.length} embeddings, got ${data.length}`);
        for (const d of data) {
          if (!Array.isArray(d.embedding) || d.embedding.length !== EMBEDDING_DIMENSIONS) {
            throw new ServiceUnavailableError('openrouter', `embedding has ${d.embedding?.length} dimensions, expected ${EMBEDDING_DIMENSIONS}`, false);
          }
          out.push(d.embedding);
        }
      }
      return out;
    }

    async complete(prompt: string, model: string, { images = [], maxTokens = 4096, json = false, jsonSchema }: CompleteOptions = {}): Promise<string> {
      const content = [
        { type: 'text', text: prompt },
        ...images.map((img) => ({ type: 'image_url', image_url: { url: `data:${img.mimeType};base64,${img.data.toString('base64')}` } })),
      ];
      const request = () =>
        withRetries(() =>
          this.post<{ choices?: Array<{ message?: { content?: string } }> }>('/chat/completions', {
            model,
            max_tokens: maxTokens,
            temperature: 0,
            ...this.reasoningFor(model),
            messages: [{ role: 'user', content }],
            ...(jsonSchema && !this.noSchema.has(model)
              ? { response_format: { type: 'json_schema', json_schema: { name: jsonSchema.name, strict: true, schema: jsonSchema.schema } } }
              : json || jsonSchema
                ? { response_format: { type: 'json_object' } }
                : {}),
          }),
        );
      let body;
      for (let attempt = 0; ; attempt++) {
        try {
          body = await request();
          break;
        } catch (err) {
          if (attempt >= 2 || !(err instanceof ServiceUnavailableError) || err.retryable) throw err;
          if (!this.mustReason.has(model) && isReasoningMandatory(err.message)) this.mustReason.add(model);
          else if (jsonSchema && !this.noSchema.has(model) && /json_schema|response_format|structured/iu.test(err.message)) this.noSchema.add(model);
          else throw err;
        }
      }
      const text = body.choices?.[0]?.message?.content;
      if (typeof text !== 'string') throw new ServiceUnavailableError('openrouter', 'completion had no text');
      return text;
    }

    async *stream(prompt: string, model: string, { maxTokens = 4096, signal }: { maxTokens?: number; signal?: AbortSignal } = {}): AsyncGenerator<string> {
      const open = async () => {
        try {
          return await this.limiter.run(() =>
            fetch(`${this.baseUrl}/chat/completions`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json', 'X-Title': "Mu'een" },
              body: JSON.stringify({ model, max_tokens: maxTokens, temperature: 0, ...this.reasoningFor(model), stream: true, messages: [{ role: 'user', content: prompt }] }),
              signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs),
            }),
          );
        } catch (err) {
          throw new ServiceUnavailableError('openrouter', `request failed: ${(err as Error).message}`, true, { cause: err });
        }
      };
      let res = await open();
      if (!res.ok && res.status === 400 && !this.mustReason.has(model)) {
        const text = await res.text();
        if (!isReasoningMandatory(text)) throw new ServiceUnavailableError('openrouter', `HTTP ${res.status}: ${text.slice(0, 300)}`, false);
        this.mustReason.add(model);
        res = await open();
      }
      if (!res.ok || !res.body) {
        const text = await res.text();
        if (isQuotaExhausted(res.status, text)) throw new QuotaExceededError('openrouter', `the AI credit or daily free-model limit is used up: ${text.slice(0, 200)}`);
        const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
        throw new ServiceUnavailableError('openrouter', `HTTP ${res.status}: ${text.slice(0, 300)}`, retryable);
      }
      // OpenRouter streams Server-Sent Events: "data: {json}" lines, ending with "data: [DONE]".
      const decoder = new TextDecoder();
      let buffer = '';
      for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(part, { stream: true });
        let nl;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') return;
          try {
            const delta = (JSON.parse(data) as { choices?: Array<{ delta?: { content?: string } }> }).choices?.[0]?.delta?.content;
            if (delta) yield delta;
          } catch {
            // a keep-alive or partial line: ignore
          }
        }
      }
    }
}

export function createOpenRouterAdapter(options: Options): LLMAdapter {
  return new OpenRouterAdapter(options);
}
