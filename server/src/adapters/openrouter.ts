import { ServiceUnavailableError, withRetries } from './errors';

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

export interface LLMAdapter {
  /** One embedding per input, in order, each of EMBEDDING_DIMENSIONS numbers. */
  embed(model: string, inputs: string[]): Promise<number[][]>;
  /** A single completion for a prompt with optional images (vision models). */
  complete(model: string, prompt: string, options?: { images?: ImageInput[]; maxTokens?: number }): Promise<string>;
}

interface Options {
  apiKey: string;
  baseUrl: string;
  timeoutMs?: number;
}

const EMBED_BATCH = 64;

export function createOpenRouterAdapter({ apiKey, baseUrl, timeoutMs = 60_000 }: Options): LLMAdapter {
  async function post<T>(path: string, body: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'X-Title': "Mu'een",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new ServiceUnavailableError('openrouter', `request failed: ${(err as Error).message}`, true, { cause: err });
    }
    const text = await res.text();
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
    async embed(model, inputs) {
      const out: number[][] = [];
      for (let i = 0; i < inputs.length; i += EMBED_BATCH) {
        const batch = inputs.slice(i, i + EMBED_BATCH);
        const body = await withRetries(() =>
          post<{ data?: Array<{ index: number; embedding: number[] }>; error?: { message: string } }>('/embeddings', { model, input: batch }),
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

    async complete(model, prompt, { images = [], maxTokens = 4096 } = {}) {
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
        }),
      );
      const text = body.choices?.[0]?.message?.content;
      if (typeof text !== 'string') throw new ServiceUnavailableError('openrouter', 'completion had no text');
      return text;
    },
  };
}
