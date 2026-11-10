import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Prompts are versioned templates kept outside the code (NFR-33):
 * server/prompts/<name>/v<N>.md. A new version is a new file; old versions are
 * kept so stored results can be traced to the prompt that produced them.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
// From src/agents (tsx) or from dist (bundled build).
const PROMPTS_DIR = [path.resolve(here, '../../prompts'), path.resolve(here, '../prompts')].find((d) => existsSync(d)) ?? path.resolve(here, '../../prompts');

/** The shared rules (server/prompts/_system) every agent prompt starts with. v2 adds rule 7: blocks never inside a text value (free models broke the JSON there). */
export const SYSTEM_PROMPT_VERSION = 2;

const cache = new Map<string, string>();

export function loadPrompt(name: string, version: number, vars: Record<string, string> = {}): string {
  const key = `${name}/v${version}`;
  let template = cache.get(key);
  if (template === undefined) {
    template = readFileSync(path.join(PROMPTS_DIR, name, `v${version}.md`), 'utf8');
    cache.set(key, template);
  }
  return template.replace(/\{\{(\w+)\}\}/g, (_, v: string) => {
    if (!(v in vars)) throw new Error(`Prompt ${key} needs {{${v}}}`);
    return vars[v]!;
  });
}
