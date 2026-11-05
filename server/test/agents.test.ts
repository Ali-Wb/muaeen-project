import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { LLMAdapter } from '../src/adapters/openrouter';
import { AgentFailed, BaseAgent, type AgentInput } from '../src/agents/agent';
import { agentRichText } from '../src/agents/schemas';
import { ContentIntegrityGuard } from '../src/guard/contentIntegrityGuard';
import { MemoryQuranRepository } from '../src/guard/quran/memoryQuranRepository';
import { loadSourceVerses } from '../src/guard/quran/tanzil';

/** BaseAgent's template method with a scripted model (no network). */
const outputSchema = z.strictObject({ summary: agentRichText });

class TestAgent extends BaseAgent<{ topic: string }, z.infer<typeof outputSchema>> {
  protected readonly template = { name: 'summariser', version: 1 };
  protected readonly schema = outputSchema;
  protected readonly mode = 'batch' as const;
  protected readonly name = 'summariser' as const;
  protected promptVariables(input: AgentInput<{ topic: string }>) {
    return { topic: input.data.topic, material: '' };
  }
}

function scripted(responses: string[]) {
  const prompts: string[] = [];
  const llm: LLMAdapter = {
    complete: vi.fn(async (prompt: string) => {
      prompts.push(prompt);
      return responses.shift() ?? '{}';
    }),
    stream: async function* () {},
    embed: async () => [],
  };
  return { llm, prompts };
}

const guard = new ContentIntegrityGuard(new MemoryQuranRepository(loadSourceVerses()));
const input: AgentInput<{ topic: string }> = { data: { topic: 'الطهارة' }, context: { chunks: [] } };
const valid = JSON.stringify({ summary: [{ type: 'text', lang: 'ar', text: 'الطهارة شرط للصلاة.' }, { type: 'verse_ref', surah: 1, ayahFrom: 1, ayahTo: 1 }] });

describe('BaseAgent (template method)', () => {
  it('returns a valid output after the Guard, with model, prompt version and the shared system rules', async () => {
    const { llm, prompts } = scripted([valid]);
    const check = vi.spyOn(guard, 'check');
    const result = await new TestAgent({ llm, guard, model: 'test/model' }).run(input);
    expect(check).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ status: 'ok', agent: 'summariser', model: 'test/model', promptVersion: 'summariser/v1', attempts: 1 });
    if (result.status !== 'ok') throw new Error();
    // The verse reference was resolved by the Guard to the verified text.
    expect(result.output.summary[1]).toMatchObject({ type: 'verse', surah: 1, ayahFrom: 1 });
    expect(prompts[0]).toContain('NEVER write the text of a Quranic verse');
    check.mockRestore();
  });

  it('retries invalid output with the validation error, then succeeds', async () => {
    const { llm, prompts } = scripted(['not json', JSON.stringify({ summary: [] }), valid]);
    const result = await new TestAgent({ llm, guard, model: 'm' }).run(input);
    expect(result.attempts).toBe(3);
    expect(prompts[1]).toContain('previous response was rejected');
    expect(prompts[2]).toContain('summary');
  });

  it('fails after maxRetries = 3 invalid responses (FR-61)', async () => {
    const { llm } = scripted(['{}', '{}', '{}', valid]);
    await expect(new TestAgent({ llm, guard, model: 'm' }).run(input)).rejects.toBeInstanceOf(AgentFailed);
    expect(llm.complete).toHaveBeenCalledTimes(3);
  });

  it("rejects 'verse' and 'quote' blocks written by the agent and retries", async () => {
    const forged = JSON.stringify({ summary: [{ type: 'verse', surah: 1, ayahFrom: 1, ayahTo: 1, text: 'invented' }] });
    const { llm, prompts } = scripted([forged, valid]);
    const result = await new TestAgent({ llm, guard, model: 'm' }).run(input);
    expect(result.attempts).toBe(2);
    expect(prompts[1]).toContain('"verse" are not allowed');
  });

  it('calls the Guard on every successful run', async () => {
    const check = vi.spyOn(guard, 'check');
    for (let i = 0; i < 3; i++) await new TestAgent({ llm: scripted([valid]).llm, guard, model: 'm' }).run(input);
    expect(check).toHaveBeenCalledTimes(3);
    check.mockRestore();
  });
});
