import type { Pool } from 'pg';
import type { StudyConfig } from '@muaeen/shared';
import { ServiceUnavailableError } from '../../adapters/errors';
import { AgentFailed, type Agent, type AgentResult } from '../../agents/agent';
import type {
  PlannerInput,
  PlanOutput,
  ResourceInput,
  StructureInput,
  StructureOutput,
  TopicMaterial,
} from '../../agents/batchAgents';
import type { SourceChunk } from '../../guard/contentIntegrityGuard';
import { JobFailure } from '../../jobs/runner';
import type { Owner, PerTopicAgent, ResultStore } from './resultStore';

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
  summariser: Agent<TopicMaterial, unknown>;
  terminology: Agent<TopicMaterial, unknown>;
  planner: Agent<PlannerInput, PlanOutput>;
  resources: Agent<ResourceInput, unknown>;
  quiz: Agent<TopicMaterial & { depth: string }, unknown>;
  writing: Agent<TopicMaterial, unknown>;
}

export interface OrchestratorOptions {
  /** NFR-6 measurement: run agents (and topics) one after another. */
  sequential: boolean;
  /** Topics processed at the same time by one per-topic agent. */
  topicConcurrency: number;
  /** How long to wait for uploads that are still being read. */
  materialWaitMs: number;
}

const MATERIAL_POLL_MS = 2000;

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
    for (let attempt = 1; ; attempt++) {
      try {
        const detail = { ...(await task()), ...this.trace.get(agent) };
        await this.pool.query(`update public.agent_jobs set status = 'completed', finished_at = now(), error = null, detail = $3 where run_id = $1 and agent = $2`, [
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
        const code = err instanceof AgentFailed ? 'invalid_output' : err instanceof ServiceUnavailableError ? 'service_unavailable' : 'internal';
        console.error(`[orchestrator] ${agent} failed (${code}):`, err instanceof Error ? err.message : err);
        await this.pool.query(`update public.agent_jobs set status = 'failed', finished_at = now(), error = $3 where run_id = $1 and agent = $2`, [runId, agent, code]);
        return false;
      }
    }
  }

  private async runStructure(o: Owner): Promise<Record<string, unknown>> {
    const existing = await this.pool.query<{ id: string; title: string; parentId: string | null }>(
      `select id, title, parent_id as "parentId" from public.topics where workspace_id = $1 and user_id = $2 order by position`,
      [o.workspaceId, o.userId],
    );
    const chunks = await this.chunks(o);
    const result = await this.agents.structure.run({
      data: {
        existingTopics: existing.rows,
        chunks: chunks.map((c) => ({ id: c.id, fileName: c.fileName, location: `${c.location.kind} ${c.location.value}`, preview: c.content.slice(0, 160).replace(/\s+/gu, ' ') })),
      },
      context: { chunks },
    });
    const output = this.checked(result);
    const { topicIds } = await this.store.saveStructure(o, output);
    return { topics: topicIds.length };
  }

  private async runOne(o: Owner, runId: string, agent: ParallelAgent): Promise<Record<string, unknown>> {
    if (agent === 'study_planner') return this.runPlanner(o);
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
        if (perTopic === 'summariser') await this.store.saveSummary(o, t.id, this.checked(await this.agents.summariser.run({ data: material, context })) as never, t.contentHash, runId);
        if (perTopic === 'terminology') {
          const out = this.checked(await this.agents.terminology.run({ data: material, context })) as never;
          await this.store.saveTerms(o, t.id, out, t.contentHash, runId, (id) => {
            const c = locations.get(id);
            return c ? { documentId: c.documentId, recordingId: c.recordingId, ...c.location } : null;
          });
        }
        if (perTopic === 'quiz_generator') await this.store.saveQuiz(o, t.id, depth, this.checked(await this.agents.quiz.run({ data: { ...material, depth }, context })) as never, t.contentHash, runId);
        if (perTopic === 'writing_coach') await this.store.saveWritingQuestions(o, t.id, this.checked(await this.agents.writing.run({ data: material, context })) as never, t.contentHash, runId);
        if (perTopic === 'resource_finder') {
          // Search results come from the YouTube and Tavily adapters (Phase 4); none yet.
          const out = this.checked(await this.agents.resources.run({ data: { title: t.title, results: [] }, context })) as never;
          await this.store.saveResources(o, t.id, out, (url) => (/youtube\.com|youtu\.be/u.test(url) ? 'youtube' : 'tavily'), t.contentHash, runId);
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

  private async runPlanner(o: Owner): Promise<Record<string, unknown>> {
    const config = await this.config(o);
    if (!config) throw new JobFailure('no_config', 'study settings missing');
    const topics = await this.pool.query<{ id: string; title: string; estimatedMinutes: number; priority: string }>(
      `select id, title, coalesce(estimated_minutes, 30) as "estimatedMinutes", priority from public.topics
        where workspace_id = $1 and user_id = $2 and parent_id is not null and completed_at is null order by position`,
      [o.workspaceId, o.userId],
    );
    const today = new Date().toISOString().slice(0, 10);
    const plan = this.checked(await this.agents.planner.run({ data: { today, config, topics: topics.rows }, context: { chunks: [] } }));
    await this.store.savePlan(o, plan);
    return { sessions: plan.sessions.length };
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

  private async chunks(o: Owner): Promise<Array<SourceChunk & { fileName: string }>> {
    const r = await this.pool.query<SourceChunk & { fileName: string }>(
      `select c.id, c.content, c.document_id as "documentId", c.recording_id as "recordingId", c.location,
              coalesce(d.file_name, r.file_name) as "fileName"
         from public.chunks c left join public.documents d on d.id = c.document_id left join public.recordings r on r.id = c.recording_id
        where c.workspace_id = $1 and c.user_id = $2 order by coalesce(d.uploaded_at, r.created_at), c.position`,
      [o.workspaceId, o.userId],
    );
    return r.rows;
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
