import { z, type ZodType } from 'zod';
import type { StreamPart } from '@muaeen/shared';
import type { LLMAdapter } from '../adapters/openrouter';
import type { CheckedOutput, ContentIntegrityGuard, GuardContext } from '../guard/contentIntegrityGuard';
import { GuardStream, type StreamEnd } from '../guard/guardStream';
import { SchemaViolation } from '../guard/contentIntegrityGuard';
import { loadPrompt, SYSTEM_PROMPT_VERSION } from './prompts';

/**
 * The agent framework (Arch §5.3; UML Figure 6). Every agent implements Agent
 * through BaseAgent, whose run() is a template method:
 *   buildPrompt(input) → callModel(prompt) → validate(raw) → guard.check(output)
 * so no agent can return or store anything the Guard has not checked (NFR-10,
 * NFR-31). Prompts are versioned files (NFR-33); the model comes from config
 * (NFR-32).
 */
export type AgentMode = 'batch' | 'onDemand';

export type AgentName =
  | 'transcriber'
  | 'structure_extractor'
  | 'summariser'
  | 'terminology'
  | 'study_planner'
  | 'resource_finder'
  | 'quiz_generator'
  | 'writing_coach'
  | 'simplifier'
  | 'tutor';

/** Input to any agent: its own data plus the material it may use (the Guard's context). */
export interface AgentInput<D = unknown> {
  data: D;
  context: GuardContext;
  /** Stops a streamed answer when the student goes away. */
  signal?: AbortSignal;
}

/** What an agent returns: the checked output, plus what is stored with it for traceability (NFR-33). */
export type AgentResult<T> = CheckedOutput<T> & { agent: AgentName; model: string; promptVersion: string; attempts: number };

/** UML: «interface» Agent. */
export interface Agent<D = unknown, T = unknown> {
  getName(): AgentName;
  getMode(): AgentMode;
  run(input: AgentInput<D>): Promise<AgentResult<T>>;
}

export class AgentFailed extends Error {
  constructor(
    public readonly agent: AgentName,
    message: string,
    public readonly attempts: number,
  ) {
    super(`${agent}: ${message}`);
    this.name = 'AgentFailed';
  }
}

export interface PromptTemplate {
  name: string;
  version: number;
}

export interface BaseAgentDeps {
  llm: LLMAdapter;
  guard: ContentIntegrityGuard;
  model: string;
}

/** UML: «abstract» BaseAgent. */
export abstract class BaseAgent<D, T> implements Agent<D, T> {
  /** Class Diagram 3: AgentOrchestrator.maxRetries = 3 — attempts at a valid response (FR-61). */
  static readonly maxRetries = 3;

  protected readonly model: string;
  /** UML: BaseAgent "uses" LLMAdapter. */
  protected readonly llm: LLMAdapter;
  /** UML: BaseAgent «use» ContentIntegrityGuard — every output passes it. */
  protected readonly guard: ContentIntegrityGuard;
  protected abstract readonly template: PromptTemplate;
  protected abstract readonly schema: ZodType<T>;
  protected abstract readonly mode: AgentMode;
  protected abstract readonly name: AgentName;

  constructor(protected readonly deps: BaseAgentDeps) {
    this.model = deps.model;
    this.llm = deps.llm;
    this.guard = deps.guard;
  }

  getName(): AgentName {
    return this.name;
  }

  getMode(): AgentMode {
    return this.mode;
  }

  /** Template variables for this agent's prompt, from its input (everything except {{system}}). */
  protected abstract promptVariables(input: AgentInput<D>): Record<string, string>;

  /** The full prompt: the shared system rules (FR-30, FR-48, FR-49, CON-4, NFR-22) and the agent's template. */
  protected buildPrompt(input: AgentInput<D>): string {
    return loadPrompt(this.template.name, this.template.version, { system: loadPrompt('_system', SYSTEM_PROMPT_VERSION), ...this.promptVariables(input) });
  }

  /**
   * The output schema as JSON Schema, sent as the reply's required format
   * (structured outputs): a model that supports it cannot leave a field out
   * or split an item in two. Rules a JSON Schema cannot express (refinements,
   * repairs) are still checked in validate().
   */
  private jsonSchema(): { name: string; schema: Record<string, unknown> } | undefined {
    try {
      return { name: this.name, schema: z.toJSONSchema(this.schema, { io: 'output', unrepresentable: 'any' }) as Record<string, unknown> };
    } catch {
      return undefined;
    }
  }

  protected callModel(prompt: string): Promise<string> {
    return this.llm.complete(prompt, this.model, { json: true, jsonSchema: this.jsonSchema(), maxTokens: 8192 });
  }

  /**
   * Parses the model's text as JSON (tolerating a ```json fence) and checks it
   * against the schema. Agents may add rules of their own (e.g. G18) by
   * overriding it and throwing SchemaViolation, which triggers a retry.
   */
  protected validate(raw: string, _input: AgentInput<D>): T {
    const json = raw.trim().replace(/^```(?:json)?\s*/u, '').replace(/\s*```$/u, '');
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      throw new SchemaViolation('The response was not valid JSON.');
    }
    return this.guard.validateSchema(parsed, this.schema);
  }

  async run(input: AgentInput<D>): Promise<AgentResult<T>> {
    const base = this.buildPrompt(input);
    let prompt = base;
    let lastError = '';
    for (let attempt = 1; attempt <= BaseAgent.maxRetries; attempt++) {
      const raw = await this.callModel(prompt);
      try {
        const output = this.validate(raw, input);
        const checked = await this.guard.check(output, this.schema, input.context);
        return { ...checked, agent: this.name, model: this.model, promptVersion: `${this.template.name}/v${this.template.version}`, attempts: attempt };
      } catch (err) {
        if (!(err instanceof SchemaViolation)) throw err;
        lastError = err.message;
        // FR-61: retry with the validation error so the model can correct itself.
        prompt = `${base}\n\nYour previous response was rejected because it did not match the required format:\n${lastError}\nReply again with JSON only, in the required format.`;
      }
    }
    throw new AgentFailed(this.name, `no valid response after ${BaseAgent.maxRetries} attempts: ${lastError}`, BaseAgent.maxRetries);
  }

  /**
   * On-demand agents (Simplifier, Tutor) stream their answer: the model writes
   * text with inline markers and every segment is checked by the Guard before
   * it is yielded, with its section (simplified Arabic or English) for answers
   * shown side by side (Arch §9.4; FR-27, FR-67, FR-69). A personal ruling
   * request is answered with the fixed reply without calling the model (FR-48).
   */
  async *runStreamParts(input: AgentInput<D>): AsyncGenerator<{ parts: StreamPart[] } | { end: StreamEnd | 'ruling' }> {
    if (input.context.question && (await this.guard.isRulingRequest(input.context.question))) {
      yield { end: 'ruling' };
      return;
    }
    let result: StreamEnd = { covered: false, citations: [], ungrounded: false, formatBroken: true };
    // FR-61: a response that breaks the marker format is asked for again; nothing of it has been shown.
    for (let attempt = 1; attempt <= BaseAgent.maxRetries; attempt++) {
      const stream = new GuardStream(this.deps.guard, input.context);
      for await (const delta of this.llm.stream(this.buildPrompt(input), this.model, { signal: input.signal })) {
        const parts = await stream.pushParts(delta);
        if (parts.length) yield { parts };
        if (stream.notCovered) break;
      }
      const end = await stream.endParts();
      if (end.parts.length) yield { parts: end.parts };
      result = end.result;
      if (!result.formatBroken || input.signal?.aborted) break;
    }
    yield { end: result };
  }
}
