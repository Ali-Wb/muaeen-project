import { z } from 'zod';

/**
 * The on-demand agents (Arch §5.3, §9.3–9.5). They run in the API process when
 * the student acts. The Simplifier and the Tutor stream plain text with
 * markers that the Guard's streaming mode checks segment by segment
 * (BaseAgent.runStreamParts); the Writing Coach's evaluation is one checked
 * JSON answer (BaseAgent.run). Prompts: server/prompts/<agent>/.
 */

/** A chunk of the student's material as an agent sees it. */
export interface ContextChunk {
  id: string;
  /** "lecture.pdf, page 3" */
  label: string;
  content: string;
}

export const listChunks = (chunks: ContextChunk[]) => chunks.map((c) => `[chunk ${c.id}] (${c.label})\n${c.content}`).join('\n\n') || '(none)';
export const streamed = z.unknown();
