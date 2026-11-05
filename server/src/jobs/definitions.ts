import type { JobKind } from '@muaeen/shared';

/**
 * Background job kinds (NFR-8). Each kind is a pg-boss queue; `steps` are the
 * stages the student sees (FR-58). A worker that dies stops sending heartbeats
 * and its job is retried after `heartbeatSeconds` (Arch §11: jobs survive
 * restarts); `retryLimit` retries happen before the job is marked failed (FR-61).
 */
export interface JobDefinition {
  steps: readonly string[];
  retryLimit: number;
  expireInSeconds: number;
}

export const JOBS: Record<JobKind, JobDefinition> = {
  ingest_document: { steps: ['extract', 'embed', 'finish'], retryLimit: 3, expireInSeconds: 30 * 60 },
  // FR-22, FR-23: a recording's transcript, then its chunks; NFR-3: a 1-hour lecture within 15 minutes.
  transcribe_recording: { steps: ['transcribe', 'chunk', 'embed', 'finish'], retryLimit: 3, expireInSeconds: 60 * 60 },
  // A processing run (Arch §5.3): material ready → Structure Extractor → six agents in parallel.
  process_workspace: { steps: ['material', 'organise', 'generate'], retryLimit: 2, expireInSeconds: 2 * 60 * 60 },
  // FR-56, FR-76: a new version of the study plan only.
  plan_workspace: { steps: ['plan'], retryLimit: 2, expireInSeconds: 30 * 60 },
  // A ~20 s job with several steps, used only to test the queue, the worker and progress streaming.
  demo: { steps: ['prepare', 'read', 'think', 'write', 'finish'], retryLimit: 3, expireInSeconds: 5 * 60 },
};

export type RunnableKind = keyof typeof JOBS;

/** Internal queue with no student-visible row: removes Storage files left after a deletion. */
export const STORAGE_CLEANUP_QUEUE = 'storage_cleanup';

/** Internal queue: retry one failed agent of a run (FR-62). Its progress shows on the run's agent_jobs rows. */
export const AGENT_RETRY_QUEUE = 'agent_retry';

export const HEARTBEAT_SECONDS = 10; // pg-boss minimum
