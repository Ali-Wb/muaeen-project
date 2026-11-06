import { BaseAgent, type AgentInput } from './agent';
import { type ContextChunk, listChunks, streamed } from './onDemandShared';

// ---------------------------------------------------------------- Simplifier (FR-27, FR-28, FR-30)

export interface SimplifierInput {
  passage: string;
  place: string;
  context: ContextChunk[];
}

export class Simplifier extends BaseAgent<SimplifierInput, unknown> {
  protected readonly name = 'simplifier' as const;
  protected readonly mode = 'onDemand' as const;
  protected readonly template = { name: 'simplifier', version: 1 };
  protected readonly schema = streamed;
  protected promptVariables({ data }: AgentInput<SimplifierInput>) {
    const words = data.passage.split(/\s+/u).length;
    return {
      passage: data.passage,
      place: data.place || 'place not known',
      context: listChunks(data.context),
      length: words <= 40 ? 'Two to four sentences.' : words <= 150 ? 'One short paragraph.' : 'One or two paragraphs.',
    };
  }
}
