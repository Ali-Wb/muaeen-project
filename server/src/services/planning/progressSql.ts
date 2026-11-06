/**
 * FR-75, FR-9: one definition of progress for the status bar and the course
 * list (D31).
 *  - Completion counts the topics that are studied: leaves with material of
 *    their own that are not excluded (FR-55).
 *  - Behind: sessions of the current plan dated before the student's today
 *    that are not complete. Ahead: none behind, and a session dated after
 *    today already complete. Otherwise on schedule; 'none' without a plan or
 *    when the plan has no sessions (nothing to be on schedule with).
 * `ws` is the SQL expression of the workspace id, `today` of the student's date.
 */
export const STUDIED_TOPIC = `t.content_hash is not null and t.priority <> 'excluded' and not exists (select 1 from public.topics c where c.parent_id = t.id)`;

export function completionSql(ws: string): string {
  return `coalesce((select round(100.0 * count(*) filter (where t.completed_at is not null) / nullif(count(*), 0))::int
                      from public.topics t where t.workspace_id = ${ws} and ${STUDIED_TOPIC}), 0)`;
}

export function missedSql(ws: string, today: string): string {
  return `(select count(*)::int from public.study_sessions s join public.study_plans p on p.id = s.plan_id
            where p.workspace_id = ${ws} and p.is_current and s.completed_at is null and s.scheduled_date < ${today})`;
}

export function scheduleSql(ws: string, today: string): string {
  return `(case
     when not exists (select 1 from public.study_sessions s join public.study_plans p on p.id = s.plan_id
                       where p.workspace_id = ${ws} and p.is_current) then 'none'
     when ${missedSql(ws, today)} > 0 then 'behind'
     when exists (select 1 from public.study_sessions s join public.study_plans p on p.id = s.plan_id
                   where p.workspace_id = ${ws} and p.is_current and s.completed_at is not null and s.scheduled_date > ${today}) then 'ahead'
     else 'on' end)`;
}
