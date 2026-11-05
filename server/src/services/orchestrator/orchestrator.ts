import type { Pool } from 'pg';
import type { StudyConfig } from '@muaeen/shared';
import { ServiceUnavailableError } from '../../adapters/errors';
import { AgentFailed, type Agent, type AgentResult } from '../../agents/agent';
import type {
  DepthMaterial,
  PlannerInput,
  PlanOutput,
  StructureInput,
  StructureOutput,
  TermsInput,
  TopicMaterial,
} from '../../agents/batchAgents';
import type { FoundResource, ResourceInput } from '../../agents/resourceFinder';
import type { SourceChunk } from '../../guard/contentIntegrityGuard';
import { JobFailure } from '../../jobs/runner';
import { addDays, planFrame, type PlanTopic } from '../planning/planningService';
import type { Owner, PerTopicAgent, ResultStore } from './resultStore';
import { extractStructure } from './structure';

/**
 * AgentOrchestrator (Arch §5.3, Figure 4; UML Figure 6; FR-57..FR-63, G5).
 * A processing run: material ready → Structure Extractor → the six agents
 * that depend only on the topic tree, in parallel. Every agent is an
 * agent_jobs row with live status; one agent's failure keeps the others'
 * results and can be retried alone.
 */
export const PARALLEL_AGENTS = ['summariser', 'terminology', 'study_planner', 'resource_finder', 'quiz_generator', 'writing_coach'] as const;
export const RUN_AGENTS = ['structure_extractor', ...PARALLEL_AGENTS] as const;
export type ParallelAgent = (typeof PARALLEL_AGENTS)[number];

export interface OrchestratorAgents {
  structure: Agent<StructureInput, StructureOutput>;
  summariser: Agent<DepthMaterial, unknown>;
  terminology: Agent<TermsInput, unknown>;
  planner: Agent<PlannerInput, PlanOutput>;
  resources: Agent<ResourceInput, { resources: FoundResource[] }>;
  quiz: Agent<DepthMaterial, unknown>;
  writing: Agent<DepthMaterial, unknown>;
}

export interface OrchestratorOptions {
  /** NFR-6 measurement: run agents (and topics) one after another. */
  sequential: boolean;
  /** Topics processed at the same time by one per-topic agent. */
  topicConcurrency: number;
  /** How long to wait for uploads that are still being read. */
  materialWaitMs: number;
  /** Chunks per Structure Extractor request (large courses are sent in batches). */
  structureBatchChunks?: number;
}

const MATERIAL_POLL_MS = 2000;
/** Characters of a topic's material the Resource Finder reads to write its queries. */
const EXCERPT_CHARS = 1500;
/** Characters of each chunk the Structure Extractor sees. */
const PREVIEW_CHARS = 200;

export class AgentOrchestrator {
  /** UML: maxRetries = 3 — attempts at an agent task that fails for a temporary reason. */
  static readonly maxRetries = 3;
  /** Model and prompt version per agent (fixed by config and the template files). */
  private readonly trace = new Map<string, { model: string; promptVersion: string }>();

  constructor(
    private readonly pool: Pool,
    private readonly store: ResultStore,
    private readonly agents: OrchestratorAgents,
    private readonly options: OrchestratorOptions,
  ) {}

  /** Runs (or resumes) a processing run. `runId` is the jobs row of the run. */
  async process(owner: Owner, runId: string, step: (key: string, fn: () => Promise<void>) => Promise<void>): Promise<void> {
    await this.setWorkspaceStatus(owner, 'processing');
    await step('material', () => this.waitForMaterial(owner));
    await step('organise', async () => {
      const ok = await this.runAgent(owner, runId, 'structure_extractor', () => this.runStructure(owner));
      if (!ok) {
        await this.setWorkspaceStatus(owner, 'failed');
        // Arch §5.3: nothing after the Structure Extractor can run.
        throw new JobFailure('structure_failed', 'the material could not be organised');
      }
    });
    await step('generate', async () => {
      await this.runParallel(PARALLEL_AGENTS.map((a) => () => this.runAgent(owner, runId, a, () => this.runOne(owner, runId, a))));
      await this.setWorkspaceStatus(owner, 'ready');
    });
  }

  /** FR-56, FR-76: a new version of the study plan only (`runId` is the plan job). */
  async plan(owner: Owner, runId: string, step: (key: string, fn: () => Promise<void>) => Promise<void>): Promise<void> {
    await step('plan', async () => {
      const ok = await this.runAgent(owner, runId, 'study_planner', () => this.runPlanner(owner, runId));
      if (!ok) throw new JobFailure('plan_failed', 'the study plan could not be made');
    });
  }

