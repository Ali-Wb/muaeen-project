/**
 * Live lecture protocol over the /api/live WebSocket (Arch §9.2; FR-20, FR-21,
 * NFR-26). The first message authenticates and opens (or resumes) a recording.
 * Audio goes as binary frames: a 4-byte big-endian sequence number, then one
 * MediaRecorder chunk. Each stored chunk is acknowledged; the browser keeps a
 * chunk in IndexedDB until then.
 */
export type LiveClientMessage =
  | {
      type: 'hello';
      token: string;
      workspaceId: string;
      /** Set when resuming after a dropped connection or a reload. */
      recordingId?: string | null;
      mime: string;
      /** FR-21: the student confirmed the lecturer allows recording. */
      permissionConfirmed: boolean;
      fileName: string;
    }
  | { type: 'stop' };

export type LiveErrorCode =
  | 'unauthorized'
  | 'not_found'
  | 'archived'
  | 'permission_required'
  | 'already_saved'
  | 'bad_format'
  | 'too_long'
  | 'missing_chunks'
  | 'empty'
  | 'internal';

export type LiveServerMessage =
  | { type: 'ready'; recordingId: string; maxSeq: number }
  | { type: 'ack'; seq: number }
  /**
   * Live text (FR-20): an interim piece is replaced by the next piece until a final one.
   * Confidence as recognised (UML Figure 2); low-confidence text is flagged (FR-26, NFR-12).
   */
  | { type: 'text'; text: string; final: boolean; confidence: number; lowConfidence: boolean }
  /** The speech-to-text stream is unavailable; recording continues and the transcript is made when it stops. */
  | { type: 'notice'; code: 'live_text_unavailable' }
  | { type: 'saved'; recordingId: string; jobId: string }
  | { type: 'error'; code: LiveErrorCode; missing?: number[] };

export const LIVE_FILE_NAME_MAX = 200;
/** MediaRecorder bitrate: one hour is about 11 MB, well under MAX_UPLOAD_MB (G10). */
export const LIVE_BITS_PER_SECOND = 24_000;
export const LIVE_TIMESLICE_MS = 1000;
