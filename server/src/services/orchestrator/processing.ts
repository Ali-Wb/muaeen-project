import type { Pool } from 'pg';
import type { PgBoss } from 'pg-boss';
import type { LLMAdapter } from '../../adapters/openrouter';
import type { AgentName } from '../../agents/agent';
import type { SearchAdapter } from '../../adapters/search';
import { QuizGenerator, StructureExtractor, StudyPlanner, Summariser, TerminologyAgent, WritingCoachQuestions } from '../../agents/batchAgents';
import { ResourceFinder } from '../../agents/resourceFinder';
import { stubLlm } from '../../agents/stubs';
import type { Config } from '../../config/env';
import type { ContentIntegrityGuard } from '../../guard/contentIntegrityGuard';
import { AGENT_RETRY_QUEUE } from '../../jobs/definitions';
import type { JobStore } from '../../jobs/jobStore';
import type { JobHandler } from '../../jobs/runner';
import type { RUN_AGENTS } from './orchestrator';
import { AgentOrchestrator, type OrchestratorAgents, type OrchestratorOptions } from './orchestrator';
import { createResultStore } from './resultStore';

/**
 * Builds the seven batch agents of a processing run, each with the model from
 * configuration (NFR-32, DECISIONS.md D4) and the Content Integrity Guard.
 * With USE_STUB_AGENTS=true (development only) every agent answers with fixed
 * stub data instead (agents/stubs.ts), still through BaseAgent and the Guard;
 * agents named in STUB_AGENTS_FAIL then always answer invalid output (FR-61/FR-62).
 */
export function createAgents(
  guard: ContentIntegrityGuard,
  models: Config['models'],
  llm: LLMAdapter,
  search: { youtube: SearchAdapter; web: SearchAdapter },
  stub?: { failing: readonly string[] },
): OrchestratorAgents {
  const model = (agent: AgentName): LLMAdapter => (stub ? stubLlm(agent, stub.failing.includes(agent)) : llm);
  return {
    structure: new StructureExtractor({ llm: model('structure_extractor'), guard, model: models.structureExtractor }),
    summariser: new Summariser({ llm: model('summariser'), guard, model: models.summariser }),
    terminology: new TerminologyAgent({ llm: model('terminology'), guard, model: models.terminology }),
    planner: new StudyPlanner({ llm: model('study_planner'), guard, model: models.studyPlanner }),
    resources: new ResourceFinder({ llm: model('resource_finder'), guard, model: models.resourceFinder, ...search }),
    quiz: new QuizGenerator({ llm: model('quiz_generator'), guard, model: models.quizGenerator }),
    writing: new WritingCoachQuestions({ llm: model('writing_coach'), guard, model: models.writingCoach }),
  };
}

export function createOrchestrator(pool: Pool, agents: OrchestratorAgents, options: OrchestratorOptions): AgentOrchestrator {
  return new AgentOrchestrator(pool, createResultStore(pool), agents, options);
}

/** The worker's handler for `plan_workspace` jobs (FR-56, FR-76). */
export function createPlanHandler(orchestrator: AgentOrchestrator): JobHandler {
  return {
    async run(ctx) {
      await orchestrator.plan({ userId: ctx.userId, workspaceId: ctx.workspaceId }, ctx.jobId, ctx.step);
    },
  };
}

/** The worker's handler for `process_workspace` jobs (FR-57). */
export function createProcessingHandler(pool: Pool, orchestrator: AgentOrchestrator): JobHandler {
  return {
    async run(ctx) {
      await orchestrator.process({ userId: ctx.userId, workspaceId: ctx.workspaceId }, ctx.jobId, ctx.step);
    },
    async onFailed(ctx) {
      // The run failed for good (e.g. no material, structure failed): the workspace shows it (FR-58).
      await pool.query(`update public.workspaces set status = 'failed', updated_at = now() where id = $1 and user_id = $2`, [ctx.workspaceId, ctx.userId]);
      // Agents that never started stay visible as failed, not as waiting forever.
      await pool.query(`update public.agent_jobs set status = 'failed', error = coalesce(error, 'not_started'), finished_at = now() where run_id = $1 and status in ('queued', 'running')`, [
        ctx.jobId,
      ]);
    },
  };
}

/**
 * FR-62: retrying one agent of a run. The API has already set the agent_jobs
 * row back to queued and the run job back to running; this re-runs only that
 * agent (or, for the Structure Extractor, the extractor and everything after it).
 */
export async function registerAgentRetryWorker(boss: PgBoss, pool: Pool, jobs: JobStore, orchestrator: AgentOrchestrator): Promise<void> {
  await boss.work<{ agentJobId: string }>(AGENT_RETRY_QUEUE, { pollingIntervalSeconds: 1, localConcurrency: 2 }, async ([job]) => {
    if (job) await runAgentRetry(pool, jobs, orchestrator, job.data.agentJobId);
  });
}

export async function runAgentRetry(pool: Pool, jobs: JobStore, orchestrator: AgentOrchestrator, agentJobId: string): Promise<void> {
  const r = await pool.query<{ runId: string; agent: (typeof RUN_AGENTS)[number]; userId: string; workspaceId: string }>(
    `select run_id as "runId", agent, user_id as "userId", workspace_id as "workspaceId" from public.agent_jobs where id = $1`,
    [agentJobId],
  );
  const row = r.rows[0];
  if (!row) return; // deleted with its workspace
  try {
    await orchestrator.retry({ userId: row.userId, workspaceId: row.workspaceId }, row.runId, row.agent);
  } catch (err) {
    // Agent failures are recorded by the orchestrator itself; this is an unexpected error
    // (e.g. the database). The rows it left waiting are marked failed so the run settles
    // and the student can retry again (FR-62); a Structure Extractor retry had set the whole run waiting.
    console.error('[worker] agent retry failed:', err instanceof Error ? err.message : err);
    await pool.query(
      `update public.agent_jobs set status = 'failed', error = 'internal', finished_at = now()
        where run_id = $1 and status in ('queued', 'running') and ($2 or id = $3)`,
      [row.runId, row.agent === 'structure_extractor', agentJobId],
    );
  }
  // Settle the run once no retry of it is still going. Its job is completed when
  // the topic tree exists (agents that failed again show as failed, FR-62);
  // without a topic tree the run has failed (Arch §5.3).
  const s = await pool.query<{ agent: string; status: string }>(`select agent, status from public.agent_jobs where run_id = $1`, [row.runId]);
  if (s.rows.some((x) => x.status === 'queued' || x.status === 'running')) return;
  if (!s.rows.some((x) => x.agent === 'structure_extractor')) {
    // A plan-only job (FR-56): it has just the Study Planner; the course's status is not affected.
    if (s.rows.every((x) => x.status === 'completed')) await jobs.complete(row.runId);
    else await jobs.fail(row.runId, 'plan_failed', 'the study plan could not be made');
    return;
  }
  const structureOk = s.rows.some((x) => x.agent === 'structure_extractor' && x.status === 'completed');
  if (structureOk) await jobs.complete(row.runId);
  else await jobs.fail(row.runId, 'structure_failed', 'the material could not be organised');
  await pool.query(`update public.workspaces set status = $3, updated_at = now() where id = $1 and user_id = $2`, [row.workspaceId, row.userId, structureOk ? 'ready' : 'failed']);
}
