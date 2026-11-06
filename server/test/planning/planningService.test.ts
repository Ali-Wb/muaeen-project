import { describe, expect, it } from 'vitest';
import type { HoursPerWeekday } from '@muaeen/shared';
import { packPlan } from '../../src/agents/stubPlan';
import { addDays, planFrame, planViolations, topicMinutes, weekdayOf, type PlanningInput, type PlanTopic } from '../../src/services/planning/planningService';

/** G18: the Planning service's rules (FR-54, FR-55, FR-60, FR-77), with edge cases. */
const TODAY = '2026-11-08'; // a Sunday
const everyDay = (h: number): HoursPerWeekday => ({ sun: h, mon: h, tue: h, wed: h, thu: h, fri: h, sat: h });
const topic = (id: string, standardMinutes: number, extra: Partial<PlanTopic> = {}): PlanTopic => ({ id, title: `T ${id}`, standardMinutes, priority: 'normal', completed: false, ...extra });
const input = (over: Partial<PlanningInput>): PlanningInput => ({
  today: TODAY,
  examDate: addDays(TODAY, 13),
  hoursPerWeekday: everyDay(2),
  depth: 'standard',
  learningStyle: 'reading',
  topics: [topic('a', 60), topic('b', 90), topic('c', 30)],
  ...over,
});
const check = (i: PlanningInput, sessions = packPlan(planFrame(i), i.learningStyle)) => planViolations(sessions, planFrame(i), i);

