import type { Depth, HoursPerWeekday, LearningStyle } from '@muaeen/shared';

/**
 * Planning service (Arch §5.2; FR-54, FR-55, FR-60, FR-77, G18). Deterministic
 * code around the Study Planner agent: it works out the time available on each
 * day up to the exam, how long each topic takes at the chosen depth, which
 * topics fit (by priority), and checks every plan the agent writes. A plan that
 * breaks a rule is invalid output and the agent is asked again (FR-61).
 */

export interface PlanTopic {
  id: string;
  title: string;
  /** Minutes for a student studying at standard depth (the Structure Extractor's estimate). */
  standardMinutes: number;
  priority: 'normal' | 'high' | 'excluded';
  completed: boolean;
}

export interface PlanningInput {
  /** The student's today (YYYY-MM-DD). */
  today: string;
  examDate: string | null;
  hoursPerWeekday: HoursPerWeekday;
  depth: Depth;
  learningStyle: LearningStyle;
  /** In teaching order. */
  topics: PlanTopic[];
  /** Minutes already used by completed sessions kept from the previous plan, per date (FR-56). */
  usedMinutes?: Record<string, number>;
}

export interface PlannedTopic {
  id: string;
  title: string;
  minutes: number;
  priority: 'normal' | 'high';
}

export interface PlanFrame {
  /** Every day from today to the last day of the plan, with the minutes still free. */
  days: Array<{ date: string; minutes: number }>;
  lastDay: string;
  /** Minutes the remaining (not excluded, not completed) topics need at this depth. */
  requiredMinutes: number;
  availableMinutes: number;
  /** Topics that fit, priority topics first, then in teaching order. */
  toSchedule: PlannedTopic[];
  /** Topics that do not fit in the time left (FR-77). */
  unscheduled: PlannedTopic[];
}

export interface PlanSession {
  date: string;
  minutes: number;
  topicIds: string[];
  activities: { reading: number; video: number; practice: number };
}

/** FR-53: how much longer or shorter studying a topic takes at each depth (DECISIONS.md D24). */
export const DEPTH_FACTOR: Record<Depth, number> = { quick_review: 0.5, standard: 1, deep: 1.5 };

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function weekdayOf(iso: string): keyof HoursPerWeekday {
  return WEEKDAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()]!;
}

/** Minutes for a topic at a depth, rounded to 5 minutes, at least 5. */
export function topicMinutes(standardMinutes: number, depth: Depth): number {
  return Math.max(5, Math.round((standardMinutes * DEPTH_FACTOR[depth]) / 5) * 5);
}

/** What the plan has to work with: the days, the topics that fit and those that do not (FR-60, FR-77). */
export function planFrame(input: PlanningInput): PlanFrame {
  // The plan runs from the student's today up to the exam (FR-51); without an exam date there is no day to plan.
  const lastDay = input.examDate ?? addDays(input.today, -1);
  const days: PlanFrame['days'] = [];
  for (let date = input.today; date <= lastDay; date = addDays(date, 1)) {
    const free = Math.floor((input.hoursPerWeekday[weekdayOf(date)] ?? 0) * 60) - (input.usedMinutes?.[date] ?? 0);
    days.push({ date, minutes: Math.max(0, free) });
  }
  const availableMinutes = days.reduce((n, d) => n + d.minutes, 0);

  const remaining = input.topics
    .filter((t) => t.priority !== 'excluded' && !t.completed)
    .map((t): PlannedTopic => ({ id: t.id, title: t.title, minutes: topicMinutes(t.standardMinutes, input.depth), priority: t.priority as 'normal' | 'high' }));
  const byPriority = [...remaining.filter((t) => t.priority === 'high'), ...remaining.filter((t) => t.priority === 'normal')];

  // FR-77: schedule what fits, priority topics first; a topic that does not fit is skipped, a later smaller one may still fit.
  const toSchedule: PlannedTopic[] = [];
  const unscheduled: PlannedTopic[] = [];
  let left = availableMinutes;
  for (const t of byPriority) {
    if (t.minutes <= left) {
      toSchedule.push(t);
      left -= t.minutes;
    } else {
      unscheduled.push(t);
    }
  }
  return { days, lastDay, requiredMinutes: remaining.reduce((n, t) => n + t.minutes, 0), availableMinutes, toSchedule, unscheduled };
}

