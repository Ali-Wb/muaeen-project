import type { Agent, AgentResult } from '../../agents/agent';
import type { StructureInput, StructureOutput } from '../../agents/batchAgents';

/**
 * Builds a course's topic tree with the Structure Extractor (FR-59, G5).
 *
 * A course of up to 200 slides (NFR-6) may not fit in one request, so the
 * chunks are sent in batches, in teaching order. Each batch sees every topic
 * known so far — the course's existing topics and those found in earlier
 * batches — and may continue them, so a topic can span batches. The answers are
 * merged here; the order of topics follows the material, and existing topics
 * keep their ids.
 */
export interface ExistingTopic {
  id: string;
  title: string;
  parentId: string | null;
  estimatedMinutes: number | null;
}

export interface StructureChunk {
  id: string;
  fileName: string;
  location: string;
  preview: string;
  topicId: string | null;
}

/** A topic of the merged tree. `key` is an existing topic's id, or a new key ("new:…"). */
export interface TreeTopic {
  key: string;
  title: string;
  parentKey: string | null;
  estimatedMinutes: number;
  chunkIds: string[];
}

/** Chunks per request; about 200 characters each, so a batch stays well inside every configured model's context. */
export const STRUCTURE_BATCH_CHUNKS = 150;

interface Node {
  alias: string;
  key: string;
  title: string;
  parentAlias: string | null;
  existingMinutes: number | null;
  minutes: number;
  touched: boolean;
  chunkIds: string[];
  existing: boolean;
  created: number;
}

export async function extractStructure(
  agent: Agent<StructureInput, StructureOutput>,
  existing: ExistingTopic[],
  chunks: StructureChunk[],
  /** Turns the Guard's verdict into the output (throws when it is not 'ok'). */
  checked: (r: AgentResult<StructureOutput>) => StructureOutput,
  batchSize = STRUCTURE_BATCH_CHUNKS,
): Promise<TreeTopic[]> {
  const nodes = new Map<string, Node>();
  const aliasOfId = new Map<string, string>();
  let counter = 0;
  for (const t of existing) aliasOfId.set(t.id, `t${++counter}`);
  for (const t of existing) {
    nodes.set(aliasOfId.get(t.id)!, {
      alias: aliasOfId.get(t.id)!,
      key: t.id,
      title: t.title,
      parentAlias: t.parentId ? (aliasOfId.get(t.parentId) ?? null) : null,
      existingMinutes: t.estimatedMinutes,
      minutes: 0,
      touched: false,
      chunkIds: [],
      existing: true,
      created: nodes.size,
    });
  }
  const chunkAlias = new Map(chunks.map((c, i) => [`c${i + 1}`, c.id]));

  for (let b = 0; b * batchSize < chunks.length; b++) {
    const batch = chunks.slice(b * batchSize, (b + 1) * batchSize).map((c, i) => ({ c, alias: `c${b * batchSize + i + 1}` }));
    const out = checked(
      await agent.run({
        data: {
          topics: [...nodes.values()].map((n) => ({ alias: n.alias, title: n.title, parentAlias: n.parentAlias })),
          chunks: batch.map(({ c, alias }) => ({ alias, fileName: c.fileName, location: c.location, preview: c.preview, currentTopic: c.topicId ? (aliasOfId.get(c.topicId) ?? null) : null })),
        },
        context: { chunks: [] },
      }),
    );
    // New keys of this batch get aliases first, so parents given as new keys resolve.
    const local = new Map<string, string>();
    for (const t of out.topics) {
      if (nodes.has(t.key)) continue;
      const alias = `t${++counter}`;
      local.set(t.key, alias);
      nodes.set(alias, { alias, key: `new:${b}:${t.key.slice(4)}`, title: t.title, parentAlias: null, existingMinutes: null, minutes: 0, touched: false, chunkIds: [], existing: false, created: nodes.size });
    }
    const resolve = (key: string | null) => (key === null ? null : (local.get(key) ?? (nodes.has(key) ? key : null)));
    for (const t of out.topics) {
      const node = nodes.get(local.get(t.key) ?? t.key)!;
      node.title = t.title;
      node.parentAlias = resolve(t.parentKey);
      node.minutes += t.estimatedMinutes;
      node.touched = true;
      node.chunkIds.push(...t.chunks.map((a) => chunkAlias.get(a)!));
    }
  }
  return order([...nodes.values()], new Map(chunks.map((c, i) => [c.id, i])));
}

/** Teaching order: by the first chunk a topic (or anything inside it) covers; estimates of chapters add up their topics. */
function order(all: Node[], chunkIndex: Map<string, number>): TreeTopic[] {
  const children = new Map<string | null, Node[]>();
  const byAlias = new Map(all.map((n) => [n.alias, n]));
  for (const n of all) {
    const parent = n.parentAlias && byAlias.has(n.parentAlias) ? n.parentAlias : null;
    children.set(parent, [...(children.get(parent) ?? []), n]);
  }
  const first = new Map<string, number>();
  const minutes = new Map<string, number>();
  const visit = (n: Node): void => {
    const kids = children.get(n.alias) ?? [];
    kids.forEach(visit);
    const own = n.chunkIds.map((id) => chunkIndex.get(id) ?? Infinity);
    first.set(n.alias, Math.min(Infinity, ...own, ...kids.map((k) => first.get(k.alias)!)));
    minutes.set(n.alias, kids.length ? kids.reduce((s, k) => s + minutes.get(k.alias)!, 0) : n.touched ? n.minutes : (n.existingMinutes ?? n.minutes));
  };
  const roots = children.get(null) ?? [];
  roots.forEach(visit);
  // A new topic with no material anywhere under it is dropped; existing topics stay (their completion marks are kept, G5).
  const keep = (n: Node) => n.existing || first.get(n.alias)! < Infinity;
  const cmp = (x: number, y: number) => (x === y ? 0 : x < y ? -1 : 1); // Infinity-safe
  const sort = (list: Node[]) => [...list].filter(keep).sort((a, b) => cmp(first.get(a.alias)!, first.get(b.alias)!) || a.created - b.created);
  const out: TreeTopic[] = [];
  const walk = (n: Node, parentKey: string | null) => {
    out.push({ key: n.key, title: n.title, parentKey, estimatedMinutes: minutes.get(n.alias)!, chunkIds: n.chunkIds });
    for (const k of sort(children.get(n.alias) ?? [])) walk(k, n.key);
  };
  for (const r of sort(roots)) walk(r, null);
  return out;
}
