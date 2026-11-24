import { StudyConfig as DomainStudyConfig, type Day } from './../domain';
import type { Pool } from 'pg';
import { completionSql, missedSql, scheduleSql } from './planning/progressSql';
import type { CreateWorkspaceRequest, StudyConfig, UpdateWorkspaceRequest, WorkspaceSummary } from '@muaeen/shared';

/**
 * Workspace service (Arch §5.2; FR-8..FR-10, FR-51..FR-54). Every query is
 * limited to the authenticated student's rows (FR-5, G13); a workspace that is
 * not theirs behaves exactly like one that does not exist.
 */
/** FR-9, FR-75: the course with its exam date, completion and schedule status, for the student's `today` ($T). */
const summary = (today: string) => `
  select w.id, w.course_title as "courseTitle", w.faculty, w.course_code as "courseCode", w.status, w.archived,
         to_char(c.exam_date, 'YYYY-MM-DD') as "examDate",
         ${completionSql('w.id')} as completion,
         ${scheduleSql('w.id', today)} as schedule,
         ${missedSql('w.id', today)} as "missedSessions",
         w.created_at as "createdAt"
  from public.workspaces w
  left join public.study_configs c on c.workspace_id = w.id`;

const utcToday = () => new Date().toISOString().slice(0, 10);

const CONFIG = `select to_char(exam_date, 'YYYY-MM-DD') as "examDate", hours_per_weekday as "hoursPerWeekday",
                       depth, learning_style as "learningStyle"
                from public.study_configs where workspace_id = $1 and user_id = $2`;

export function createWorkspaceService(pool: Pool) {
  return {
    async list(userId: string, today = utcToday()): Promise<WorkspaceSummary[]> {
      const r = await pool.query<WorkspaceSummary>(`${summary('$2::date')} where w.user_id = $1 order by w.archived, w.created_at desc`, [userId, today]);
      return r.rows;
    },

    async get(userId: string, id: string, today = utcToday()): Promise<WorkspaceSummary | null> {
      const r = await pool.query<WorkspaceSummary>(`${summary('$3::date')} where w.id = $1 and w.user_id = $2`, [id, userId, today]);
      return r.rows[0] ?? null;
    },

    /** Creates the workspace and its study settings with defaults, in one transaction. */
    async create(userId: string, input: CreateWorkspaceRequest): Promise<WorkspaceSummary> {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const w = await client.query<{ id: string }>(
          `insert into public.workspaces (user_id, course_title, faculty, course_code) values ($1, $2, $3, $4) returning id`,
          [userId, input.courseTitle, input.faculty ?? null, input.courseCode ?? null],
        );
        const id = w.rows[0]!.id;
        await client.query(`insert into public.study_configs (workspace_id, user_id) values ($1, $2)`, [id, userId]);
        await client.query('commit');
        return (await this.get(userId, id))!;
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }
    },

    async update(userId: string, id: string, input: UpdateWorkspaceRequest): Promise<WorkspaceSummary | null> {
      const sets: string[] = [];
      const values: unknown[] = [id, userId];
      const add = (column: string, value: unknown) => {
        values.push(value);
        sets.push(`${column} = $${values.length}`);
      };
      if (input.courseTitle !== undefined) add('course_title', input.courseTitle);
      if (input.faculty !== undefined) add('faculty', input.faculty);
      if (input.courseCode !== undefined) add('course_code', input.courseCode);
      if (input.archived !== undefined) add('archived', input.archived);
      if (sets.length) {
        const r = await pool.query(`update public.workspaces set ${sets.join(', ')}, updated_at = now() where id = $1 and user_id = $2`, values);
        if (r.rowCount === 0) return null;
      }
      return this.get(userId, id);
    },

    /**
     * Deletes the workspace and, through the cascades, everything in it (FR-10).
     * Returns the Storage paths of its files so the caller can remove them.
     */
    async delete(userId: string, id: string): Promise<string[] | null> {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const owned = await client.query(`select 1 from public.workspaces where id = $1 and user_id = $2 for update`, [id, userId]);
        if (owned.rowCount === 0) {
          await client.query('rollback');
          return null;
        }
        const files = await client.query<{ path: string }>(
          `select storage_path as path from public.documents where workspace_id = $1 and user_id = $2
           union all
           select storage_path from public.recordings where workspace_id = $1 and user_id = $2 and storage_path is not null`,
          [id, userId],
        );
        await client.query(`delete from public.workspaces where id = $1 and user_id = $2`, [id, userId]);
        await client.query('commit');
        return files.rows.map((f) => f.path);
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }
    },

    async getConfig(userId: string, id: string): Promise<StudyConfig | null> {
      const r = await pool.query<StudyConfig>(CONFIG, [id, userId]);
      return r.rows[0] ?? null;
    },

    /** Saves the study settings; FR-51: an exam date before the student's today is refused. */
    async setConfig(userId: string, id: string, config: StudyConfig, today: string): Promise<StudyConfig | null | 'exam_date_in_past'> {
      // FR-51, FR-52: the rule lives on the domain class (UML Class Diagram 1).
      const rule = new DomainStudyConfig(config.examDate ? new Date(`${config.examDate}T00:00:00`) : null, new Map(Object.entries(config.hoursPerWeekday ?? {}).map(([d, h]) => [d as Day, Number(h)])));
      if (!rule.validate(new Date(`${today}T12:00:00`))) return 'exam_date_in_past';
      const r = await pool.query(
        `update public.study_configs
           set exam_date = $3, hours_per_weekday = $4, depth = $5, learning_style = $6, updated_at = now()
         where workspace_id = $1 and user_id = $2`,
        [id, userId, config.examDate, JSON.stringify(config.hoursPerWeekday), config.depth, config.learningStyle],
      );
      if (r.rowCount === 0) return null;
      return this.getConfig(userId, id);
    },
  };
}

export type WorkspaceService = ReturnType<typeof createWorkspaceService>;
