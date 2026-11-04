import type { JobState } from '@muaeen/shared';
import { API_BASE, authHeaders } from '../services/apiClient';

/**
 * Follows a job's progress over Server-Sent Events (FR-58, Arch §8). Uses
 * fetch with a streamed body, not EventSource, because EventSource cannot send
 * the Authorization header; fetch streaming works in Chrome, Firefox, Edge and
 * Safari (14.1+). The server always sends the current state first, so a lost
 * connection is simply opened again (NFR-8).
 */
export function followJob(jobId: string, onState: (job: JobState) => void, onEnd: (status: string) => void): () => void {
  const controller = new AbortController();
  let attempt = 0;

  async function connect(): Promise<void> {
    while (!controller.signal.aborted) {
      try {
        const res = await fetch(`${API_BASE}/jobs/${jobId}/stream`, { headers: await authHeaders(), signal: controller.signal, cache: 'no-store' });
        if (res.status === 404 || res.status === 401) {
          onEnd(res.status === 404 ? 'deleted' : 'unauthorized');
          return;
        }
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        attempt = 0;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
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
            if (!data) continue; // comment / keep-alive
            const parsed = JSON.parse(data) as JobState & { status: string };
            if (event === 'state') onState(parsed);
            if (event === 'end') {
              onEnd(parsed.status);
              return;
            }
          }
        }
      } catch {
        if (controller.signal.aborted) return;
      }
      // Reconnect with backoff (1 s, 2 s, 4 s … up to 15 s).
      attempt++;
      await new Promise((r) => setTimeout(r, Math.min(15_000, 1000 * 2 ** (attempt - 1))));
    }
  }

  void connect();
  return () => controller.abort();
}