  /** FR-62: retry one failed agent of a run; other results are untouched. */
  async retry(owner: Owner, runId: string, agent: (typeof RUN_AGENTS)[number]): Promise<boolean> {
    if (agent === 'structure_extractor') {
      const ok = await this.runAgent(owner, runId, agent, () => this.runStructure(owner));
      if (!ok) return false;
      await this.runParallel(PARALLEL_AGENTS.map((a) => () => this.runAgent(owner, runId, a, () => this.runOne(owner, runId, a))));
      await this.setWorkspaceStatus(owner, 'ready');
      return true;
    }
    return this.runAgent(owner, runId, agent, () => this.runOne(owner, runId, agent));
  }

  /** Runs tasks in parallel (FR-57), or one after another when measuring (NFR-6). */
  async runParallel(tasks: Array<() => Promise<unknown>>): Promise<void> {
    if (this.options.sequential) {
      for (const t of tasks) await t();
      return;
    }
    await Promise.all(tasks.map((t) => t()));
  }

  // ------------------------------------------------------------------ steps

  private async waitForMaterial(o: Owner): Promise<void> {
    const deadline = Date.now() + this.options.materialWaitMs;
    for (;;) {
      // Only material with an unfinished ingestion or transcription job is waited for.
      const r = await this.pool.query<{ n: number }>(
        `select count(*)::int as n from public.jobs where workspace_id = $1 and user_id = $2
           and kind in ('ingest_document', 'transcribe_recording') and status in ('queued', 'running')`,
        [o.workspaceId, o.userId],
      );
      if (r.rows[0]!.n === 0) break;
      if (Date.now() > deadline) throw new ServiceUnavailableError('ingestion', 'material is still being read');
      await new Promise((resolve) => setTimeout(resolve, MATERIAL_POLL_MS));
    }
    const chunks = await this.pool.query<{ n: number }>(`select count(*)::int as n from public.chunks where workspace_id = $1 and user_id = $2`, [o.workspaceId, o.userId]);
    if (chunks.rows[0]!.n === 0) throw new JobFailure('no_material', 'the course has no readable material yet');
  }

  /** Marks an agent_jobs row running → completed / failed around a task; returns whether it succeeded. */
  private async runAgent(o: Owner, runId: string, agent: string, task: () => Promise<Record<string, unknown>>): Promise<boolean> {
    const row = await this.pool.query<{ status: string }>(`select status from public.agent_jobs where run_id = $1 and agent = $2`, [runId, agent]);
    if (row.rows[0]?.status === 'completed') return true; // resumed run: already done (NFR-28)
    await this.pool.query(
      `update public.agent_jobs set status = 'running', started_at = now(), finished_at = null, error = null, attempts = attempts + 1 where run_id = $1 and agent = $2`,
      [runId, agent],
    );
    const started = Date.now();
    for (let attempt = 1; ; attempt++) {
      try {
        const detail = { ...(await task()), ...this.trace.get(agent), seconds: Math.round((Date.now() - started) / 100) / 10 };
        await this.pool.query(`update public.agent_jobs set status = 'completed', finished_at = now(), error = null, detail = detail || $3::jsonb where run_id = $1 and agent = $2`, [
          runId,
          agent,
          JSON.stringify(detail),
        ]);
        return true;
      } catch (err) {
        const temporary = err instanceof ServiceUnavailableError && err.retryable;
        if (temporary && attempt < AgentOrchestrator.maxRetries) {
          await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
          continue;
        }
        const code = err instanceof AgentFailed ? 'invalid_output' : err instanceof ServiceUnavailableError ? err.code : 'internal';
        console.error(`[orchestrator] ${agent} failed (${code}):`, err instanceof Error ? err.message : err);
        await this.pool.query(`update public.agent_jobs set status = 'failed', finished_at = now(), error = $3 where run_id = $1 and agent = $2`, [runId, agent, code]);
        return false;
      }
    }
  }

  /** FR-59: the topic tree, in batches for a large course; existing topics keep their ids (G5). */
  private async runStructure(o: Owner): Promise<Record<string, unknown>> {
    const existing = await this.pool.query<{ id: string; title: string; parentId: string | null; estimatedMinutes: number | null }>(
      `select id, title, parent_id as "parentId", estimated_minutes as "estimatedMinutes" from public.topics where workspace_id = $1 and user_id = $2 order by position`,
      [o.workspaceId, o.userId],
    );
    const chunks = await this.chunks(o);
    const topics = await extractStructure(
      this.agents.structure,
      existing.rows,
      chunks.map((c) => ({
        id: c.id,
        fileName: c.fileName,
        location: c.location.to !== undefined ? `${c.location.kind} ${c.location.value}-${String(c.location.to)}` : `${c.location.kind} ${c.location.value}`,
        preview: c.content.slice(0, PREVIEW_CHARS).replace(/\s+/gu, ' '),
        topicId: c.topicId,
      })),
      (r) => this.checked(r),
      this.options.structureBatchChunks,
    );
    const { topicIds } = await this.store.saveStructure(o, topics);
    return { topics: topicIds.length, chunks: chunks.length };
  }

