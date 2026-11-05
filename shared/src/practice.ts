import type { RichText } from './richText';

/**
 * Quizzes and flashcards (FR-36, FR-72, FR-73; G7). Multiple-choice questions
 * are scored by the server; a short answer is marked right or wrong by the
 * student after seeing the model answer.
 */
export interface QuizAttemptSummary {
  id: string;
  /** 0..1 */
  score: number;
  correct: number;
  total: number;
  submittedAt: string;
}

export interface QuizSummary {
  id: string;
  depth: 'quick_review' | 'standard' | 'deep';
  createdAt: string;
  mcq: number;
  shortAnswer: number;
  /** Newest first (FR-73). */
  attempts: QuizAttemptSummary[];
}

export interface Flashcard {
  id: string;
  /** "quiz": made by the Quiz Generator; "glossary": made from a glossary term (FR-36). */
  source: 'quiz' | 'glossary';
  front: RichText;
  back: RichText;
  explanationAr: RichText;
  explanationEn: RichText;
}

/** GET /api/topics/:id/practice — everything the Practice tab lists for a topic. */
export interface TopicPractice {
  /** Newest first; earlier quizzes are kept with their attempts (G5). */
  quizzes: QuizSummary[];
  flashcards: Flashcard[];
}

export type QuizQuestion =
  | { id: string; kind: 'mcq'; prompt: RichText; options: RichText[]; correctIndex: number; explanationAr: RichText; explanationEn: RichText }
  | { id: string; kind: 'short_answer'; prompt: RichText; modelAnswer: RichText; explanationAr: RichText; explanationEn: RichText };

/** GET /api/quizzes/:id */
export interface QuizDetail extends QuizSummary {
  topicId: string;
  questions: QuizQuestion[];
}

/** One answer of an attempt: the chosen option, or the student's own mark of a short answer (G7). */
export type QuizAnswer = { questionId: string; choice: number } | { questionId: string; selfMark: 'right' | 'wrong'; text?: string };

/** POST /api/quizzes/:id/attempts */
export interface SubmitQuizAttempt {
  answers: QuizAnswer[];
}

export interface QuizAttemptResult extends QuizAttemptSummary {
  /** Per question, in the quiz's order. */
  results: Array<{ questionId: string; correct: boolean }>;
}

export const SHORT_ANSWER_TEXT_MAX = 4000;
