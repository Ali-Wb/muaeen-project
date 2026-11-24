import type { LiveSession, SpeechToTextAdapter } from '../../adapters/speechToText';
import { TranscriptSegment } from '../../domain';

/** A piece of live text as the student sees it (FR-20, UML Figure 2). */
export interface LiveTextPiece {
  text: string;
  final: boolean;
  confidence: number;
  /** Below the transcript's threshold: shown as uncertain (FR-26, NFR-12). */
  lowConfidence: boolean;
}

/** Live text while recording: the speech-to-text stream, with low confidence decided here, not in the interface. */
export function createLiveTextService(stt: Pick<SpeechToTextAdapter, 'stream'>) {
  return {
    open(onPiece: (piece: LiveTextPiece) => void, onLost: (err: Error) => void): Promise<LiveSession> {
      return stt.stream((p) => onPiece({ text: p.text, final: p.final, confidence: p.confidence, lowConfidence: new TranscriptSegment(0, 0, p.text, p.confidence).isLowConfidence() }), onLost);
    },
  };
}

export type LiveTextService = ReturnType<typeof createLiveTextService>;