  private async runOne(o: Owner, runId: string, agent: ParallelAgent): Promise<Record<string, unknown>> {
    if (agent === 'study_planner') return this.runPlanner(o, runId);
    const perTopic = agent as PerTopicAgent;
    const topics = await this.store.topicsNeeding(o, perTopic);
    const depth = (await this.config(o))?.depth ?? 'standard';
    const locations = new Map((await this.chunks(o)).map((c) => [c.id, c]));
    let failed = 0;
    let lastError: unknown;
    await this.forEachTopic(topics, async (t) => {
      const context = { chunks: t.chunks.map((c) => locations.get(c.id)!).filter(Boolean) };
      const material: TopicMaterial = { topicId: t.id, title: t.title, chunks: t.chunks };
      try {
        if (perTopic === 'summariser') await this.store.saveSummary(o, t.id, this.checked(await this.agents.summariser.run({ data: { ...material, depth }, context })) as never, t.contentHash, runId);
        if (perTopic === 'terminology') {
          const knownTerms = await this.termsOfOtherTopics(o, t.id);
          const out = this.checked(await this.agents.terminology.run({ data: { ...material, knownTerms }, context }));
          await this.store.saveTerms(o, t.id, out as never, t.contentHash, runId, (id) => {
            const c = locations.get(id);
            return c ? { documentId: c.documentId, recordingId: c.recordingId, ...c.location } : null;
          });
        }
        if (perTopic === 'quiz_generator') await this.store.saveQuiz(o, t.id, depth, this.checked(await this.agents.quiz.run({ data: { ...material, depth }, context })) as never, t.contentHash, runId);
        if (perTopic === 'writing_coach') await this.store.saveWritingQuestions(o, t.id, this.checked(await this.agents.writing.run({ data: { ...material, depth }, context })) as never, t.contentHash, runId);
        if (perTopic === 'resource_finder') {
          const keyConcepts = await this.keyConceptsOf(t.id);
          const excerpt = t.chunks.map((c) => c.content).join('\n').slice(0, EXCERPT_CHARS);
          const out = this.checked(await this.agents.resources.run({ data: { title: t.title, keyConcepts, excerpt }, context }));
          await this.store.saveResources(o, t.id, out.resources, t.contentHash, runId);
        }
      } catch (err) {
        failed++;
        lastError = err;
      }
    });
    // Results for the other topics are already stored; a retry redoes only the failed topics.
    if (failed) throw lastError;
    return { topics: topics.length };
  }

  /**
   * FR-60: the Planning service frames the plan (free time per day, topic time
   * at this depth, what fits, FR-77) and checks the agent's plan (G18).
   */
  private async runPlanner(o: Owner, runId: string): Promise<Record<string, unknown>> {
    const config = await this.config(o);
    if (!config) throw new JobFailure('no_config', 'study settings missing');
    // Leaf topics with material: the units that are studied (a chapter is studied through its topics).
    const r = await this.pool.query<PlanTopic>(
      `select t.id, t.title, coalesce(t.estimated_minutes, 30) as "standardMinutes", t.priority, t.completed_at is not null as completed
         from public.topics t
        where t.workspace_id = $1 and t.user_id = $2 and t.content_hash is not null
          and not exists (select 1 from public.topics c where c.parent_id = t.id)
        order by t.position`,
      [o.workspaceId, o.userId],
    );
    const today = await this.studentToday(runId);
    const used = await this.pool.query<{ date: string; minutes: number }>(
      `select to_char(s.scheduled_date, 'YYYY-MM-DD') as date, sum(s.duration_minutes)::int as minutes
         from public.study_sessions s join public.study_plans p on p.id = s.plan_id
        where p.workspace_id = $1 and p.user_id = $2 and p.is_current and s.completed_at is not null and s.scheduled_date >= $3::date
        group by s.scheduled_date`,
      [o.workspaceId, o.userId, today],
    );
    const input = {
      today,
      examDate: config.examDate,
      hoursPerWeekday: config.hoursPerWeekday,
      depth: config.depth,
      learningStyle: config.learningStyle,
      topics: r.rows,
      usedMinutes: Object.fromEntries(used.rows.map((u) => [u.date, u.minutes])),
    };
    const frame = planFrame(input);
    const fit = { requiredMinutes: frame.requiredMinutes, availableMinutes: frame.availableMinutes, unscheduledTopicIds: frame.unscheduled.map((t) => t.id) };
    // Nothing to schedule (all done, excluded, or no time left): no model call is needed.
    const plan = frame.toSchedule.length
      ? this.checked(
          await this.agents.planner.run({
            data: { frame, today, examDate: config.examDate, depth: config.depth, learningStyle: config.learningStyle, topics: r.rows },
            context: { chunks: [] },
          }),
        )
      : { sessions: [] };
    await this.store.savePlan(o, plan, fit);
    return { sessions: plan.sessions.length, unscheduled: frame.unscheduled.length };
  }

