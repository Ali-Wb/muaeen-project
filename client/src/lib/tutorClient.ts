import type { ChatEnd, ChatRequest, StreamPart } from '@muaeen/shared';
import { postEventStream } from './eventStream';

/** What the tutor panel does with the answer as it arrives (19: showAnswer). */
export interface ShowAnswer {
  part(part: StreamPart): void;
  end(end: ChatEnd): void;
  error(code: string): void;
}

/**
 * "browser : Client" of the Ask-the-tutor sequence diagram (UML Figure 3):
 * 1: askQuestion(text) → 2: POST /chat(question); 18: stream(answer, citations) → 19: showAnswer.
 */
export class Client {
  constructor(private readonly workspaceId: string) {}

  /** 1: the student asks a question, optionally limited to the open topic (FR-71). */
  askQuestion(text: string, topicId: string | null, showAnswer: ShowAnswer, signal?: AbortSignal): Promise<void> {
    return this.postChat({ question: text, topicId }, showAnswer, signal);
  }

  /** 2: POST /chat(question) — the answer comes back as a stream of server-sent events. */
  private postChat(request: ChatRequest, showAnswer: ShowAnswer, signal?: AbortSignal): Promise<void> {
    return postEventStream(`/workspaces/${this.workspaceId}/chat`, request, (event, data) => this.stream(event, data, showAnswer), signal);
  }

  /** 18: each checked part of the answer as it arrives, then the saved exchange with its citations. */
  stream(event: string, data: unknown, showAnswer: ShowAnswer): void {
    if (event === 'part') showAnswer.part(data as StreamPart);
    else if (event === 'end') showAnswer.end(data as ChatEnd);
    else if (event === 'error') showAnswer.error((data as { code: string }).code);
  }
}
