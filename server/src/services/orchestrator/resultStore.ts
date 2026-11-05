import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { z } from 'zod';
import type { PlanOutput, quizSchema, resourcesSchema, StructureOutput, summarySchema, terminologySchema, writingQuestionsSchema } from '../../agents/batchAgents';

/**
 * Stores agents' CHECKED output (after the Content Integrity Guard) as soon as
 * each finishes (NFR-27, FR-63). Everything is scoped to the workspace's owner
 * (FR-5). Completion marks and quiz / writing attempts are never deleted (G5).
 */

type Summary = z.infer<typeof summarySchema>;
type Terms = z.infer<typeof terminologySchema>;
type Quiz = z.infer<typeof quizSchema>;
type Writing = z.infer<typeof writingQuestionsSchema>;
type Resources = z.infer<typeof resourcesSchema>;

export type PerTopicAgent = 'summariser' | 'terminology' | 'resource_finder' | 'quiz_generator' | 'writing_coach';

export interface Owner {
  userId: string;
  workspaceId: string;
}

async function tx<T>(pool: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const r = await fn(c);
    await c.query('commit');
    return r;
  } catch (err) {
    await c.query('rollback');
    throw err;
  } finally {
    c.release();
  }
}

export function createResultStore(pool: Pool) {
  return {
    /**
     * G5: applies a topic tree. Existing topics keep their ids (matched by the key
     * the extractor returned), new ones are inserted, chunks are re-attached and
     * each topic's content_hash is recomputed from its chunks.
     */
    async saveStructure(o: Owner, tree: StructureOutput): Promise<{ topicIds: string[] }> {
      return tx(pool, async (c) => {
        const existing = new Set((await c.query<{ id: string }>(`select id from public.topics where workspace_id = $1 and user_id = $2`, [o.workspaceId, o.userId])).rows.map((r) => r.id));
        const idOf = new Map<string, string>();
        for (const t of tree.topics) if (existing.has(t.key)) idOf.set(t.key, t.key);
        // Insert new topics first (parents before children happens naturally in two passes).
        for (const t of tree.topics) {
          if (idOf.has(t.key)) continue;
          const r = await c.query<{ id: string }>(
            `insert into public.topics (user_id, workspace_id, title, position, estimated_minutes) values ($1, $2, $3, 0, $4) returning id`,
            [o.userId, o.workspaceId, t.title, t.estimatedMinutes],
          );
          idOf.set(t.key, r.rows[0]!.id);
        }
        for (const [position, t] of tree.topics.entries()) {
          await c.query(
            `update public.topics set title = $3, parent_id = $4, position = $5, estimated_minutes = $6, updated_at = now() where id = $1 and user_id = $2`,
            [idOf.get(t.key), o.userId, t.title, t.parentKey ? (idOf.get(t.parentKey) ?? null) : null, position, t.estimatedMinutes],
          );
        }
        // Re-attach chunks of this workspace only (FR-59: each topic linked to its sources).
        for (const t of tree.topics) {
          if (t.chunkIds.length) {
            await c.query(`update public.chunks set topic_id = $1 where id = any($2::uuid[]) and workspace_id = $3 and user_id = $4`, [
              idOf.get(t.key),
              t.chunkIds.filter((id) => /^[0-9a-f-]{36}$/u.test(id)),
              o.workspaceId,
              o.userId,
            ]);
          }
        }
        // content_hash = hash of the topic's chunk contents in order (G5).
        const hashes = await c.query<{ id: string; contents: string[] | null }>(
          `select t.id, array_agg(ch.content order by ch.document_id, ch.recording_id, ch.position) filter (where ch.id is not null) as contents
             from public.topics t left join public.chunks ch on ch.topic_id = t.id
            where t.workspace_id = $1 and t.user_id = $2 group by t.id`,
          [o.workspaceId, o.userId],
        );
        for (const h of hashes.rows) {
          const hash = h.contents?.length ? createHash('sha256').update(h.contents.join('\u0000')).digest('hex') : null;
          await c.query(`update public.topics set content_hash = $2 where id = $1`, [h.id, hash]);
        }
        return { topicIds: [...idOf.values()] };
      });
    },

    /** Topics that have material and need this agent: never generated, or their content changed (G5). */
    async topicsNeeding(o: Owner, agent: PerTopicAgent): Promise<Array<{ id: string; title: string; contentHash: string; chunks: Array<{ id: string; content: string }> }>> {
      const r = await pool.query<{ id: string; title: string; contentHash: string; chunks: Array<{ id: string; content: string }> }>(
        `select t.id, t.title, t.content_hash as "contentHash",
                json_agg(json_build_object('id', ch.id, 'content', ch.content) order by ch.document_id, ch.recording_id, ch.position) as chunks
           from public.topics t
           join public.chunks ch on ch.topic_id = t.id
           left join public.topic_generation g on g.topic_id = t.id and g.agent = $3
          where t.workspace_id = $1 and t.user_id = $2 and t.priority <> 'excluded' and t.content_hash is not null
            and (g.topic_id is null or g.content_hash <> t.content_hash)
          group by t.id order by t.position`,
        [o.workspaceId, o.userId, agent],
      );
      return r.rows;
    },

    /** Records that a topic's results for an agent were generated from this content (resumable, G5). */
    async markGenerated(c: PoolClient | Pool, o: Owner, topicId: string, agent: PerTopicAgent, contentHash: string, runId: string): Promise<void> {
      await c.query(
        `insert into public.topic_generation (topic_id, agent, user_id, workspace_id, content_hash, run_id) values ($1, $2, $3, $4, $5, $6)
         on conflict (topic_id, agent) do update set content_hash = excluded.content_hash, run_id = excluded.run_id, generated_at = now()`,
        [topicId, agent, o.userId, o.workspaceId, contentHash, runId],
      );
    },

    async saveSummary(o: Owner, topicId: string, s: Summary, hash: string, runId: string) {
      await tx(pool, async (c) => {
        await c.query(`update public.topics set summary_simplified_ar = $3, summary_en = $4, key_concepts = $5, updated_at = now() where id = $1 and user_id = $2`, [
          topicId,
          o.userId,
          JSON.stringify(s.summarySimplifiedAr),
          JSON.stringify(s.summaryEn),
          JSON.stringify(s.keyConcepts),
        ]);
        await this.markGenerated(c, o, topicId, 'summariser', hash, runId);
      });
    },

    /** Generated terms of the topic are replaced; terms the student added by hand stay (FR-37). */
    async saveTerms(o: Owner, topicId: string, terms: Terms, hash: string, runId: string, chunkLocation: (chunkId: string) => unknown) {
      await tx(pool, async (c) => {
        await c.query(`delete from public.glossary_terms where topic_id = $1 and user_id = $2 and not is_manual`, [topicId, o.userId]);
        for (const term of terms.terms) {
          await c.query(
            `insert into public.glossary_terms (user_id, workspace_id, topic_id, term, simplified_arabic, english, source_location) values ($1, $2, $3, $4, $5, $6, $7)`,
            [o.userId, o.workspaceId, topicId, term.term, JSON.stringify(term.simplifiedAr), JSON.stringify(term.english), JSON.stringify(chunkLocation(term.chunkId) ?? null)],
          );
        }
        await this.markGenerated(c, o, topicId, 'terminology', hash, runId);
      });
    },

    async saveResources(o: Owner, topicId: string, r: Resources, providerOf: (url: string) => 'youtube' | 'tavily', hash: string, runId: string) {
      await tx(pool, async (c) => {
        for (const res of r.resources) {
          await c.query(
            `insert into public.resources (user_id, workspace_id, topic_id, kind, title, url, language, relevance, provider) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             on conflict (topic_id, url) do update set title = excluded.title, relevance = excluded.relevance`,
            [o.userId, o.workspaceId, topicId, res.kind, res.title, res.url, res.language, res.relevance, providerOf(res.url)],
          );
        }
        await this.markGenerated(c, o, topicId, 'resource_finder', hash, runId);
      });
    },

    /** A new quiz is added; earlier quizzes and their attempts are kept (G5, FR-73). */
    async saveQuiz(o: Owner, topicId: string, depth: string, quiz: Quiz, hash: string, runId: string) {
      await tx(pool, async (c) => {
        const q = await c.query<{ id: string }>(`insert into public.quizzes (user_id, workspace_id, topic_id, depth, question_count) values ($1, $2, $3, $4, $5) returning id`, [
          o.userId,
          o.workspaceId,
          topicId,
          depth,
          quiz.questions.length,
        ]);
        for (const [position, item] of quiz.questions.entries()) {
          await c.query(
            `insert into public.questions (user_id, workspace_id, quiz_id, position, kind, prompt, options, answer, explanation_ar, explanation_en) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              o.userId,
              o.workspaceId,
              q.rows[0]!.id,
              position,
              item.kind,
              JSON.stringify(item.prompt),
              item.options ? JSON.stringify(item.options) : null,
              JSON.stringify(item.kind === 'mcq' ? { index: item.correctIndex } : item.answer),
              JSON.stringify(item.explanationAr),
              JSON.stringify(item.explanationEn),
            ],
          );
        }
        await this.markGenerated(c, o, topicId, 'quiz_generator', hash, runId);
      });
    },

    async saveWritingQuestions(o: Owner, topicId: string, w: Writing, hash: string, runId: string) {
      await tx(pool, async (c) => {
        for (const item of w.questions) {
          await c.query(`insert into public.writing_questions (user_id, workspace_id, topic_id, prompt, model_answer) values ($1, $2, $3, $4, $5)`, [
            o.userId,
            o.workspaceId,
            topicId,
            JSON.stringify(item.prompt),
            JSON.stringify(item.modelAnswer),
          ]);
        }
        await this.markGenerated(c, o, topicId, 'writing_coach', hash, runId);
      });
    },

    /** A new plan version becomes current; earlier versions and completed sessions are kept (FR-56). */
    async savePlan(o: Owner, plan: PlanOutput) {
      await tx(pool, async (c) => {
        const v = await c.query<{ next: number }>(`select coalesce(max(version), 0) + 1 as next from public.study_plans where workspace_id = $1 and user_id = $2`, [o.workspaceId, o.userId]);
        await c.query(`update public.study_plans set is_current = false where workspace_id = $1 and user_id = $2 and is_current`, [o.workspaceId, o.userId]);
        const p = await c.query<{ id: string }>(
          `insert into public.study_plans (user_id, workspace_id, version, total_minutes, is_current) values ($1, $2, $3, $4, true) returning id`,
          [o.userId, o.workspaceId, v.rows[0]!.next, plan.sessions.reduce((n, s) => n + s.minutes, 0)],
        );
        for (const s of plan.sessions) {
          const sess = await c.query<{ id: string }>(
            `insert into public.study_sessions (user_id, workspace_id, plan_id, scheduled_date, duration_minutes, activities) values ($1, $2, $3, $4, $5, $6) returning id`,
            [o.userId, o.workspaceId, p.rows[0]!.id, s.date, s.minutes, JSON.stringify(s.activities)],
          );
          for (const topicId of s.topicIds) {
            await c.query(`insert into public.session_topics (session_id, topic_id, user_id, workspace_id) values ($1, $2, $3, $4) on conflict do nothing`, [
              sess.rows[0]!.id,
              topicId,
              o.userId,
              o.workspaceId,
            ]);
          }
        }
      });
    },
  };
}

export type ResultStore = ReturnType<typeof createResultStore>;
