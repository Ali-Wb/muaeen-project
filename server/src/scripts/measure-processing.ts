import { createOpenRouterAdapter } from '../adapters/openrouter';
import { createTavilyAdapter, createYouTubeAdapter } from '../adapters/search';
import { loadConfigOrExit } from '../config';
import { createPool } from '../db/pool';
import { ContentIntegrityGuard } from '../guard/contentIntegrityGuard';
import { PgQuranRepository } from '../guard/quran/quranRepository';
import { createJobStore } from '../jobs/jobStore';
import { JOBS } from '../jobs/definitions';
import { RUN_AGENTS } from '../services/orchestrator/orchestrator';
import { createAgents, createOrchestrator } from '../services/orchestrator/processing';

/**
 * npm run measure:processing -- <workspace id> [parallel|sequential|both]
 *
 * NFR-6: times a FULL processing run of a course, with the agents in parallel
 * and with them forced one after another, using the configured models and
 * search services (real API calls and their cost). Before each run the
 * course's generated state is cleared, so every agent does all of its work;
 * earlier quizzes and plans are kept as history (G5), so use a test course.
 * Prints the total time, each agent's time and the number of slides/pages.
 */
const config = loadConfigOrExit('worker');
const workspaceId = process.argv[2];
const modes = (process.argv[3] ?? 'both') === 'both' ? ['parallel', 'sequential'] : [process.argv[3]!];
if (!workspaceId || modes.some((m) => m !== 'parallel' && m !== 'sequential')) {
  console.error('usage: npm run measure:processing -- <workspace id> [parallel|sequential|both]');
  process.exit(1);
}
const pool = createPool(config.databaseUrl, 'script');
const jobs = createJobStore(pool);
const ws = await pool.query<{ userId: string; title: string }>(`select user_id as "userId", course_title as title from public.workspaces where id = $1`, [workspaceId]);
if (!ws.rows[0]) {
  console.error('workspace not found');
  process.exit(1);
}
const owner = { userId: ws.rows[0].userId, workspaceId };
const size = await pool.query<{ chunks: number; units: number; files: number }>(
  `select count(*)::int as chunks,
          count(distinct (coalesce(document_id::text, recording_id::text), location ->> 'kind', location ->> 'value'))::int as units,
          count(distinct coalesce(document_id, recording_id))::int as files
     from public.chunks where workspace_id = $1`,
  [workspaceId],
);
console.log(`Course "${ws.rows[0].title}": ${size.rows[0]!.files} files, ${size.rows[0]!.units} pages/slides, ${size.rows[0]!.chunks} chunks`);
if (config.useStubAgents) console.warn('USE_STUB_AGENTS=true: these times are for the stub models, not real ones');

const llm = createOpenRouterAdapter(config.openRouter);
const guard = new ContentIntegrityGuard(new PgQuranRepository(pool), { llm, model: config.models.rulingClassifier });
const agents = createAgents(guard, config.models, llm, { youtube: createYouTubeAdapter(config.youtube), web: createTavilyAdapter(config.tavily) }, config.useStubAgents ? { failing: [] } : undefined);
const today = new Date().toISOString().slice(0, 10);

const results: Array<{ mode: string; seconds: number; agents: Record<string, string> }> = [];
for (const mode of modes) {
  // Everything is generated again: topics keep their ids, but no topic counts as generated.
  await pool.query(`delete from public.topic_generation where workspace_id = $1`, [workspaceId]);
  const runId = await jobs.create({ ...owner, kind: 'process_workspace', subjectId: null, steps: JOBS.process_workspace.steps });
  await pool.query(
    `insert into public.agent_jobs (user_id, workspace_id, run_id, agent, detail)
     select $1, $2, $3, a, case when a = 'study_planner' then $5::jsonb else '{}'::jsonb end from unnest($4::text[]) a`,
    [owner.userId, workspaceId, runId, [...RUN_AGENTS], JSON.stringify({ today })],
  );
  const orchestrator = createOrchestrator(pool, agents, { sequential: mode === 'sequential', topicConcurrency: 4, materialWaitMs: 60_000 });
  console.log(`\n${mode}: running…`);
  const started = Date.now();
  await orchestrator.process(owner, runId, async (_key, fn) => fn());
  const seconds = (Date.now() - started) / 1000;
  const rows = await pool.query<{ agent: string; status: string; error: string | null; seconds: number | null }>(
    `select agent, status, error, (detail ->> 'seconds')::float as seconds from public.agent_jobs where run_id = $1`,
    [runId],
  );
  const perAgent = Object.fromEntries(rows.rows.map((r) => [r.agent, r.status === 'completed' ? `${r.seconds ?? '?'} s` : `${r.status} (${r.error})`]));
  await jobs.complete(runId);
  results.push({ mode, seconds, agents: perAgent });
  console.log(`${mode}: ${seconds.toFixed(1)} s`);
  console.table(perAgent);
}
if (results.length === 2) {
  const [p, s] = results as [(typeof results)[0], (typeof results)[0]];
  console.log(`\nparallel ${p.seconds.toFixed(1)} s, sequential ${s.seconds.toFixed(1)} s — parallel is ${(s.seconds / p.seconds).toFixed(2)}× faster; NFR-6 limit 300 s: ${p.seconds <= 300 ? 'met' : 'NOT met'}`);
}
await pool.end();
