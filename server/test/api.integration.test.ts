import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FileStorage } from '../src/adapters/storage';
import type { TokenVerifier } from '../src/adapters/supabaseAuth';
import { createTestDatabase, hasLocalTestDatabase, type TestDatabase } from '../src/db/testDatabase';
import { createJobStore } from '../src/jobs/jobStore';
import { runJob } from '../src/jobs/runner';
import { createApp } from '../src/interface/http/app';
import { createMaterialService } from '../src/services/materials/materialService';
import { createUserService } from '../src/services/userService';
import { createWorkspaceService } from '../src/services/workspaceService';

/**
 * Workspaces, settings, uploads, ownership, deletion and job progress through
 * the real HTTP API on a throw-away local database. Storage is an in-memory
 * stand-in so the test can see exactly which files exist.
 */
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const A = { id: '00000000-0000-4000-8000-0000000000a1', email: 'a@example.edu' };
const B = { id: '00000000-0000-4000-8000-0000000000b2', email: 'b@example.edu' };
const verifier: TokenVerifier = { verify: async (t) => (t === 'token-a' ? A : t === 'token-b' ? B : null) };

describe.skipIf(!hasLocalTestDatabase)('API (local PostgreSQL)', () => {
  let db: TestDatabase;
  let pool: pg.Pool;
  const files = new Map<string, Buffer>();
  const storage: FileStorage = {
    async upload(p, data) {
      files.set(p, data);
    },
    async download(p) {
      const f = files.get(p);
      if (!f) throw new Error('missing');
      return f;
    },
    async signedUrl(p, seconds, downloadAs) {
      return `https://storage.test/${p}?expires=${seconds}${downloadAs ? `&download=${encodeURIComponent(downloadAs)}` : ''}`;
    },
    async remove(paths) {
      for (const p of paths) files.delete(p);
    },
  };
  const enqueued: string[] = [];
  let queueDown = false;
  let app: ReturnType<typeof createApp>;
  const as = (token: string) => ({
    get: (u: string) => request(app).get(u).set('Authorization', `Bearer ${token}`),
    post: (u: string) => request(app).post(u).set('Authorization', `Bearer ${token}`),
    put: (u: string) => request(app).put(u).set('Authorization', `Bearer ${token}`),
    patch: (u: string) => request(app).patch(u).set('Authorization', `Bearer ${token}`),
    del: (u: string) => request(app).delete(u).set('Authorization', `Bearer ${token}`),
  });

  beforeAll(async () => {
    db = await createTestDatabase('api');
    await db.client.query(`insert into auth.users (id, email) values ($1, $2), ($3, $4)`, [A.id, A.email, B.id, B.email]);
    pool = new pg.Pool({ connectionString: db.url });
    const jobs = createJobStore(pool);
    const materials = createMaterialService(pool, storage);
    app = createApp({
      verifier,
      users: createUserService(pool),
      workspaces: createWorkspaceService(pool),
      materials,
      jobs,
      storage,
      maxUploadBytes: 64 * 1024, // small limit so the too-large case is cheap to test
      enqueue: async (input) => {
        if (queueDown) throw new Error('queue unavailable');
        const id = await jobs.create({ ...input, steps: ['extract', 'embed', 'finish'] });
        enqueued.push(id);
        return id;
      },
    });
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
    await db?.drop();
  });

  let wsId = '';

  it('creates a workspace with title and optional faculty / code (FR-8) and lists it (FR-9)', async () => {
    const created = await as('token-a').post('/api/workspaces').send({ courseTitle: '  أصول الفقه ١ ', faculty: 'الشريعة', courseCode: 'USUL-101' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ courseTitle: 'أصول الفقه ١', faculty: 'الشريعة', courseCode: 'USUL-101', archived: false, examDate: null, completion: 0 });
    wsId = created.body.id;
    const minimal = await as('token-a').post('/api/workspaces').send({ courseTitle: 'Hadith' });
    expect(minimal.body).toMatchObject({ faculty: null, courseCode: null });
    const list = await as('token-a').get('/api/workspaces');
    expect(list.body.map((w: { courseTitle: string }) => w.courseTitle).sort()).toEqual(['Hadith', 'أصول الفقه ١']);
  });

  it('validates input (NFR-18)', async () => {
    for (const body of [{}, { courseTitle: '   ' }, { courseTitle: 'x'.repeat(201) }, { courseTitle: 'ok', owner: B.id }]) {
      expect((await as('token-a').post('/api/workspaces').send(body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it('renames and archives (FR-10)', async () => {
    const renamed = await as('token-a').patch(`/api/workspaces/${wsId}`).send({ courseTitle: 'أصول الفقه' });
    expect(renamed.body.courseTitle).toBe('أصول الفقه');
    const archived = await as('token-a').patch(`/api/workspaces/${wsId}`).send({ archived: true });
    expect(archived.body.archived).toBe(true);
    await as('token-a').patch(`/api/workspaces/${wsId}`).send({ archived: false });
  });

  it('stores study settings; rejects past exam dates and bad hours (FR-51..FR-54, NFR-18)', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const future = new Date(Date.now() + 40 * 86400_000).toISOString().slice(0, 10);
    const hours = { sat: 2, sun: 2, mon: 1.5, tue: 0, wed: 3, thu: 0, fri: 1 };
    const ok = await as('token-a').put(`/api/workspaces/${wsId}/config`).set('X-Time-Zone', 'Asia/Riyadh').send({ examDate: future, hoursPerWeekday: hours, depth: 'deep', learningStyle: 'practice' });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ examDate: future, hoursPerWeekday: hours, depth: 'deep', learningStyle: 'practice' });
    expect((await as('token-a').get('/api/workspaces')).body.find((w: { id: string }) => w.id === wsId).examDate).toBe(future);

    const past = new Date(Date.now() - 3 * 86400_000).toISOString().slice(0, 10);
    const rejected = await as('token-a').put(`/api/workspaces/${wsId}/config`).send({ examDate: past, hoursPerWeekday: hours, depth: 'standard', learningStyle: 'video' });
    expect(rejected.status).toBe(400);
    expect(rejected.body.error.message).toBe('exam_date_in_past');
    expect(today >= past).toBe(true);

    for (const bad of [{ ...hours, mon: 25 }, { ...hours, mon: -1 }, { ...hours, mon: 1.3 }, { mon: 1 }]) {
      const r = await as('token-a').put(`/api/workspaces/${wsId}/config`).send({ examDate: null, hoursPerWeekday: bad, depth: 'standard', learningStyle: 'video' });
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
  });

  let docId = '';
  it('uploads a PDF, stores it unchanged and starts ingestion (FR-11, FR-19, G6)', async () => {
    const pdf = readFileSync(path.join(FIX, 'arabic-pdfkit.pdf'));
    const r = await as('token-a').post(`/api/workspaces/${wsId}/documents`).attach('file', pdf, 'محاضرة ١.pdf');
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ kind: 'document', item: { fileName: 'محاضرة ١.pdf', fileType: 'pdf', extractionStatus: 'pending', sizeBytes: pdf.length } });
    docId = r.body.item.id;
    expect(r.body.item.jobId).toBe(enqueued.at(-1));
    const stored = [...files.entries()].find(([p]) => p.includes(docId));
    expect(stored?.[1].equals(pdf)).toBe(true);
    expect(stored?.[0].startsWith(`${A.id}/${wsId}/`)).toBe(true);
  });

  it('refuses unsupported, disguised, duplicate, empty and too-large files with a reason (FR-13)', async () => {
    const txt = readFileSync(path.join(FIX, 'not-a-document.txt'));
    const unsupported = await as('token-a').post(`/api/workspaces/${wsId}/documents`).attach('file', txt, 'notes.txt');
    expect([unsupported.status, unsupported.body.error.code]).toEqual([415, 'unsupported_type']);
    const disguised = await as('token-a').post(`/api/workspaces/${wsId}/documents`).attach('file', txt, 'lecture.pdf');
    expect(disguised.body.error.code).toBe('unsupported_type');
    const dup = await as('token-a').post(`/api/workspaces/${wsId}/documents`).attach('file', readFileSync(path.join(FIX, 'arabic-pdfkit.pdf')), 'copy.pdf');
    expect([dup.status, dup.body.error.code]).toEqual([409, 'duplicate_file']);
    const audioAsDoc = await as('token-a').post(`/api/workspaces/${wsId}/recordings`).attach('file', readFileSync(path.join(FIX, 'arabic-pages.docx')), 'x.docx');
    expect(audioAsDoc.body.error.code).toBe('wrong_kind');
    const big = await as('token-a').post(`/api/workspaces/${wsId}/documents`).attach('file', Buffer.alloc(70 * 1024, 1), 'big.pdf');
    expect([big.status, big.body.error.code, big.body.error.limitMb]).toEqual([413, 'file_too_large', 0]);
    // A malformed request (two files, an extra field) is refused as such, not answered with a server error (audit B-9).
    const two = await as('token-a').post(`/api/workspaces/${wsId}/documents`).attach('file', txt, 'a.pdf').attach('file', txt, 'b.pdf');
    expect([two.status, two.body.error.code]).toEqual([400, 'bad_request']);
    const field = await as('token-a').post(`/api/workspaces/${wsId}/documents`).field('note', 'x').attach('file', txt, 'a.pdf');
    expect([field.status, field.body.error.code]).toEqual([400, 'bad_request']);
  });

  it('keeps no file when its processing cannot be queued, so the same file can be uploaded again (audit B-2)', async () => {
    const ws = (await as('token-a').post('/api/workspaces').send({ courseTitle: 'Queue test' })).body.id as string;
    const pdf = readFileSync(path.join(FIX, 'arabic-pdfkit.pdf'));
    const before = files.size;
    queueDown = true;
    await as('token-a').post(`/api/workspaces/${ws}/documents`).attach('file', pdf, 'q.pdf').expect(500);
    queueDown = false;
    expect((await pool.query(`select count(*)::int as n from public.documents where workspace_id = $1`, [ws])).rows[0].n).toBe(0);
    expect(files.size).toBe(before);
    await as('token-a').post(`/api/workspaces/${ws}/documents`).attach('file', pdf, 'q.pdf').expect(201);
  });

  it('uploads audio as an uploaded recording (FR-12)', async () => {
    const frame = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(413)]);
    const r = await as('token-a').post(`/api/workspaces/${wsId}/recordings`).attach('file', Buffer.concat([frame, frame, frame]), 'lecture.mp3');
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ kind: 'recording', item: { mode: 'uploaded', transcriptionStatus: 'pending' } });
  });

  it('gives a time-limited link: PDF inline, DOCX as a download (FR-19, NFR-16)', async () => {
    const link = await as('token-a').get(`/api/workspaces/${wsId}/documents/${docId}/file`);
    expect(link.body.disposition).toBe('inline');
    expect(link.body.url).toContain('expires=600');
    const docx = await as('token-a').post(`/api/workspaces/${wsId}/documents`).attach('file', readFileSync(path.join(FIX, 'arabic-pages.docx')), 'ملخص.docx');
    const dl = await as('token-a').get(`/api/workspaces/${wsId}/documents/${docx.body.item.id}/file`);
    expect(dl.body.disposition).toBe('attachment');
    expect(dl.body.url).toContain(encodeURIComponent('ملخص.docx'));
  });

  it("denies another student every route on this workspace, its files and its jobs (FR-5)", async () => {
    const jobId = enqueued[0]!;
    const b = as('token-b');
    const responses = await Promise.all([
      b.get(`/api/workspaces/${wsId}`),
      b.patch(`/api/workspaces/${wsId}`).send({ courseTitle: 'stolen' }),
      b.get(`/api/workspaces/${wsId}/config`),
      b.put(`/api/workspaces/${wsId}/config`).send({ examDate: null, hoursPerWeekday: { sat: 0, sun: 0, mon: 0, tue: 0, wed: 0, thu: 0, fri: 0 }, depth: 'standard', learningStyle: 'video' }),
      b.get(`/api/workspaces/${wsId}/documents`),
      b.get(`/api/workspaces/${wsId}/recordings`),
      b.get(`/api/workspaces/${wsId}/documents/${docId}/file`),
      b.post(`/api/workspaces/${wsId}/documents`).attach('file', readFileSync(path.join(FIX, 'arabic-paragraphs.docx')), 'x.docx'),
      b.del(`/api/workspaces/${wsId}/documents/${docId}`),
      b.get(`/api/workspaces/${wsId}/jobs`),
      b.get(`/api/jobs/${jobId}`),
      b.get(`/api/jobs/${jobId}/stream`),
      b.del(`/api/workspaces/${wsId}`),
    ]);
    expect(responses.map((r) => r.status)).toEqual(new Array(responses.length).fill(404));
    expect((await b.get('/api/workspaces')).body).toEqual([]);
    expect((await as('token-a').get(`/api/workspaces/${wsId}`)).body.courseTitle).toBe('أصول الفقه');
  });

  it('streams job progress, starting with the current state, and ends when done (FR-58, NFR-8)', async () => {
    const jobs = createJobStore(pool);
    const jobId = await jobs.create({ userId: A.id, workspaceId: wsId, kind: 'plan_workspace', subjectId: null, steps: ['one', 'two'] });
    const server = app.listen(0);
    const port = (server.address() as AddressInfo).port;
    const events: Array<{ event: string; data: { status: string; steps?: Array<{ status: string }> } }> = [];
    const done = (async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/jobs/${jobId}/stream`, { headers: { Authorization: 'Bearer token-a' } });
      expect(res.headers.get('content-type')).toContain('text/event-stream');
      const reader = res.body!.getReader();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += new TextDecoder().decode(value);
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const event = /^event: (.+)$/mu.exec(block)?.[1];
          const data = /^data: (.+)$/mu.exec(block)?.[1];
          if (event && data) events.push({ event, data: JSON.parse(data) });
        }
      }
    })();
    // Run the job "in the worker": the first attempt crashes after step one; the retry resumes at step two.
    let calls = 0;
    const handler = {
      async run(ctx: { step(k: string, fn: () => Promise<void>): Promise<void> }) {
        await ctx.step('one', async () => {
          calls++;
          await new Promise((r) => setTimeout(r, 1200));
        });
        await ctx.step('two', async () => {
          await new Promise((r) => setTimeout(r, 1200));
          if (calls === 1 && !handler.crashed) {
            handler.crashed = true;
            throw new Error('worker died');
          }
        });
      },
      crashed: false,
    };
    await runJob(jobs, 'plan_workspace', handler, jobId, 0).catch(() => undefined);
    await runJob(jobs, 'plan_workspace', handler, jobId, 1);
    await done;
    server.close();
    expect(calls).toBe(1); // step one was not run again after the crash (NFR-28)
    expect(events[0]!.event).toBe('state');
    expect(events.map((e) => e.data.status)).toContain('running');
    expect(events.at(-2)!.data.status).toBe('completed');
    expect(events.at(-1)).toEqual({ event: 'end', data: { status: 'completed' } });
    const final = (await as('token-a').get(`/api/jobs/${jobId}`)).body;
    expect(final.attempts).toBe(2);
    expect(final.steps.map((s: { status: string }) => s.status)).toEqual(['completed', 'completed']);
  }, 30_000);

  it('removing a file removes its chunks and its stored original (FR-19)', async () => {
    await pool.query(`insert into chunks (user_id, workspace_id, document_id, content, location) values ($1, $2, $3, 'x', '{"kind":"page","value":1}')`, [A.id, wsId, docId]);
    const before = files.size;
    expect((await as('token-a').del(`/api/workspaces/${wsId}/documents/${docId}`)).status).toBe(204);
    expect((await pool.query(`select count(*)::int n from chunks where document_id = $1`, [docId])).rows[0].n).toBe(0);
    expect(files.size).toBe(before - 1);
  });

  it('deleting a workspace removes every row and every stored file (FR-10)', async () => {
    expect((await as('token-a').del(`/api/workspaces/${wsId}`)).status).toBe(204);
    expect([...files.keys()].filter((p) => p.includes(wsId))).toEqual([]);
    for (const t of ['documents', 'recordings', 'chunks', 'jobs', 'study_configs']) {
      expect((await pool.query(`select count(*)::int n from ${t} where workspace_id = $1`, [wsId])).rows[0].n, t).toBe(0);
    }
    expect((await as('token-a').get(`/api/workspaces/${wsId}`)).status).toBe(404);
  });
});
