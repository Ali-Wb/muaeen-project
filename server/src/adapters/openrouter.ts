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

export function createOpenRouterAdapter({ apiKey, baseUrl, requestsPerMinute, timeoutMs = 60_000 }: Options): LLMAdapter {
  const limiter = createRateLimiter(requestsPerMinute);
  async function post<T>(path: string, body: unknown): Promise<T> {
    let res: Response;
    try {
      res = await limiter.run(() => fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'X-Title': "Mu'een",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      }));
    } catch (err) {
      throw new ServiceUnavailableError('openrouter', `request failed: ${(err as Error).message}`, true, { cause: err });
    }
    const text = await res.text();
    // 402: the OpenRouter account has no credit left. Retrying cannot help, and the
    // student must not be told to "try again in a few minutes" (NFR-27).
    if (res.status === 402) throw new QuotaExceededError('openrouter', `the AI credit is used up: ${text.slice(0, 200)}`);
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

  return {
    async embed(inputs, model) {
      const out: number[][] = [];
      for (let i = 0; i < inputs.length; i += EMBED_BATCH) {
        const batch = inputs.slice(i, i + EMBED_BATCH);
        const body = await withRetries(() =>
          // `dimensions` asks models that can return several sizes (e.g. the free NVIDIA
          // embedders) for exactly the size the database stores (DECISIONS.md D5).
          post<{ data?: Array<{ index: number; embedding: number[] }>; error?: { message: string } }>('/embeddings', { model, input: batch, dimensions: EMBEDDING_DIMENSIONS }),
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
    },

    async complete(prompt, model, { images = [], maxTokens = 4096, json = false } = {}) {
      const content = [
        { type: 'text', text: prompt },
        ...images.map((img) => ({ type: 'image_url', image_url: { url: `data:${img.mimeType};base64,${img.data.toString('base64')}` } })),
      ];
      const body = await withRetries(() =>
        post<{ choices?: Array<{ message?: { content?: string } }> }>('/chat/completions', {
          model,
          max_tokens: maxTokens,
          temperature: 0,
          messages: [{ role: 'user', content }],
          ...(json ? { response_format: { type: 'json_object' } } : {}),
        }),
      );
      const text = body.choices?.[0]?.message?.content;
      if (typeof text !== 'string') throw new ServiceUnavailableError('openrouter', 'completion had no text');
      return text;
    },

    async *stream(prompt, model, { maxTokens = 4096, signal } = {}) {
      let res: Response;
      try {
        res = await limiter.run(() =>
          fetch(`${baseUrl}/chat/completions`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'X-Title': "Mu'een" },
            body: JSON.stringify({ model, max_tokens: maxTokens, temperature: 0, stream: true, messages: [{ role: 'user', content: prompt }] }),
            signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
          }),
        );
      } catch (err) {
        throw new ServiceUnavailableError('openrouter', `request failed: ${(err as Error).message}`, true, { cause: err });
      }
      if (res.status === 402) throw new QuotaExceededError('openrouter', `the AI credit is used up: ${(await res.text()).slice(0, 200)}`);
      if (!res.ok || !res.body) {
        const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
        throw new ServiceUnavailableError('openrouter', `HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`, retryable);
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
    },
  };
}
