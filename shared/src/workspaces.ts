/** Course workspaces and study settings (FR-8..FR-10, FR-51..FR-54). */

export type WorkspaceStatus = 'draft' | 'processing' | 'ready' | 'failed';
export type Depth = 'quick_review' | 'standard' | 'deep';
export type LearningStyle = 'video' | 'reading' | 'practice';
export const WEEKDAYS = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export type HoursPerWeekday = Record<Weekday, number>;

/** GET /api/workspaces item and GET /api/workspaces/:id */
export interface WorkspaceSummary {
  id: string;
  courseTitle: string;
  faculty: string | null;
  courseCode: string | null;
  status: WorkspaceStatus;
  archived: boolean;
  /** ISO date (YYYY-MM-DD) or null when not set (FR-9). */
  examDate: string | null;
  /** 0..100, share of topics completed; 0 until topics exist (FR-9). */
  completion: number;
  createdAt: string;
}

/** POST /api/workspaces */
export interface CreateWorkspaceRequest {
  courseTitle: string;
  faculty?: string | null;
  courseCode?: string | null;
}

/** PATCH /api/workspaces/:id — any subset. */
export interface UpdateWorkspaceRequest {
  courseTitle?: string;
  faculty?: string | null;
  courseCode?: string | null;
  archived?: boolean;
}

/** GET / PUT /api/workspaces/:id/config */
export interface StudyConfig {
  examDate: string | null;
  hoursPerWeekday: HoursPerWeekday;
  depth: Depth;
  learningStyle: LearningStyle;
}

export const MAX_HOURS_PER_DAY = 16;
export const COURSE_TITLE_MAX = 200;

/** GET /api/workspaces/:id/plan — the current study plan's summary (FR-60, FR-77); null before the first plan. */
export interface PlanSummary {
  version: number;
  generatedAt: string;
  sessionCount: number;
  totalMinutes: number;
  /** Minutes the remaining topics need at the chosen depth, and minutes available until the exam. */
  requiredMinutes: number;
  availableMinutes: number;
  /** Topics that did not fit in the time left (FR-77). */
  unscheduledTopics: Array<{ id: string; title: string }>;
  /** Study settings were changed after this plan was made (FR-56). */
  settingsChanged: boolean;
  /** Sessions dated before the student's today that were not completed (FR-76). */
  missedSessions: number;
}
