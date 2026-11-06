import type { Depth } from '@muaeen/shared';

/**
 * The batch agents of a processing run (Arch §5.3, Figure 4). Each is its own
 * class behind the common interface (NFR-31); BaseAgent sends every output
 * through the Content Integrity Guard. Their prompts are in server/prompts/
 * (NFR-33) and their models come from configuration (NFR-32, DECISIONS.md D4).
 * Rules a schema cannot express are checked in code here (FR-61): a broken rule
 * is invalid output and the model is asked again.
 */

export interface TopicMaterial {
  topicId: string;
  title: string;
  chunks: Array<{ id: string; content: string }>;
}

export type DepthMaterial = TopicMaterial & { depth: Depth };

export const material = (t: TopicMaterial) => t.chunks.map((c) => `[chunk ${c.id}]\n${c.content}`).join('\n\n');

export const DEPTH_WORDS: Record<Depth, string> = {
  quick_review: 'quick review (the essentials only)',
  standard: 'standard',
  deep: 'deep study (every point the material makes, with its evidence)',
};

export const hasText = (blocks: Array<{ type: string; lang?: string }>, lang: 'ar' | 'en') => blocks.some((b) => b.type === 'text' && b.lang === lang);
