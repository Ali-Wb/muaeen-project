import { API_BASE, ApiError, authHeaders } from '../services/apiClient';

/**
 * POSTs a request whose answer streams back as Server-Sent Events (the
 * explanation of a passage, a tutor answer; Arch §8, FR-69). fetch streaming,
 * because EventSource can neither POST nor send the Authorization header.
 * Resolves when the stream ends; a refused request throws ApiError.
 */
export async function postEventStream(path: string, body: unknown, onEvent: (event: string, data: unknown) => void, signal?: AbortSignal): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: { ...(await authHeaders()), 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) return;
    throw new ApiError('network', 0, (err as Error).message);
  }
  if (!res.ok || !res.body) {
    const json = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(json?.error?.code ?? 'internal', res.status, json?.error?.message ?? `HTTP ${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let split;
      while ((split = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, split);
        buffer = buffer.slice(split + 2);
        let event = 'message';
        let data = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data += line.slice(5).trim();
        }
        if (data) onEvent(event, JSON.parse(data));
      }
    }
  } catch (err) {
    if (signal?.aborted) return;
    throw new ApiError('network', 0, (err as Error).message);
  }
}