  private async forEachTopic<T>(items: T[], fn: (item: T) => Promise<void>): Promise<void> {
    const limit = this.options.sequential ? 1 : this.options.topicConcurrency;
    const queue = [...items];
    await Promise.all(
      Array.from({ length: Math.min(limit, queue.length) }, async () => {
        for (let item = queue.shift(); item !== undefined; item = queue.shift()) await fn(item);
      }),
    );
  }

  private async chunks(o: Owner): Promise<Array<SourceChunk & { fileName: string; topicId: string | null }>> {
    const r = await this.pool.query<SourceChunk & { fileName: string; topicId: string | null }>(
      `select c.id, c.content, c.document_id as "documentId", c.recording_id as "recordingId", c.location, c.topic_id as "topicId",
              coalesce(d.file_name, r.file_name) as "fileName"
         from public.chunks c left join public.documents d on d.id = c.document_id left join public.recordings r on r.id = c.recording_id
        where c.workspace_id = $1 and c.user_id = $2 order by coalesce(d.uploaded_at, r.created_at), c.document_id, c.recording_id, c.position`,
      [o.workspaceId, o.userId],
    );
    return r.rows;
  }

  private async termsOfOtherTopics(o: Owner, topicId: string): Promise<string[]> {
    const r = await this.pool.query<{ term: string }>(
      `select term from public.glossary_terms where workspace_id = $1 and user_id = $2 and topic_id is distinct from $3 order by created_at`,
      [o.workspaceId, o.userId, topicId],
    );
    return r.rows.map((x) => x.term);
  }

  private async keyConceptsOf(topicId: string): Promise<string[]> {
    const r = await this.pool.query<{ terms: string[] | null }>(
      `select array(select k ->> 'term' from jsonb_array_elements(coalesce(key_concepts, '[]'::jsonb)) k) as terms from public.topics where id = $1`,
      [topicId],
    );
    return r.rows[0]?.terms ?? [];
  }

  /** The student's date when the run was requested (stored with the planner's job), else today in UTC. */
  private async studentToday(runId: string): Promise<string> {
    const r = await this.pool.query<{ today: string | null }>(`select detail ->> 'today' as today from public.agent_jobs where run_id = $1 and agent = 'study_planner'`, [runId]);
    const utc = new Date().toISOString().slice(0, 10);
    const requested = r.rows[0]?.today;
    // The student's date differs from UTC by a day at most; a run resumed on a later day plans from that day.
    return requested && /^\d{4}-\d{2}-\d{2}$/u.test(requested) && requested >= addDays(utc, -1) ? requested : utc;
  }

  private async config(o: Owner): Promise<StudyConfig | null> {
    const r = await this.pool.query<StudyConfig>(
      `select to_char(exam_date, 'YYYY-MM-DD') as "examDate", hours_per_weekday as "hoursPerWeekday", depth, learning_style as "learningStyle"
         from public.study_configs where workspace_id = $1 and user_id = $2`,
      [o.workspaceId, o.userId],
    );
    return r.rows[0] ?? null;
  }

  /**
   * The Guard's verdict for a batch agent: anything but 'ok' is not stored.
   * Notes the model and prompt version that produced it, stored with the
   * agent's job (NFR-32, NFR-33).
   */
  private checked<T>(result: AgentResult<T>): T {
    this.trace.set(result.agent, { model: result.model, promptVersion: result.promptVersion });
    if (result.status !== 'ok') throw new AgentFailed(result.agent, `guard returned ${result.status}`, result.attempts);
    return result.output;
  }

  private async setWorkspaceStatus(o: Owner, status: 'processing' | 'ready' | 'failed'): Promise<void> {
    await this.pool.query(`update public.workspaces set status = $3, updated_at = now() where id = $1 and user_id = $2`, [o.workspaceId, o.userId, status]);
  }
}
