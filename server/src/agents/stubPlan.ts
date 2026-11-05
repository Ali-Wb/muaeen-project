import type { LearningStyle } from '@muaeen/shared';
import type { PlanFrame, PlanSession } from '../services/planning/planningService';

/**
 * A simple packer used by the STUB Study Planner and by tests: fills each day's
 * free minutes with the topics in order, splitting a topic over days when needed.
 * Not used with a real model; the real plan comes from the Study Planner agent.
 */
export function packPlan(frame: PlanFrame, style: LearningStyle): PlanSession[] {
  const sessions: PlanSession[] = [];
  const queue = frame.toSchedule.map((t) => ({ id: t.id, left: t.minutes }));
  for (const day of frame.days) {
    let free = day.minutes;
    while (queue.length && free >= 5) {
      const t = queue[0]!;
      const minutes = Math.min(free, t.left);
      if (minutes < 5 && t.left >= 5) break;
      sessions.push({ date: day.date, minutes, topicIds: [t.id], activities: split(minutes, style) });
      free -= minutes;
      t.left -= minutes;
      if (t.left <= 0) queue.shift();
    }
  }
  return sessions;
}

/** Half to the preferred activity, the rest shared by the other two. */
export function split(minutes: number, style: LearningStyle): PlanSession['activities'] {
  const main = Math.ceil(minutes / 2);
  const rest = minutes - main;
  const a = Math.floor(rest / 2);
  const out: PlanSession['activities'] = { reading: 0, video: 0, practice: 0 };
  const others = (['reading', 'video', 'practice'] as const).filter((k) => k !== style);
  out[style] = main;
  out[others[0]!] = a;
  out[others[1]!] = rest - a;
  return out;
}
