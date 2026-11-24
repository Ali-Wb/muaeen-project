import type { Chunk } from './course';
import type { Depth, Language, ResourceKind } from './enums';
import { Priority, QuestionKind } from './enums';

/**
 * UML Class Diagram 2 — learning content of a topic and the sacred-text reference model
 * (G4: AI output holds references, never verse or hadith text).
 */

/** Arabic letters only: tashkeel, Quranic annotation marks and tatweel removed, alef forms unified. */
export function normaliseArabic(text: string): string {
  return text
    .replace(/[ؐ-ًؚ-ٰٟۖ-ۭـ]/gu, '')
    .replace(/[إأآٱ]/gu, 'ا')
    .replace(/ى/gu, 'ي')
    .replace(/ة/gu, 'ه')
    .replace(/[^ء-ي\s]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

export class QuranVerse {
  constructor(
    readonly surah: number,
    readonly verse: number,
    readonly textWithTashkeel: string,
    readonly normalisedText: string = normaliseArabic(textWithTashkeel),
  ) {}

  /** NFR-9: the text is this verse (or a part of it of at least four words), ignoring diacritics. */
  matches(text: string): boolean {
    const t = normaliseArabic(text);
    return t.split(' ').length >= 4 && (this.normalisedText === t || this.normalisedText.includes(t));
  }
}

export abstract class SacredTextRef {
  constructor(readonly position: number) {}

  /** The authentic text this reference stands for, or '' when it cannot be resolved. */
  abstract resolve(): string;
}

export class VerseReference extends SacredTextRef {
  resolves: QuranVerse | null = null;

  constructor(position: number, readonly surah: number, readonly verse: number) {
    super(position);
  }

  /** FR-45, FR-46: only the verified text is shown. */
  resolve(): string {
    return this.resolves && this.resolves.surah === this.surah && this.resolves.verse === this.verse ? this.resolves.textWithTashkeel : '';
  }
}

export class SourceQuote extends SacredTextRef {
  quotes: Chunk | null = null;

  constructor(position: number, readonly chunkId: string, readonly start: number, readonly end: number) {
    super(position);
  }

  /** FR-47: a hadith exactly as it appears in the material. */
  resolve(): string {
    if (!this.quotes || this.quotes.id !== this.chunkId || this.start < 0 || this.end > this.quotes.content.length || this.start >= this.end) return '';
    return this.quotes.content.slice(this.start, this.end);
  }
}

export class Question {
  constructor(
    readonly kind: QuestionKind,
    readonly prompt: string,
    readonly options: string[],
    readonly answer: string,
    readonly explanationAr: string,
    readonly explanationEn: string,
  ) {}
}

export class QuizAttempt {
  constructor(
    readonly score: number,
    readonly answers: Record<number, string>,
    readonly submittedAt: Date,
  ) {}
}

export class Quiz {
  readonly questions: Question[] = [];
  readonly attempts: QuizAttempt[] = [];

  constructor(
    readonly id: string,
    readonly depth: Depth,
    readonly questionCount: number,
  ) {}

  /** G7: multiple-choice questions are scored automatically; short answers are self-marked and not counted. */
  score(answers: Record<number, string>, at: Date = new Date()): number {
    const mcq = this.questions.map((q, i) => ({ q, i })).filter(({ q }) => q.kind === QuestionKind.mcq);
    const right = mcq.filter(({ q, i }) => answers[i] === q.answer).length;
    const value = mcq.length ? right / mcq.length : 0;
    this.attempts.push(new QuizAttempt(value, answers, at));
    return value;
  }
}

export class GlossaryTerm {
  constructor(
    readonly term: string,
    readonly simplifiedArabic: string,
    readonly english: string,
    readonly sourceLocation: string,
  ) {}

  /** FR-36: the term on the front, its explanations on the back. */
  toFlashcard(): Question {
    return new Question(QuestionKind.flashcard, this.term, [], this.simplifiedArabic, this.simplifiedArabic, this.english);
  }
}

export class Explanation {
  readonly refs: SacredTextRef[] = [];

  constructor(
    readonly passage: string,
    readonly simplifiedArabic: string,
    readonly english: string,
    readonly createdAt: Date,
  ) {}

  /** The simplified Arabic with each reference replaced by its authentic text, then the English (FR-27, FR-50). */
  render(): string {
    let ar = this.simplifiedArabic;
    for (const ref of [...this.refs].sort((a, b) => b.position - a.position)) {
      const text = ref.resolve();
      ar = ar.slice(0, ref.position) + (text ? `﴿${text}﴾` : '') + ar.slice(ref.position);
    }
    return `${ar}\n\n${this.english}`;
  }
}

export class Resource {
  constructor(
    readonly kind: ResourceKind,
    readonly title: string,
    readonly url: string,
    readonly language: Language,
    readonly relevance: number,
  ) {}

  /** FR-64: only web links are opened. */
  open(): string {
    const u = new URL(this.url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('not a web link');
    return u.toString();
  }
}

export interface Feedback {
  languageFeedback: string;
  contentFeedback: string;
  modelAnswer: string;
}

export class WritingAttempt {
  constructor(
    readonly answer: string,
    readonly languageFeedback: string,
    readonly contentFeedback: string,
    readonly submittedAt: Date,
  ) {}

  /** FR-44: what changed since the previous attempt. */
  improvement(prev: WritingAttempt): string {
    const before = new Set(normaliseArabic(prev.answer).split(' '));
    const added = normaliseArabic(this.answer).split(' ').filter((w) => w && !before.has(w)).length;
    return added ? `${added} new words since the previous attempt.` : 'No new content since the previous attempt.';
  }
}

export class WritingQuestion {
  readonly attempts: WritingAttempt[] = [];

  constructor(
    readonly prompt: string,
    readonly modelAnswer: string,
  ) {}

  /** FR-40: the attempt is recorded with separate language and content feedback (written by the Writing Coach). */
  evaluate(answer: string, feedback: { languageFeedback: string; contentFeedback: string }, at: Date = new Date()): Feedback {
    this.attempts.push(new WritingAttempt(answer, feedback.languageFeedback, feedback.contentFeedback, at));
    return { ...feedback, modelAnswer: this.modelAnswer };
  }
}

export class Topic {
  parent: Topic | null = null;
  readonly children: Topic[] = [];
  readonly terms: GlossaryTerm[] = [];
  readonly explanations: Explanation[] = [];
  readonly resources: Resource[] = [];
  readonly quizzes: Quiz[] = [];
  readonly writingQuestions: WritingQuestion[] = [];

  constructor(
    readonly id: string,
    readonly title: string,
    readonly position: number,
    readonly estimatedMinutes: number,
    readonly priority: Priority = Priority.normal,
    public completedAt: Date | null = null,
  ) {}

  /** FR-74. */
  markComplete(at: Date = new Date()): void {
    this.completedAt = at;
  }

  /** 0..1: a leaf is done or not; a chapter is the share of its topics done (FR-75). */
  progress(): number {
    const leaves = this.children.filter((c) => c.priority !== Priority.excluded);
    if (!leaves.length) return this.completedAt ? 1 : 0;
    return leaves.reduce((n, c) => n + c.progress(), 0) / leaves.length;
  }
}
