import type { RichBlock, RichText } from './richText';
import type { MaterialLocation, VerseSpan } from './study';

/**
 * On-demand agents (Arch §9.3–9.5): passage explanations, the tutor and
 * writing practice. Streamed answers arrive as Server-Sent Events:
 *   event "part"  { section: "ar" | "en", blocks }   checked blocks, in order
 *   event "end"   ExplainEnd | ChatEnd                 the stored result
 *   event "error" { code }
 */
export type Section = 'ar' | 'en';

/** An explanation or answer in simplified Arabic and English (FR-27, FR-67). */
export interface BilingualText {
  ar: RichText;
  en: RichText;
}

export interface StreamPart {
  section: Section;
  blocks: RichBlock[];
}

/** Where an answer comes from in the material (FR-66). */
export interface Citation {
  chunkId: string;
  topicId: string | null;
  location: MaterialLocation;
}

// ---------------------------------------------------------------- explanations (FR-27, FR-28, FR-31)

/** POST /api/workspaces/:id/explain */
export interface ExplainRequest {
  passage: string;
  topicId?: string | null;
  /** The chunk the passage was selected in, when known (its neighbours give the context). */
  chunkId?: string | null;
}

export interface PassageExplanation {
  id: string;
  topicId: string | null;
  location: MaterialLocation | null;
  /** The original text, always shown beside the explanation (FR-31). */
  passage: string;
  /** Verses the passage quotes, for the sacred-text style (FR-50). */
  verses?: VerseSpan[];
  explanation: BilingualText;
  createdAt: string;
}

export interface ExplainEnd {
  explanation: PassageExplanation;
  /** The same passage was explained before; nothing was generated (FR-63). */
  cached: boolean;
}

export const EXPLAIN_PASSAGE_MAX = 4000;

// ---------------------------------------------------------------- tutor (FR-66..FR-71)

/** POST /api/workspaces/:id/chat */
export interface ChatRequest {
  question: string;
  /** FR-71: limit the tutor to this topic. */
  topicId?: string | null;
}

export type TutorReplyKind = 'answer' | 'ruling' | 'not_covered';

export interface ChatMessage {
  id: string;
  role: 'student' | 'tutor';
  /** The student's question as written. */
  question?: string;
  /** The tutor's reply. */
  answer?: BilingualText;
  kind?: TutorReplyKind;
  citations: Citation[];
  scopeTopicId: string | null;
  createdAt: string;
}

export interface ChatEnd {
  question: ChatMessage;
  reply: ChatMessage;
}

export const CHAT_QUESTION_MAX = 2000;

// ---------------------------------------------------------------- writing practice (FR-38..FR-44)

export interface LanguageCorrection {
  kind: 'grammar' | 'spelling' | 'style';
  /** The words of the student's answer that the correction is about. */
  original: string;
  suggestion: RichText;
  explanationAr: RichText;
  explanationEn: RichText;
}

export interface ContentPoint {
  verdict: 'correct' | 'missing' | 'incorrect';
  point: RichText;
  explanationAr: RichText;
  explanationEn: RichText;
}

/** FR-40: language — grammar, spelling, academic style. */
export interface LanguageFeedback {
  summaryAr: RichText;
  summaryEn: RichText;
  corrections: LanguageCorrection[];
}

/** FR-40: content — correctness and completeness against the material. */
export interface ContentFeedback {
  summaryAr: RichText;
  summaryEn: RichText;
  points: ContentPoint[];
}

/** FR-44: what improved since the previous attempt. */
export interface Improvement {
  summaryAr: RichText;
  summaryEn: RichText;
}

export interface WritingAttempt {
  id: string;
  answer: string;
  languageFeedback: LanguageFeedback;
  contentFeedback: ContentFeedback;
  improvement: Improvement | null;
  previousAttemptId: string | null;
  submittedAt: string;
}

export interface WritingQuestionSummary {
  id: string;
  prompt: RichText;
  attempts: number;
  lastSubmittedAt: string | null;
}

/** GET /api/writing/:id */
export interface WritingQuestionDetail {
  id: string;
  topicId: string;
  prompt: RichText;
  /** FR-42: in academic Arabic. */
  modelAnswer: RichText;
  /** Oldest first (FR-43). */
  attempts: WritingAttempt[];
}

export const WRITING_ANSWER_MAX = 8000;
export const WRITING_ANSWER_MIN = 10;

/** Adds streamed blocks to a section, joining consecutive text of one language into one block. */
export function appendBlocks(into: RichBlock[], blocks: readonly RichBlock[]): RichBlock[] {
  const out = [...into];
  for (const b of blocks) {
    const last = out.at(-1);
    if (b.type === 'text' && last?.type === 'text' && last.lang === b.lang) out[out.length - 1] = { ...last, text: last.text + b.text };
    else out.push(b);
  }
  return out;
}

/** The plain words of RichText (for prompts and history), verses as their text. */
export function richTextToPlain(blocks: RichText | null | undefined): string {
  return (blocks ?? []).map((b) => b.text).join(' ').replace(/\s+/gu, ' ').trim();
}