/**
 * G18: every rule of a valid plan, checked in code. Returns the problems found
 * (empty when the plan is valid), in words the agent can act on when retried.
 */
export function planViolations(sessions: PlanSession[], frame: PlanFrame, input: Pick<PlanningInput, 'today' | 'learningStyle' | 'topics'>): string[] {
  const problems: string[] = [];
  const free = new Map(frame.days.map((d) => [d.date, d.minutes]));
  const allowed = new Set([...frame.toSchedule, ...frame.unscheduled].map((t) => t.id));
  const byId = new Map(input.topics.map((t) => [t.id, t]));
  const perDay = new Map<string, number>();
  const firstDate = new Map<string, string>();
  const totals = { reading: 0, video: 0, practice: 0 };

  for (const s of sessions) {
    if (s.date < input.today) problems.push(`session on ${s.date} is before today (${input.today})`);
    if (s.date > frame.lastDay) problems.push(`session on ${s.date} is after the last day of the plan (${frame.lastDay})`);
    if (s.minutes < 5) problems.push(`session on ${s.date} is shorter than 5 minutes`);
    const sum = s.activities.reading + s.activities.video + s.activities.practice;
    if (sum !== s.minutes) problems.push(`activities of the session on ${s.date} add up to ${sum}, not ${s.minutes}`);
    totals.reading += s.activities.reading;
    totals.video += s.activities.video;
    totals.practice += s.activities.practice;
    perDay.set(s.date, (perDay.get(s.date) ?? 0) + s.minutes);
    for (const id of s.topicIds) {
      const t = byId.get(id);
      if (!t) problems.push(`unknown topic id ${id}`);
      else if (t.priority === 'excluded') problems.push(`topic ${id} is excluded and must not be scheduled`);
      else if (t.completed) problems.push(`topic ${id} is already completed and must not be scheduled`);
      else if (!allowed.has(id)) problems.push(`topic ${id} must not be scheduled`);
      const first = firstDate.get(id);
      if (!first || s.date < first) firstDate.set(id, s.date);
    }
  }
  // FR-60: never more than the hours of that day.
  for (const [date, minutes] of perDay) {
    const max = free.get(date) ?? 0;
    if (minutes > max) problems.push(`${minutes} minutes planned on ${date}, only ${max} available`);
  }
  // Every topic that fits is scheduled, and gets its time.
  for (const t of frame.toSchedule) if (!firstDate.has(t.id)) problems.push(`topic ${t.id} (${t.title}) is not scheduled`);
  const planned = sessions.reduce((n, s) => n + s.minutes, 0);
  const needed = frame.toSchedule.reduce((n, t) => n + t.minutes, 0);
  if (planned < needed) problems.push(`the sessions give ${planned} minutes but the scheduled topics need ${needed}`);
  // FR-55: priority topics first — no other topic starts before every priority topic has started.
  const high = frame.toSchedule.filter((t) => t.priority === 'high').map((t) => firstDate.get(t.id)).filter((d): d is string => !!d);
  const normal = frame.toSchedule.filter((t) => t.priority === 'normal').map((t) => firstDate.get(t.id)).filter((d): d is string => !!d);
  if (high.length && normal.length) {
    const lastHigh = high.reduce((a, b) => (a > b ? a : b));
    const firstNormal = normal.reduce((a, b) => (a < b ? a : b));
    if (firstNormal < lastHigh) problems.push(`priority topics must start before the others (a normal topic starts on ${firstNormal}, a priority topic only on ${lastHigh})`);
  }
  // FR-54: the preferred way of learning gets the most time.
  const preferred = totals[input.learningStyle];
  for (const k of ['reading', 'video', 'practice'] as const) {
    if (k !== input.learningStyle && totals[k] > preferred) problems.push(`the plan gives more minutes to ${k} (${totals[k]}) than to the preferred ${input.learningStyle} (${preferred})`);
  }
  return problems;
}
