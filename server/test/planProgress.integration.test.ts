import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PlanSummary } from '@muaeen/shared';
import type { TokenVerifier } from '../src/adapters/supabaseAuth';
import { createTestDatabase, hasLocalTestDatabase, type TestDatabase } from '../src/db/testDatabase';
import { MemoryQuranRepository } from './helpers/memoryQuranRepository';
import { createApp } from '../src/interface/http/app';
import { createJobStore } from '../src/jobs/jobStore';
import { createProcessingService } from '../src/services/orchestrator/processingService';
import { planFrame } from '../src/services/planning/planningService';
import { createStudyService } from '../src/services/studyService';
import { createUserService } from '../src/services/userService';
import { createWorkspaceService } from '../src/services/workspaceService';

/**
 * Progress and replanning with an injected "today" (FR-55, FR-56, FR-74..FR-77,
 * FR-9): missed sessions make the student behind; completing them, or a
 * later session, changes the status; priorities mark the plan for
 * regeneration; a regenerated plan starts today and still ends on the exam date.
 */
const A = { id: '00000000-0000-4000-8000-0000000000a1', email: 'a@example.edu' };
const B = { id: '00000000-0000-4000-8000-0000000000b2', email: 'b@example.edu' };
const verifier: TokenVerifier = { verify: async (t) => (t === 'token-a' ? A : t === 'token-b' ? B : null) };
const TODAY = '2026-03-10';