describe('Planning service', () => {
  it('accepts a plan that keeps every rule', () => {
    const i = input({});
    expect(weekdayOf(TODAY)).toBe('sun');
    expect(check(i)).toEqual([]);
  });

  it('scales topic time by depth (FR-53)', () => {
    expect(topicMinutes(60, 'quick_review')).toBe(30);
    expect(topicMinutes(60, 'standard')).toBe(60);
    expect(topicMinutes(60, 'deep')).toBe(90);
    expect(topicMinutes(3, 'quick_review')).toBe(5);
    expect(planFrame(input({ depth: 'deep' })).requiredMinutes).toBe(270);
  });

  it('exam tomorrow: only today and tomorrow can be used', () => {
    const i = input({ examDate: addDays(TODAY, 1) });
    const f = planFrame(i);
    expect(f.days.map((d) => d.date)).toEqual([TODAY, addDays(TODAY, 1)]);
    expect(f.availableMinutes).toBe(240);
    expect(check(i)).toEqual([]);
    const late = [{ date: addDays(TODAY, 2), minutes: 30, topicIds: ['a'], activities: { reading: 30, video: 0, practice: 0 } }];
    expect(check(i, [...packPlan(f, 'reading'), ...late]).join()).toContain('after the last day');
  });

  it('exam date already passed: nothing can be planned', () => {
    const i = input({ examDate: addDays(TODAY, -1) });
    const f = planFrame(i);
    expect(f.days).toEqual([]);
    expect(f.toSchedule).toEqual([]);
    expect(f.unscheduled).toHaveLength(3);
    expect(check(i, [])).toEqual([]);
  });

  it('a day with 0 hours gets no session (FR-60)', () => {
    const hours = { ...everyDay(2), mon: 0 };
    const i = input({ hoursPerWeekday: hours });
    const f = planFrame(i);
    expect(f.days.find((d) => d.date === addDays(TODAY, 1))!.minutes).toBe(0);
    expect(packPlan(f, 'reading').some((s) => s.date === addDays(TODAY, 1))).toBe(false);
    const onMonday = [{ date: addDays(TODAY, 1), minutes: 30, topicIds: ['a'], activities: { reading: 30, video: 0, practice: 0 } }];
    expect(check(i, [...packPlan(f, 'reading'), ...onMonday]).join()).toContain('only 0 available');
  });

  it('never exceeds the hours of a day, counting several sessions', () => {
    const i = input({});
    const s = { minutes: 70, topicIds: ['a'], activities: { reading: 70, video: 0, practice: 0 } };
    expect(check(i, [{ date: TODAY, ...s }, { date: TODAY, ...s, topicIds: ['b'] }, { date: addDays(TODAY, 1), ...s, topicIds: ['c'] }]).join()).toContain('140 minutes planned on 2026-11-08, only 120 available');
  });

  it('more material than time: schedules what fits by priority and reports the rest (FR-77)', () => {
    const i = input({
      examDate: addDays(TODAY, 1), // 240 minutes
      topics: [topic('a', 120), topic('b', 120, { priority: 'high' }), topic('c', 90), topic('d', 30)],
    });
    const f = planFrame(i);
    expect(f.requiredMinutes).toBe(360);
    expect(f.availableMinutes).toBe(240);
    expect(f.toSchedule.map((t) => t.id)).toEqual(['b', 'a']); // priority first, then teaching order
    expect(f.unscheduled.map((t) => t.id)).toEqual(['c', 'd']);
    expect(check(i)).toEqual([]);
  });

  it('a smaller later topic still fits when a bigger one does not', () => {
    const f = planFrame(input({ examDate: TODAY, topics: [topic('a', 60), topic('b', 90), topic('c', 30)] }));
    expect(f.toSchedule.map((t) => t.id)).toEqual(['a', 'c']);
    expect(f.unscheduled.map((t) => t.id)).toEqual(['b']);
  });

  it('leaves out excluded and completed topics (FR-55, FR-56)', () => {
    const i = input({ topics: [topic('a', 60, { priority: 'excluded' }), topic('b', 60, { completed: true }), topic('c', 60)] });
    expect(planFrame(i).toSchedule.map((t) => t.id)).toEqual(['c']);
    const s = (id: string) => ({ date: TODAY, minutes: 20, topicIds: [id], activities: { reading: 20, video: 0, practice: 0 } });
    const problems = check(i, [s('a'), s('b'), { ...s('c'), minutes: 60, activities: { reading: 60, video: 0, practice: 0 } }]).join();
    expect(problems).toContain('topic a is excluded');
    expect(problems).toContain('topic b is already completed');
  });

  it('requires every topic that fits, with its time', () => {
    const i = input({});
    const plan = packPlan(planFrame(i), 'reading').filter((s) => !s.topicIds.includes('c'));
    const problems = check(i, plan).join();
    expect(problems).toContain('topic c (T c) is not scheduled');
    expect(problems).toContain('need 180');
  });

  it('priority topics start before the others (FR-55)', () => {
    const i = input({ topics: [topic('a', 60), topic('b', 60, { priority: 'high' })] });
    const reading = (date: string, id: string) => ({ date, minutes: 60, topicIds: [id], activities: { reading: 60, video: 0, practice: 0 } });
    expect(check(i, [reading(TODAY, 'b'), reading(addDays(TODAY, 1), 'a')])).toEqual([]);
    expect(check(i, [reading(TODAY, 'a'), reading(addDays(TODAY, 1), 'b')]).join()).toContain('priority topics must start before');
  });

  it('weights the preferred way of learning (FR-54, G3) and checks activity minutes', () => {
    const i = input({ learningStyle: 'video' });
    expect(check(i)).toEqual([]);
    const reading = packPlan(planFrame(i), 'reading');
    expect(check(i, reading).join()).toContain('more minutes to reading');
    const wrongSum = [{ date: TODAY, minutes: 60, topicIds: ['a'], activities: { reading: 10, video: 30, practice: 10 } }];
    expect(check(i, wrongSum).join()).toContain('add up to 50, not 60');
  });

  it('keeps time used by completed sessions out of the day (FR-56)', () => {
    const i = input({ usedMinutes: { [TODAY]: 90 } });
    expect(planFrame(i).days[0]!.minutes).toBe(30);
    expect(check(i)).toEqual([]);
  });

  it('plans nothing without an exam date (the plan runs up to the exam, FR-51), and never before today', () => {
    const none = planFrame(input({ examDate: null }));
    expect([none.days.length, none.toSchedule.length, none.availableMinutes]).toEqual([0, 0, 0]);
    const i = input({});
    const past = [{ date: addDays(TODAY, -1), minutes: 30, topicIds: ['a'], activities: { reading: 30, video: 0, practice: 0 } }];
    expect(check(i, [...packPlan(planFrame(i), 'reading'), ...past]).join()).toContain('before today');
  });

  it('rejects unknown topic ids', () => {
    const i = input({});
    expect(check(i, [...packPlan(planFrame(i), 'reading'), { date: TODAY, minutes: 0, topicIds: ['zzz'], activities: { reading: 0, video: 0, practice: 0 } }]).join()).toContain('unknown topic id zzz');
  });
});
