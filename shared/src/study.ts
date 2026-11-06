import type { RichText } from './richText';

/**
 * The study environment (Arch §4.2): what the client loads to show a course's
 * topic tree, glossary and progress, and one topic's content.
 */

export type TopicPriority = 'normal' | 'high' | 'excluded';

/** A topic in the tree (FR-59); `completed` is the student's mark (FR-74, FR-75). */
export interface TopicNode {
  id: string;
  parentId: string | null;
  title: string;
  priority: TopicPriority;
  completed: boolean;
  estimatedMinutes: number | null;
  /** Has material of its own (a leaf that is studied). */
  hasContent: boolean;
}

/** Where a term or a chunk is in the material (FR-34). */
export interface MaterialLocation {
  documentId: string | null;
  recordingId: string | null;
  fileName: string | null;
  kind: 'page' | 'slide' | 'paragraph' | 'time';
  value: number;
  to?: number;
}

/** A course glossary entry (FR-34, FR-37). */
export interface GlossaryEntry {
  id: string;
  topicId: string | null;
  term: string;
  simplifiedAr: RichText | null;
  english: RichText | null;
  location: MaterialLocation | null;
  /** Added by the student (G8). */
  isManual: boolean;
}

/** FR-75: course completion and schedule status (the full schedule logic comes with the plan screen). */
export interface StudyProgress {
  completedTopics: number;
  totalTopics: number;
  /** 'none' when there is no plan yet. */
  schedule: 'ahead' | 'on' | 'behind' | 'none';
  /** Sessions dated before today that are not completed. */
  missedSessions: number;
}

/** GET /api/workspaces/:id/study */
export interface StudyEnvironment {
  topics: TopicNode[];
  glossary: GlossaryEntry[];
  progress: StudyProgress;
}

/** A verse found in the material's own text, so it can be shown in the sacred-text style (FR-50). */
export interface VerseSpan {
  start: number;
  end: number;
  surah: number;
  ayahFrom: number;
  ayahTo: number;
}

/** A hadith quoted in the material's own text, shown in the sacred-text style (FR-50). */
export interface HadithSpan {
  start: number;
  end: number;
}

export interface SourceChunk {
  id: string;
  location: MaterialLocation;
  content: string;
  verses: VerseSpan[];
  hadith: HadithSpan[];
}

/** One uploaded file's part of a topic (FR-16, FR-19). */
export interface TopicSource {
  documentId: string | null;
  recordingId: string | null;
  fileName: string;
  chunks: SourceChunk[];
}

export interface KeyConcept {
  term: string;
  simplifiedAr: RichText;
  en: RichText;
}

export interface TopicResource {
  id: string;
  kind: 'video' | 'article';
  title: string;
  url: string;
  language: 'ar' | 'en';
  relevance: number;
  provider: 'youtube' | 'tavily';
}

/** GET /api/topics/:id */
export interface TopicDetail {
  id: string;
  workspaceId: string;
  parentId: string | null;
  title: string;
  priority: TopicPriority;
  completed: boolean;
  estimatedMinutes: number | null;
  summaryAr: RichText | null;
  summaryEn: RichText | null;
  keyConcepts: KeyConcept[];
  sources: TopicSource[];
  resources: TopicResource[];
  practice: { quizzes: number; questions: number; flashcards: number; writingQuestions: number };
}

/** POST /api/workspaces/:id/glossary — a term added by the student (FR-37, G8). */
export interface AddTermRequest {
  term: string;
  topicId?: string | null;
  notesAr?: string;
  notesEn?: string;
}

export const GLOSSARY_TERM_MAX = 120;
export const GLOSSARY_NOTE_MAX = 1000;

/** A transcript segment (FR-23..FR-26). */
export interface TranscriptSegmentItem {
  id: string;
  position: number;
  start: number;
  end: number;
  text: string;
  confidence: number;
  /** FR-26: recognised with low confidence. */
  lowConfidence: boolean;
  /** G9: corrected by the student. */
  edited: boolean;
  /** The chunk (FR-23) that holds this segment: the context of an explanation (FR-28). */
  chunkId: string | null;
}

/** GET /api/recordings/:id/transcript */
export interface RecordingTranscript {
  id: string;
  workspaceId: string;
  fileName: string;
  mode: 'live' | 'uploaded';
  durationSec: number | null;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  segments: TranscriptSegmentItem[];
}

export const SEGMENT_TEXT_MAX = 2000;