describe.skipIf(!hasLocalTestDatabase)('plan progress (local PostgreSQL, injected today)', () => {
  let db: TestDatabase;
  let pool: pg.Pool;
  let app: ReturnType<typeof createApp>;
  let study: ReturnType<typeof createStudyService>;
  let processing: ReturnType<typeof createProcessingService>;
  let workspaces: ReturnType<typeof createWorkspaceService>;
  const ids: Record<string, string> = {};
  const one = async (sql: string, params: unknown[]) => (await pool.query<{ id: string }>(sql, params)).rows[0]!.id;
  const as = (token: string) => ({
    get: (u: string) => request(app).get(u).set('Authorization', `Bearer ${token}`),
    patch: (u: string) => request(app).patch(u).set('Authorization', `Bearer ${token}`),
  });
  const status = async (today = TODAY) => (await study.environment(A.id, ids.ws!, today))!.progress;

  beforeAll(async () => {
    db = await createTestDatabase('planprogress');
    await db.client.query(`insert into auth.users (id, email) values ($1, $2), ($3, $4)`, [A.id, A.email, B.id, B.email]);
    pool = new pg.Pool({ connectionString: db.url });
    study = createStudyService(pool, new MemoryQuranRepository([]));
    workspaces = createWorkspaceService(pool);
    processing = createProcessingService(pool, createJobStore(pool), { enqueueRun: async () => 'job', enqueueAgentRetry: async () => undefined });
    app = createApp({ verifier, users: createUserService(pool), study, processing, workspaces, storage: { remove: async () => undefined } });
    await as('token-a').get('/api/me');
    await as('token-b').get('/api/me');
    const ws = (await workspaces.create(A.id, { courseTitle: 'Fiqh' })).id;
    ids.ws = ws;
    await pool.query(`update public.study_configs set exam_date = '2026-03-20' where workspace_id = $1`, [ws]);
    ids.chapter = await one(`insert into public.topics (user_id, workspace_id, title, position) values ($1, $2, 'الباب', 0) returning id`, [A.id, ws]);
    for (const [k, pos] of [['t1', 1], ['t2', 2], ['t3', 3]] as const)
      ids[k] = await one(`insert into public.topics (user_id, workspace_id, parent_id, title, position, content_hash) values ($1, $2, $3, $4, $5, 'h') returning id`, [A.id, ws, ids.chapter, k, pos]);
    const plan = await one(`insert into public.study_plans (user_id, workspace_id, version, is_current, generated_at) values ($1, $2, 1, true, now()) returning id`, [A.id, ws]);
    const session = async (date: string, topic: string) => {
      const id = await one(
        `insert into public.study_sessions (user_id, workspace_id, plan_id, scheduled_date, duration_minutes, activities) values ($1, $2, $3, $4, 60, '{"reading":30,"video":10,"practice":20}') returning id`,
        [A.id, ws, plan, date],
      );
      await pool.query(`insert into public.session_topics (session_id, topic_id, user_id, workspace_id) values ($1, $2, $3, $4)`, [id, topic, A.id, ws]);
      return id;
    };
    ids.s1 = await session('2026-03-08', ids.t1!); // two days before "today"
    ids.s2 = await session('2026-03-10', ids.t2!); // "today"
    ids.s3 = await session('2026-03-12', ids.t3!);
  });
  afterAll(async () => {
    await pool?.end();
    await db?.drop();
  });

  it('a session dated before today and not complete makes the student behind, in the status bar and the course list (FR-75, FR-9)', async () => {
    expect(await status()).toEqual({ completedTopics: 0, totalTopics: 3, schedule: 'behind', missedSessions: 1 });
    expect((await status('2026-03-07')).schedule).toBe('on'); // before the first session nothing is missed
    expect((await status('2026-03-13')).missedSessions).toBe(3); // days later, every passed session is missed
    const [w] = await workspaces.list(A.id, TODAY);
    expect(w).toMatchObject({ schedule: 'behind', missedSessions: 1, completion: 0, examDate: '2026-03-20' });
    const plan = (await processing.currentPlan(A.id, ids.ws!, TODAY)) as PlanSummary;
    expect(plan.missedSessions).toBe(1); // FR-76: the plan view offers to regenerate
    expect(plan.sessions.map((s) => [s.date, s.topics.map((t) => t.title), s.activities])).toEqual([
      ['2026-03-08', ['t1'], { reading: 30, video: 10, practice: 20 }],
      ['2026-03-10', ['t2'], { reading: 30, video: 10, practice: 20 }],
      ['2026-03-12', ['t3'], { reading: 30, video: 10, practice: 20 }],
    ]);
  });

  it('marking sessions and topics complete and undoing it changes the status (FR-74, FR-75)', async () => {
    await as('token-b').patch(`/api/sessions/${ids.s1}`).send({ completed: true }).expect(404);
    await as('token-a').patch(`/api/sessions/${ids.s1}`).send({ completed: 'yes' }).expect(400);
    await as('token-a').patch(`/api/sessions/${ids.s1}`).send({ completed: true }).expect(200);
    expect((await status()).schedule).toBe('on');
    await as('token-a').patch(`/api/sessions/${ids.s3}`).send({ completed: true }).expect(200);
    expect((await status()).schedule).toBe('ahead');
    await as('token-a').patch(`/api/sessions/${ids.s3}`).send({ completed: false }).expect(200);
    expect((await status()).schedule).toBe('on');
    await as('token-a').patch(`/api/topics/${ids.t1}`).send({ completed: true }).expect(200);
    expect(await status()).toMatchObject({ completedTopics: 1, totalTopics: 3 });
    expect((await workspaces.list(A.id, TODAY))[0]!.completion).toBe(33);
  });

  it('a plan with no sessions (no study time set) is not "on schedule" (audit D-6)', async () => {
    const ws2 = (await pool.query<{ id: string }>(`insert into public.workspaces (user_id, course_title) values ($1, 'Empty plan') returning id`, [A.id])).rows[0]!.id;
    await pool.query(`insert into public.topics (user_id, workspace_id, title, position, content_hash) values ($1, $2, 't', 0, 'h')`, [A.id, ws2]);
    await pool.query(`insert into public.study_plans (user_id, workspace_id, version, is_current, generated_at) values ($1, $2, 1, true, now())`, [A.id, ws2]);
    expect((await study.environment(A.id, ws2, TODAY))!.progress.schedule).toBe('none');
    expect((await workspaces.list(A.id, TODAY)).find((w) => w.id === ws2)?.schedule).toBe('none');
  });

  it('priority and excluded can be set (a chapter sets its topics) and mark the plan for regeneration (FR-55, FR-56)', async () => {
    await new Promise((r) => setTimeout(r, 20));
    await as('token-a').patch(`/api/topics/${ids.t3}`).send({ priority: 'excluded' }).expect(200);
    expect(await status()).toMatchObject({ totalTopics: 2 }); // an excluded topic does not count
    expect(((await processing.currentPlan(A.id, ids.ws!, TODAY)) as PlanSummary).settingsChanged).toBe(true);
    await as('token-a').patch(`/api/topics/${ids.chapter}`).send({ priority: 'high' }).expect(200);
    const pr = await pool.query(`select title, priority from public.topics where workspace_id = $1 order by position`, [ids.ws]);
    expect(pr.rows.map((r) => r.priority)).toEqual(['high', 'high', 'high', 'high']);
    await as('token-a').patch(`/api/topics/${ids.t1}`).send({ priority: 'urgent' }).expect(400);
    await as('token-a').patch(`/api/topics/${ids.t1}`).send({}).expect(400);
    await as('token-b').patch(`/api/topics/${ids.t1}`).send({ priority: 'high' }).expect(404);
  });

  it('a plan regenerated after missed sessions starts today and ends on the same exam date (FR-76); a plan that cannot fit is reported (FR-77)', () => {
    const topics = [
      { id: 'a', title: 'a', standardMinutes: 60, priority: 'high' as const, completed: false },
      { id: 'b', title: 'b', standardMinutes: 60, priority: 'normal' as const, completed: false },
      { id: 'c', title: 'c', standardMinutes: 60, priority: 'normal' as const, completed: true },
    ];
    const hours = { sat: 1, sun: 1, mon: 1, tue: 1, wed: 1, thu: 1, fri: 1 };
    const frame = planFrame({ today: '2026-03-18', examDate: '2026-03-20', hoursPerWeekday: hours, depth: 'standard', learningStyle: 'reading', topics });
    expect(frame.days.map((d) => d.date)).toEqual(['2026-03-18', '2026-03-19', '2026-03-20']);
    expect(frame.toSchedule.map((t) => t.id)).toEqual(['a', 'b']); // completed topics are not planned again
    const tight = planFrame({ today: '2026-03-20', examDate: '2026-03-20', hoursPerWeekday: hours, depth: 'standard', learningStyle: 'reading', topics });
    expect(tight.toSchedule.map((t) => t.id)).toEqual(['a']); // the priority topic first
    expect(tight.unscheduled.map((t) => t.id)).toEqual(['b']);
    expect(tight.requiredMinutes).toBeGreaterThan(tight.availableMinutes);
  });
});

