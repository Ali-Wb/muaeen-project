import { JobStatus, Language, RecordingMode, WorkspaceStatus, Depth, FileType } from './enums';
import type { Topic } from './content';

/**
 * UML Class Diagram 1 — course and material. The domain objects carry the rules that
 * belong to one entity; services load them from the database, apply the rules and store
 * the result. Composition in the diagram is held as owned arrays.
 */

export type Vector = number[];
export type Day = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export type Style = 'video' | 'reading' | 'practice';

export interface Session {
  userId: string;
  accessToken: string;
}

/** G19, DECISIONS.md D30: a segment whose mean word confidence is below this is marked as uncertain (FR-26). */
export const LOW_CONFIDENCE = 0.75;

export class User {
  readonly workspaces: Workspace[] = [];

  constructor(
    readonly id: string,
    readonly email: string,
    readonly displayName: string,
    readonly interfaceLang: Language = Language.english,
  ) {}

  /** FR-1: an email account needs a valid address and a password of at least eight characters. */
  register(password: string): void {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(this.email)) throw new Error('invalid email');
    if (password.length < 8) throw new Error('password too short');
  }

  /** FR-3: the session the student is signed in with; Supabase Auth issues the token (NFR-14). */
  signIn(accessToken: string): Session {
    return { userId: this.id, accessToken };
  }
}

export class StudyConfig {
  constructor(
    readonly examDate: Date | null,
    readonly hoursPerDay: Map<Day, number>,
    readonly depth: Depth = Depth.standard,
    readonly learningStyle: Style = 'reading',
    readonly priorityTopics: string[] = [],
  ) {}

  /** FR-51: the exam date may not be in the past; FR-52: hours per day between 0 and 24. */
  validate(today: Date = new Date()): boolean {
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    if (this.examDate && this.examDate < start) return false;
    return [...this.hoursPerDay.values()].every((h) => Number.isFinite(h) && h >= 0 && h <= 24);
  }
}

export class Chunk {
  derivedFrom: Topic | null = null;

  constructor(
    readonly id: string,
    readonly content: string,
    readonly location: string,
    readonly embedding: Vector,
  ) {}

  /** Cosine similarity to a query vector (FR-66). */
  similarity(q: Vector): number {
    let dot = 0;
    let a = 0;
    let b = 0;
    for (let i = 0; i < Math.min(q.length, this.embedding.length); i++) {
      dot += q[i]! * this.embedding[i]!;
      a += q[i]! ** 2;
      b += this.embedding[i]! ** 2;
    }
    return a && b ? dot / Math.sqrt(a * b) : 0;
  }
}

export abstract class MaterialSource {
  readonly chunks: Chunk[] = [];

  constructor(
    readonly id: string,
    readonly fileName: string,
    readonly storagePath: string,
    readonly uploadedAt: Date,
  ) {}

  /** The material's text as chunks with their location (FR-14, FR-18). */
  extractChunks(): Chunk[] {
    return this.chunks;
  }
}

export class Document extends MaterialSource {
  constructor(id: string, fileName: string, storagePath: string, uploadedAt: Date, readonly fileType: FileType, readonly pageCount: number, private readonly ocrText = '') {
    super(id, fileName, storagePath, uploadedAt);
  }

  /** FR-15: images are read by optical character recognition; other types carry a text layer. */
  runOCR(): string {
    return this.fileType === FileType.image ? this.ocrText : '';
  }
}

export class TranscriptSegment {
  constructor(
    readonly startSec: number,
    readonly endSec: number,
    readonly text: string,
    readonly confidence: number,
  ) {}

  /** FR-26, NFR-12: shown as uncertain rather than reliable. */
  isLowConfidence(): boolean {
    return this.confidence < LOW_CONFIDENCE;
  }
}

export class Recording extends MaterialSource {
  readonly segments: TranscriptSegment[] = [];

  constructor(id: string, fileName: string, storagePath: string, uploadedAt: Date, readonly durationSec: number, readonly mode: RecordingMode, readonly permissionConfirmed: boolean) {
    super(id, fileName, storagePath, uploadedAt);
  }

  /** FR-21: a live recording may only be transcribed after the lecturer's permission was confirmed. */
  transcribe(): void {
    if (this.mode === RecordingMode.live && !this.permissionConfirmed) throw new Error('lecturer permission not confirmed');
  }
}

export class ChatMessage {
  readonly cites: Chunk[] = [];

  constructor(
    readonly id: string,
    readonly role: 'student' | 'tutor',
    readonly content: string,
    readonly createdAt: Date,
  ) {}

  /** FR-66: the chunks the tutor's answer cites. */
  citations(): Chunk[] {
    return this.cites;
  }
}

export class StudySession {
  readonly covers: Topic[] = [];

  constructor(
    readonly scheduledDate: Date,
    readonly durationMinutes: number,
    public completedAt: Date | null = null,
  ) {}

  /** FR-76: a session whose day has passed without being completed. */
  isOverdue(today: Date = new Date()): boolean {
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    return this.completedAt === null && this.scheduledDate < start;
  }

  /** FR-74. */
  markComplete(at: Date = new Date()): void {
    this.completedAt = at;
  }
}

export class StudyPlan {
  readonly sessions: StudySession[] = [];

  constructor(
    readonly id: string,
    readonly version: number,
    readonly generatedAt: Date,
    readonly totalMinutes: number,
  ) {}

  /** FR-56, FR-76: the next version keeps the completed sessions; the planner fills the rest. */
  regenerate(id: string, at: Date = new Date()): StudyPlan {
    const next = new StudyPlan(id, this.version + 1, at, 0);
    next.sessions.push(...this.sessions.filter((s) => s.completedAt));
    return next;
  }

  /** FR-75. */
  isBehindSchedule(today: Date = new Date()): boolean {
    return this.sessions.some((s) => s.isOverdue(today));
  }
}

export class AgentJob {
  constructor(
    readonly id: string,
    readonly agent: string,
    public status: JobStatus = JobStatus.queued,
    public attempts = 0,
    public error: string | null = null,
  ) {}

  /** FR-62: only a failed agent is retried; its earlier error is cleared. */
  retry(): void {
    if (this.status !== JobStatus.failed) throw new Error('only a failed job can be retried');
    this.status = JobStatus.queued;
    this.error = null;
  }
}

export class Workspace {
  config: StudyConfig | null = null;
  readonly materials: MaterialSource[] = [];
  readonly messages: ChatMessage[] = [];
  readonly plans: StudyPlan[] = [];
  readonly jobs: AgentJob[] = [];
  readonly topics: Topic[] = [];

  constructor(
    readonly id: string,
    readonly courseTitle: string,
    readonly faculty: string,
    public status: WorkspaceStatus = WorkspaceStatus.draft,
    public archived = false,
  ) {}

  /** FR-57: building the study environment starts with the Structure Extractor's job. */
  process(jobId: string): AgentJob {
    const job = new AgentJob(jobId, 'structure');
    this.status = WorkspaceStatus.processing;
    this.jobs.push(job);
    return job;
  }

  /** FR-9, FR-75: percentage of the non-excluded topics completed. */
  completion(): number {
    const counted = this.topics.filter((t) => t.priority !== 'excluded');
    return counted.length ? Math.round((100 * counted.filter((t) => t.completedAt).length) / counted.length) : 0;
  }
}
