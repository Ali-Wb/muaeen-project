/** Uploaded material (FR-11..FR-19) and background jobs (FR-58). */

export type DocumentFileType = 'pdf' | 'pptx' | 'docx' | 'image';
export type ExtractionStatus = 'pending' | 'processing' | 'completed' | 'no_text' | 'failed';
export type TranscriptionStatus = 'pending' | 'processing' | 'completed' | 'failed';

/** Why an upload was refused (FR-13). Translated by the client. */
export type UploadRejection = 'unsupported_type' | 'file_too_large' | 'empty_file' | 'wrong_kind' | 'duplicate_file';

/** Why no usable text was stored (FR-17, G12) or why ingestion failed. Translated by the client. */
export type MaterialErrorCode =
  | 'scanned_pdf'
  | 'garbled_text'
  | 'unreadable_image'
  | 'empty_document'
  | 'damaged_file'
  | 'service_unavailable'
  | 'internal';

export interface DocumentItem {
  id: string;
  fileName: string;
  fileType: DocumentFileType;
  sizeBytes: number | null;
  pageCount: number | null;
  extractionStatus: ExtractionStatus;
  extractionError: MaterialErrorCode | null;
  uploadedAt: string;
  /** Latest ingestion job, for live progress. */
  jobId: string | null;
}

export interface RecordingItem {
  id: string;
  fileName: string;
  mode: 'live' | 'uploaded';
  sizeBytes: number | null;
  durationSec: number | null;
  transcriptionStatus: TranscriptionStatus;
  /** Why transcription failed (a stable code the client translates, NFR-24). */
  transcriptionError: string | null;
  createdAt: string;
  jobId: string | null;
}

/** 201 from POST /api/workspaces/:id/documents | /recordings */
export type UploadResponse = { kind: 'document'; item: DocumentItem } | { kind: 'recording'; item: RecordingItem };

/** 4xx body of a refused upload: code is UploadRejection. */
export interface UploadErrorBody {
  error: { code: UploadRejection; message: string; limitMb?: number };
}

/** GET .../file — a time-limited link to the original (FR-19, NFR-16). */
export interface SignedFileLink {
  url: string;
  expiresAt: string;
  /** inline: opens in the browser (PDF, images, audio); attachment: downloads (PPTX, DOCX). */
  disposition: 'inline' | 'attachment';
}

export type JobKind = 'ingest_document' | 'transcribe_recording' | 'process_workspace' | 'plan_workspace' | 'demo';
export type JobStatus = 'queued' | 'running' | 'completed' | 'failed';

export interface JobStep {
  key: string;
  status: JobStatus;
}

/** One agent of a processing run (agent_jobs row; FR-58, FR-62). */
export interface AgentJobState {
  id: string;
  agent: string;
  status: JobStatus;
  attempts: number;
  errorCode: string | null;
}

/** GET /api/jobs/:id and each "state" event of /api/jobs/:id/stream */
export interface JobState {
  id: string;
  workspaceId: string;
  kind: JobKind;
  subjectId: string | null;
  status: JobStatus;
  steps: JobStep[];
  attempts: number;
  errorCode: string | null;
  createdAt: string;
  updatedAt: string;
  /** For a processing run: each agent's status (FR-58). */
  agents?: AgentJobState[];
}

/** 202 body of an endpoint that starts a long operation (Arch §8). */
export interface JobAccepted {
  jobId: string;
}
