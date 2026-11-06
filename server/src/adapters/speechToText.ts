import WebSocket from 'ws';
import { QuotaExceededError, ServiceUnavailableError, withRetries } from './errors';
import { createRateLimiter } from './rateLimit';

/**
 * Speech-to-text adapter (UML Class Diagram 3: SpeechToTextAdapter; Arch §7).
 * Two modes: a whole file (uploaded recordings, FR-22) and a live stream
 * (lectures, FR-20). The provider is a setting (NFR-32, DECISIONS.md D1);
 * audio reaches it already converted by ffmpeg (G14): FLAC files, and 16 kHz
 * mono 16-bit PCM for streams.
 */
export interface SttWord {
  text: string;
  start: number;
  end: number;
  confidence: number;
}

export interface SttResult {
  words: SttWord[];
  durationSec: number;
}

/** A piece of live text: interim pieces are replaced by the final one for the same stretch of audio. */
export interface LivePiece {
  text: string;
  start: number;
  end: number;
  confidence: number;
  final: boolean;
}

export interface LiveSession {
  /** 16 kHz mono linear16 PCM. */
  send(pcm: Buffer): void;
  /** Flushes the provider and waits for its last results. */
  finish(): Promise<void>;
  close(): void;
}

export interface SpeechToTextAdapter {
  transcribeFile(audio: Buffer, mimeType: string): Promise<SttResult>;
  stream(onPiece: (piece: LivePiece) => void, onError: (err: Error) => void): Promise<LiveSession>;
}

interface DeepgramOptions {
  apiKey: string;
  model: string;
  language: string;
  baseUrl?: string;
  /** Recorded files sent for transcription per minute at most (Arch §14; DEEPGRAM_REQUESTS_PER_MINUTE). A live stream is never held back. */
  requestsPerMinute: number;
  /** A one-hour lecture can take a few minutes to transcribe (NFR-3: within 15 minutes). */
  timeoutMs?: number;
}

interface DeepgramWord {
  word: string;
  punctuated_word?: string;
  start: number;
  end: number;
  confidence: number;
}

const failure = (status: number, text: string): Error => {
  if (status === 402) return new QuotaExceededError('deepgram', 'the speech-to-text credit is used up');
  return new ServiceUnavailableError('deepgram', `HTTP ${status}: ${text.slice(0, 200)}`, status === 408 || status === 429 || status >= 500);
};

/** Deepgram (DECISIONS.md D1): pre-recorded API for files, the streaming API for live audio. */
export function createDeepgramAdapter({ apiKey, model, language, baseUrl = 'https://api.deepgram.com', requestsPerMinute, timeoutMs = 15 * 60_000 }: DeepgramOptions): SpeechToTextAdapter {
  const limiter = createRateLimiter(requestsPerMinute);
  const query = new URLSearchParams({ model, language, punctuate: 'true', smart_format: 'true' });
  const base = baseUrl.replace(/\/$/u, '');
  return {
    async transcribeFile(audio, mimeType) {
      const body = await withRetries(async () => {
        let res: Response;
        try {
          res = await limiter.run(() =>
            fetch(`${base}/v1/listen?${query}`, {
              method: 'POST',
              headers: { Authorization: `Token ${apiKey}`, 'Content-Type': mimeType },
              body: new Uint8Array(audio),
              signal: AbortSignal.timeout(timeoutMs),
            }),
          );
        } catch (err) {
          throw new ServiceUnavailableError('deepgram', `request failed: ${(err as Error).message}`, true, { cause: err });
        }
        const text = await res.text();
        if (!res.ok) throw failure(res.status, text);
        try {
          return JSON.parse(text) as { metadata?: { duration?: number }; results?: { channels?: Array<{ alternatives?: Array<{ words?: DeepgramWord[] }> }> } };
        } catch {
          throw new ServiceUnavailableError('deepgram', 'response was not JSON');
        }
      });
      const words = body.results?.channels?.[0]?.alternatives?.[0]?.words ?? [];
      return {
        words: words.map((w) => ({ text: w.punctuated_word ?? w.word, start: w.start, end: w.end, confidence: w.confidence })),
        durationSec: body.metadata?.duration ?? (words.at(-1)?.end ?? 0),
      };
    },

    async stream(onPiece, onError) {
      const live = new URLSearchParams({ model, language, punctuate: 'true', smart_format: 'true', interim_results: 'true', encoding: 'linear16', sample_rate: '16000', channels: '1' });
      const ws = new WebSocket(`${base.replace(/^http/u, 'ws')}/v1/listen?${live}`, { headers: { Authorization: `Token ${apiKey}` } });
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('unexpected-response', (_req, res) => reject(failure(res.statusCode ?? 0, res.statusMessage ?? '')));
        ws.once('error', (err) => reject(new ServiceUnavailableError('deepgram', `stream failed: ${err.message}`, true, { cause: err })));
      });
      let closed = false;
      const done = new Promise<void>((resolve) => ws.once('close', () => ((closed = true), resolve())));
      // Deepgram closes a stream that is silent for ~10 s; keep it open between chunks.
      const keepAlive = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ type: 'KeepAlive' })), 5000);
      ws.on('message', (raw, isBinary) => {
        if (isBinary) return;
        try {
          const m = JSON.parse(raw.toString()) as { type?: string; is_final?: boolean; start?: number; duration?: number; channel?: { alternatives?: Array<{ transcript?: string; confidence?: number }> } };
          const alt = m.channel?.alternatives?.[0];
          if (m.type !== 'Results' || !alt?.transcript) return;
          onPiece({ text: alt.transcript, start: m.start ?? 0, end: (m.start ?? 0) + (m.duration ?? 0), confidence: alt.confidence ?? 0, final: !!m.is_final });
        } catch {
          // ignore anything that is not a result
        }
      });
      ws.on('error', (err) => onError(new ServiceUnavailableError('deepgram', err.message)));
      ws.on('close', () => clearInterval(keepAlive));
      return {
        send: (pcm) => {
          if (ws.readyState === WebSocket.OPEN) ws.send(pcm);
        },
        async finish() {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'CloseStream' }));
          await Promise.race([done, new Promise((r) => setTimeout(r, 5000))]);
          if (!closed) ws.terminate();
        },
        close: () => {
          clearInterval(keepAlive);
          ws.terminate();
        },
      };
    },
  };
}
