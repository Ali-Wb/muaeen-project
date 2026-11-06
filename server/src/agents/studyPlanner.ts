import { z } from 'zod';
import type { Depth, LearningStyle } from '@muaeen/shared';
import { SchemaViolation } from '../guard/contentIntegrityGuard';
import { planViolations, type PlanFrame, type PlanTopic } from '../services/planning/planningService';
import { BaseAgent, type AgentInput } from './agent';
import { DEPTH_WORDS } from './batchShared';

// ---------------------------------------------------------------- Study Planner (FR-54, FR-55, FR-60, G18)

export interface PlannerInput {
  frame: PlanFrame;
  today: string;
  examDate: string | null;
  depth: Depth;
  learningStyle: LearningStyle;
  /** Every topic, for the checks (excluded and completed ones too). */
  topics: PlanTopic[];
}

export const planSchema = z.strictObject({
  sessions: z.array(
    z.strictObject({
      date: z.iso.date(),
      minutes: z.int().min(1),
      topicIds: z.array(z.string()).min(1),
      activities: z.strictObject({ reading: z.int().min(0), video: z.int().min(0), practice: z.int().min(0) }),
    }),
  ),
});
export type PlanOutput = z.infer<typeof planSchema>;

export class StudyPlanner extends BaseAgent<PlannerInput, PlanOutput> {
  protected readonly name = 'study_planner' as const;
  protected readonly mode = 'batch' as const;
  protected readonly template = { name: 'study_planner', version: 2 };
  protected readonly schema = planSchema;
  protected promptVariables({ data }: AgentInput<PlannerInput>) {
    const f = data.frame;
    return {
      today: data.today,
      lastDay: f.lastDay,
      examDate: data.examDate ?? 'not set (the plan covers four weeks)',
      depth: DEPTH_WORDS[data.depth],
      learningStyle: data.learningStyle,
      days: f.days.filter((d) => d.minutes > 0).map((d) => `${d.date}: ${d.minutes}`).join('\n') || '(no free time)',
      topics: f.toSchedule.map((t) => `${t.id} | ${t.title} | ${t.minutes} | ${t.priority}`).join('\n'),
      leftOut: f.unscheduled.length ? f.unscheduled.map((t) => `${t.id} | ${t.title}`).join('\n') : '(none)',
    };
  }
  /** G18: the Planning service checks every rule; a violation is invalid output (FR-61). */
  protected override validate(raw: string, input: AgentInput<PlannerInput>): PlanOutput {
    const plan = super.validate(raw, input);
    const problems = planViolations(plan.sessions, input.data.frame, { today: input.data.today, learningStyle: input.data.learningStyle, topics: input.data.topics });
    if (problems.length) throw new SchemaViolation(`The plan breaks the rules: ${problems.slice(0, 12).join('; ')}`);
    return plan;
  }
}
