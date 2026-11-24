import { LOW_CONFIDENCE, TranscriptSegment } from '../domain';
import type { SpeechToTextAdapter, SttWord } from '../adapters/speechToText';
import type { Agent, AgentInput, AgentResult } from './agent';

/**
 * Transcriber (Arch §5.3; FR-20..FR-26): one of the ten agents, behind the
 * common interface (NFR-31), but it uses the speech-to-text adapter instead of
 * a language model. It turns a recording into timestamped segments with a
 * confidence each; segments below LOW_CONFIDENCE are flagged (FR-26, NFR-12).
 * Its text is the student's own lecture (source material, like extracted PDF
 * text), not AI-generated explanation, so there is nothing for the Guard to
 * resolve; verses in it are recognised for display like those in documents.
 */
export interface TranscriberInput {
  /** Audio already converted by ffmpeg (G14). */
  audio: Buffer;
  mimeType: string;
}

export { LOW_CONFIDENCE };

export interface TranscribedSegment {
  position: number;
  start: number;
  end: number;
  text: string;
  confidence: number;
  lowConfidence: boolean;
}

export interface Transcript {
  segments: TranscribedSegment[];
  durationSec: number;
}

/** A pause this long (seconds) starts a new segment. */
const PAUSE = 0.8;
const MAX_WORDS = 30;
const MAX_SECONDS = 20;

/** Groups words into readable segments: at a pause, at the end of a sentence, or when a segment gets long. */
export function segmentWords(words: SttWord[]): TranscribedSegment[] {
  const out: TranscribedSegment[] = [];
  let cur: SttWord[] = [];
  const flush = () => {
    if (!cur.length) return;
    const confidence = cur.reduce((n, w) => n + w.confidence, 0) / cur.length;
    const segment = new TranscriptSegment(cur[0]!.start, cur.at(-1)!.end, cur.map((w) => w.text).join(' '), confidence);
    out.push({
      position: out.length,
      start: Math.round(cur[0]!.start * 100) / 100,
      end: Math.round(cur.at(-1)!.end * 100) / 100,
      text: cur.map((w) => w.text).join(' '),
      confidence: Math.round(confidence * 1000) / 1000,
      lowConfidence: segment.isLowConfidence(),
    });
    cur = [];
  };
  for (const w of words) {
    const last = cur.at(-1);
    if (last && (w.start - last.end >= PAUSE || cur.length >= MAX_WORDS || w.end - cur[0]!.start > MAX_SECONDS || (/[.!?؟]$/u.test(last.text) && cur.length >= 4))) flush();
    cur.push(w);
  }
  flush();
  return out;
}

export class Transcriber implements Agent<TranscriberInput, Transcript> {
  constructor(
    private readonly stt: SpeechToTextAdapter,
    /** The provider and model, stored like an LLM agent's model (NFR-32). */
    private readonly model: string,
  ) {}

  getName() {
    return 'transcriber' as const;
  }

  getMode() {
    return 'batch' as const;
  }

  async run(input: AgentInput<TranscriberInput>): Promise<AgentResult<Transcript>> {
    const r = await this.stt.transcribeFile(input.data.audio, input.data.mimeType);
    return {
      status: 'ok',
      output: { segments: segmentWords(r.words), durationSec: r.durationSec },
      report: { versesResolved: 0, quotesResolved: 0, referencesRemoved: 0, verseTextReplaced: 0, quotationsRemoved: 0 },
      agent: 'transcriber',
      model: this.model,
      promptVersion: 'none',
      attempts: 1,
    };
  }
}
