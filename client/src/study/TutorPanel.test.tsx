import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TutorPanel } from './TutorPanel';

const postEventStream = vi.fn();
vi.mock('../lib/eventStream', () => ({ postEventStream: (...a: unknown[]) => postEventStream(...a) }));
vi.mock('../services/apiClient', async (orig) => ({ ...(await orig<object>()), api: { chatHistory: async () => [] } }));

const renderPanel = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TutorPanel workspaceId="w1" topic={null} onOpenLocation={() => undefined} />
    </QueryClientProvider>,
  );

describe('TutorPanel', () => {
  beforeEach(() => postEventStream.mockReset());

  it('after a failed answer the question is given back and the next ask is sent (audit B-1)', async () => {
    postEventStream.mockImplementationOnce(async (_p: string, _b: unknown, on: (e: string, d: unknown) => void) => on('error', { code: 'service_unavailable' }));
    postEventStream.mockImplementationOnce(async () => undefined);
    renderPanel();
    const box = await screen.findByRole('textbox');
    await userEvent.type(box, 'ما تعريف الفقه؟');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText(/not available right now/i)).toBeTruthy();
    // The student's question is not lost and asking again works.
    expect((box as HTMLTextAreaElement).value).toBe('ما تعريف الفقه؟');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(postEventStream).toHaveBeenCalledTimes(2));
  });
});