describe.skipIf(!hasLocalTestDatabase)('plan export (FR-78)', () => {
  let db: TestDatabase;
  let pool: pg.Pool;
  let app: ReturnType<typeof createApp>;
  let ws: string;
  const as = (token: string) => (u: string) => request(app).get(u).set('Authorization', `Bearer ${token}`).buffer(true).parse((res, cb) => {
    const parts: Buffer[] = [];
    res.on('data', (c: Buffer) => parts.push(c));
    res.on('end', () => cb(null, Buffer.concat(parts)));
  });

  beforeAll(async () => {
    db = await createTestDatabase('planexport');
    await db.client.query(`insert into auth.users (id, email) values ($1, $2), ($3, $4)`, [A.id, A.email, B.id, B.email]);
    pool = new pg.Pool({ connectionString: db.url });
    const workspaces = createWorkspaceService(pool);
    const processing = createProcessingService(pool, createJobStore(pool), { enqueueRun: async () => 'job', enqueueAgentRetry: async () => undefined });
    app = createApp({ verifier, users: createUserService(pool), processing, workspaces, storage: { remove: async () => undefined } });
    await createUserService(pool).ensure(A.id, A.email);
    await createUserService(pool).ensure(B.id, B.email);
    ws = (await workspaces.create(A.id, { courseTitle: 'أصولُ الفِقْهِ', courseCode: 'USUL-101' })).id;
    await pool.query(`update public.study_configs set exam_date = '2026-12-20' where workspace_id = $1`, [ws]);
    const topic = (await pool.query(`insert into public.topics (user_id, workspace_id, title, content_hash) values ($1, $2, 'تعريفُ الفِقْهِ، لغةً واصطلاحًا; and more', 'h') returning id`, [A.id, ws])).rows[0].id;
    const plan = (await pool.query(`insert into public.study_plans (user_id, workspace_id, version, is_current) values ($1, $2, 1, true) returning id`, [A.id, ws])).rows[0].id;
    for (const [date, min] of [['2026-12-01', 90], ['2026-12-02', 45]] as const) {
      const s = (await pool.query(
        `insert into public.study_sessions (user_id, workspace_id, plan_id, scheduled_date, duration_minutes, activities) values ($1, $2, $3, $4, $5, '{"reading":30,"video":0,"practice":15}') returning id`,
        [A.id, ws, plan, date, min],
      )).rows[0].id;
      await pool.query(`insert into public.session_topics (session_id, topic_id, user_id, workspace_id) values ($1, $2, $3, $4)`, [s, topic, A.id, ws]);
    }
  });
  afterAll(async () => {
    await pool?.end();
    await db?.drop();
  });

  it('iCalendar: one valid all-day event per session, folded and escaped (RFC 5545)', async () => {
    const res = await as('token-a')(`/api/workspaces/${ws}/export?format=ics&lang=ar`).expect(200);
    expect(res.headers['content-type']).toMatch(/^text\/calendar/u);
    expect(res.headers['content-disposition']).toMatch(/filename\*=UTF-8''/u);
    const text = (res.body as Buffer).toString('utf8');
    expect(text.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    expect(text.includes('\n') && !/[^\r]\n/u.test(text)).toBe(true); // CRLF only
    const ICAL = (await import('ical.js')).default;
    const cal = new ICAL.Component(ICAL.parse(text));
    expect(cal.getFirstPropertyValue('version')).toBe('2.0');
    expect(cal.getFirstPropertyValue('prodid')).toBeTruthy();
    const events = cal.getAllSubcomponents('vevent').map((e) => new ICAL.Event(e));
    expect(events.map((e) => e.startDate.toString())).toEqual(['2026-12-01', '2026-12-02']);
    expect(events.every((e) => e.startDate.isDate && e.uid && e.component.getFirstPropertyValue('dtstamp'))).toBe(true);
    expect(events[0]!.summary).toBe('دراسة 1 س 30 د — أصولُ الفِقْهِ');
    expect(text).toContain('واصطلاحًا\\; and more'); // the semicolon is escaped in the file (RFC 5545 §3.3.11)
    expect(events[0]!.description).toContain('تعريفُ الفِقْهِ، لغةً واصطلاحًا; and more'); // and read back exactly
    expect(new Set(events.map((e) => e.uid)).size).toBe(2);
  });

  it('PDF: a readable document with the Arabic font embedded, in either language; others get 404', async () => {
    for (const lang of ['ar', 'en']) {
      const res = await as('token-a')(`/api/workspaces/${ws}/export?format=pdf&lang=${lang}`).expect(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      const pdf = res.body as Buffer;
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(pdf.toString('latin1')).toMatch(/NotoNaskhArabic/u);
      const { extractText, getDocumentProxy } = await import('unpdf');
      const doc = await getDocumentProxy(new Uint8Array(pdf));
      const { text } = await extractText(doc, { mergePages: true });
      expect(text).toContain('2026');
    }
    await as('token-b')(`/api/workspaces/${ws}/export?format=pdf`).expect(404);
    await as('token-a')(`/api/workspaces/${ws}/export?format=docx`).expect(400);
  });
});
