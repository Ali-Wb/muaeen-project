import { z } from 'zod';
import { SchemaViolation } from '../guard/contentIntegrityGuard';
import { BaseAgent, type AgentInput } from './agent';

// ---------------------------------------------------------------- Structure Extractor (FR-59, G5)

/**
 * One batch of a course's material. Topics and chunks are given short aliases
 * (t1, c1, …) so the model never has to copy long ids, and a mistyped id is
 * detected. services/orchestrator/structure.ts splits a large course into
 * batches and merges the answers (NFR-6).
 */
export interface StructureInput {
  /** Topics already known: from the database, and found in earlier batches of this run. */
  topics: Array<{ alias: string; title: string; parentAlias: string | null }>;
  chunks: Array<{ alias: string; fileName: string; location: string; preview: string; currentTopic: string | null }>;
}

export const structureSchema = z.strictObject({
  topics: z.array(
    z.strictObject({
      key: z.string().min(1),
      title: z.string().trim().min(1).max(200),
      parentKey: z.string().min(1).nullable(),
      estimatedMinutes: z.int().min(0).max(600),
      chunks: z.array(z.string()),
    }),
  ),
});
export type StructureOutput = z.infer<typeof structureSchema>;

export class StructureExtractor extends BaseAgent<StructureInput, StructureOutput> {
  protected readonly name = 'structure_extractor' as const;
  protected readonly mode = 'batch' as const;
  protected readonly template = { name: 'structure_extractor', version: 2 };
  protected readonly schema = structureSchema;
  protected promptVariables({ data }: AgentInput<StructureInput>) {
    return {
      topics: data.topics.length ? data.topics.map((t) => `${t.alias}: ${t.title}${t.parentAlias ? ` (in ${t.parentAlias})` : ''}`).join('\n') : '(none yet)',
      chunks: data.chunks.map((c) => `${c.alias} (${c.fileName}, ${c.location})${c.currentTopic ? ` [now in ${c.currentTopic}]` : ''}: ${c.preview}`).join('\n'),
    };
  }
  /**
   * Keys are known topic aliases or "new:…"; chunks are aliases of this batch,
   * each in one topic at most (a repeat is dropped); parents exist; no cycles.
   */
  protected override validate(raw: string, input: AgentInput<StructureInput>): StructureOutput {
    const out = super.validate(raw, input);
    const known = new Set(input.data.topics.map((t) => t.alias));
    const batch = new Set(input.data.chunks.map((c) => c.alias));
    const keys = new Set<string>();
    const placed = new Set<string>();
    for (const t of out.topics) {
      if (!known.has(t.key) && !/^new:[\w-]+$/u.test(t.key)) throw new SchemaViolation(`topic key "${t.key}" is neither a listed topic nor "new:<number>"`);
      if (keys.has(t.key)) throw new SchemaViolation(`topic key "${t.key}" is used twice`);
      keys.add(t.key);
      const unknown = t.chunks.filter((c) => !batch.has(c));
      if (unknown.length) throw new SchemaViolation(`unknown chunk ids ${unknown.slice(0, 5).join(', ')}: use only the chunk ids listed`);
      t.chunks = t.chunks.filter((c) => !placed.has(c) && placed.add(c));
    }
    const parentOf = new Map(out.topics.map((t) => [t.key, t.parentKey]));
    for (const t of input.data.topics) if (!parentOf.has(t.alias)) parentOf.set(t.alias, t.parentAlias);
    for (const t of out.topics) {
      if (t.parentKey && !keys.has(t.parentKey) && !known.has(t.parentKey)) throw new SchemaViolation(`parentKey ${t.parentKey} is not a topic`);
      const seen = new Set([t.key]);
      for (let p = t.parentKey; p; p = parentOf.get(p) ?? null) {
        if (seen.has(p)) throw new SchemaViolation(`topic ${t.key} is inside itself`);
        seen.add(p);
      }
    }
    return out;
  }
}
