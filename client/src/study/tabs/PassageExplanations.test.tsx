import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PassageExplanations } from './PassageExplanations';

const postEventStream = vi.fn();
vi.mock('../../lib/eventStream', () => ({ postEventStream: (...a: unknown[]) => postEventStream(...a) }));

const explanation = (passage: string) => ({
  explanation: {
    id: 'e1',
    topicId: 'topic-a',
    location: null,
    passage,
    verses: [],
    createdAt: '2026-11-06T10:00:00Z',
    explanation: { ar: [{ type: 'text', lang: 'ar', text: 'شرح مبسط' }], en: [{ type: 'text', lang: 'en', text: 'A plain explanation' }] },
  },
  cached: false,
});

describe('PassageExplanations', () => {
  beforeEach(() => postEventStream.mockReset());

  it("does not show one topic's explanation in another topic (audit E-9)", async () => {
    // As a real stream, the answer arrives after the request was sent.
    postEventStream.mockImplementationOnce(async (_p: string, _b: unknown, on: (e: string, d: unknown) => void) => {
      await new Promise((r) => setTimeout(r, 10));
      on('end', explanation('نص الموضوع الأول'));
    });
    const request = { key: 1, passage: 'نص الموضوع الأول', chunkId: null, topicId: 'topic-a' };
    const view = render(<PassageExplanations workspaceId="w1" topicId="topic-a" request={request} />);
    expect(await screen.findByText('A plain explanation')).toBeTruthy();
    view.rerender(<PassageExplanations workspaceId="w1" topicId="topic-b" request={request} />);
    await waitFor(() => expect(screen.queryByText('A plain explanation')).toBeNull());
  });
});
