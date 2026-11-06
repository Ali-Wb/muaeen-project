import type { WebSocket } from 'ws';
import { z } from 'zod';
import { LIVE_FILE_NAME_MAX, type LiveServerMessage } from '@muaeen/shared';
import type { LiveSession } from '../../adapters/speechToText';
import type { TokenVerifier } from '../../adapters/supabaseAuth';
import { pcmDecoder, type PcmDecoder } from '../../services/audio/ffmpeg';
import { initSegment, type LiveMime, type LiveService } from '../../services/live/liveService';
import type { LiveTextService } from '../../services/live/liveText';
import type { UserService } from '../../services/userService';
import type { WebSocketRoute } from './gateway';

const hello = z.strictObject({
  type: z.literal('hello'),
  token: z.string().min(1),
  workspaceId: z.uuid(),
  recordingId: z.uuid().nullable().optional(),
  mime: z.string().min(1).max(100),
  permissionConfirmed: z.boolean(),
  fileName: z.string().trim().min(1).max(LIVE_FILE_NAME_MAX),
});

const HELLO_TIMEOUT_MS = 10_000;
/** One MediaRecorder chunk of about a second at 24 kbit/s is ~3 KB; anything this big is not one. */
const MAX_FRAME_BYTES = 1024 * 1024;
/** Chunks waiting for an earlier one before the live decoder gives up waiting and skips ahead. */
const MAX_OUT_OF_ORDER = 5;
/** The browser sends its chunks in order from the last one stored; a number far beyond that is a broken client. */
const MAX_SEQ_AHEAD = 100;

export interface LiveSocketDeps {
  verifier: TokenVerifier;
  users: Pick<UserService, 'ensure'>;
  live: LiveService;
  liveText: LiveTextService;
  /** G10: a live recording may not grow beyond the upload limit. */
  maxBytes: number;
}

/**
 * /api/live (Arch §9.2; FR-20, FR-21, NFR-2, NFR-26, NFR-34). One socket is one
 * stretch of connection; a recording may span many after drops or a reload.
 * The connection holds no state that matters: chunks are in the database
 * before they are acknowledged, and the live decoder is rebuilt on reconnect.
 * Live text comes from the speech-to-text stream through ffmpeg (G14); it is
 * for watching the lecture as it happens. The saved transcript is made from
 * the whole recording when the student stops (NFR-26).
 */
export function liveSocketRoute(deps: LiveSocketDeps): WebSocketRoute {
  return (socket: WebSocket) => {
    const send = (m: LiveServerMessage) => socket.readyState === socket.OPEN && socket.send(JSON.stringify(m));
    const fail = (code: Extract<LiveServerMessage, { type: 'error' }>['code'], missing?: number[]) => {
      send({ type: 'error', code, ...(missing ? { missing } : {}) });
      socket.close(1000);
    };

    let session: { userId: string; workspaceId: string; recordingId: string; mime: LiveMime; bytes: number; highSeq: number } | null = null;
    let decoder: PcmDecoder | null = null;
    let stt: LiveSession | null = null;
    let nextFeed = 0;
    const waiting = new Map<number, Buffer>();
    let stopping = false;
    // Messages are handled one at a time, in order: a chunk is stored before the next is read.
    let queue: Promise<void> = Promise.resolve();

    const helloTimer = setTimeout(() => !session && fail('unauthorized'), HELLO_TIMEOUT_MS);

    const startLiveText = async (prime: Buffer | null) => {
      try {
        stt = await deps.liveText.open(
          (p) => send({ type: 'text', ...p }),
          (err) => {
            console.error('[api] live text stream lost:', err.message);
            send({ type: 'notice', code: 'live_text_unavailable' });
          },
        );
      } catch (err) {
        // The recording itself goes on; its transcript is made from the audio when it stops (Arch §9.2).
        console.error('[api] live text unavailable:', err instanceof Error ? err.message : err);
        send({ type: 'notice', code: 'live_text_unavailable' });
        return;
      }
      if (socket.readyState !== socket.OPEN) return stt.close();
      decoder = pcmDecoder((pcm) => stt?.send(pcm), () => undefined);
      if (prime) decoder.write(prime);
    };

    const feed = (seq: number, data: Buffer) => {
      if (!decoder || seq < nextFeed) return;
      waiting.set(seq, data);
      if (!waiting.has(nextFeed) && waiting.size > MAX_OUT_OF_ORDER) nextFeed = Math.min(...waiting.keys());
      while (waiting.has(nextFeed)) {
        decoder.write(waiting.get(nextFeed)!);
        waiting.delete(nextFeed);
        nextFeed += 1;
      }
    };

    const onHello = async (raw: unknown) => {
      const h = hello.safeParse(raw);
      if (!h.success) return fail('unauthorized');
      const user = await deps.verifier.verify(h.data.token);
      if (!user) return fail('unauthorized');
      await deps.users.ensure(user.id, user.email);
      const r = await deps.live.open(user.id, h.data);
      if (r.status !== 'ok') return fail(r.status);
      clearTimeout(helloTimer);
      session = { userId: user.id, workspaceId: r.workspaceId, recordingId: r.recordingId, mime: r.mime, bytes: r.storedBytes, highSeq: r.maxSeq };
      nextFeed = r.maxSeq + 1;
      // Resuming: the decoder needs the container header from the first chunk to read later ones.
      const first = r.maxSeq >= 0 ? await deps.live.firstChunk(user.id, r.recordingId) : null;
      await startLiveText(first ? initSegment(first, r.mime) : null);
      send({ type: 'ready', recordingId: r.recordingId, maxSeq: r.maxSeq });
    };

    const onChunk = async (frame: Buffer) => {
      if (!session || stopping || frame.length < 5 || frame.length > MAX_FRAME_BYTES) return;
      const seq = frame.readUInt32BE(0);
      const data = frame.subarray(4);
      if (seq > session.highSeq + MAX_SEQ_AHEAD) return fail('bad_format');
      if (session.bytes + data.length > deps.maxBytes) return fail('too_long');
      // Only new chunks count toward the size limit; a resent one is acknowledged again.
      if (await deps.live.storeChunk(session.userId, session.workspaceId, session.recordingId, seq, data)) session.bytes += data.length;
      session.highSeq = Math.max(session.highSeq, seq);
      send({ type: 'ack', seq });
      feed(seq, data);
    };

    const onStop = async () => {
      if (!session || stopping) return;
      stopping = true;
      decoder?.end();
      await stt?.finish().catch(() => undefined); // the last words of live text, at most a few seconds
      const r = await deps.live.finish(session.userId, session.recordingId);
      if (r.status === 'saved') {
        send({ type: 'saved', recordingId: session.recordingId, jobId: r.jobId });
        socket.close(1000);
      } else fail(r.status, r.status === 'missing_chunks' ? r.missing : undefined);
    };

    socket.on('message', (raw, isBinary) => {
      queue = queue
        .then(async () => {
          if (isBinary) return onChunk(Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer));
          let msg: unknown;
          try {
            msg = JSON.parse(raw.toString());
          } catch {
            return;
          }
          const type = (msg as { type?: unknown })?.type;
          if (type === 'hello' && !session) return onHello(msg);
          if (type === 'stop') return onStop();
        })
        .catch((err: unknown) => {
          console.error('[api] live socket:', err instanceof Error ? err.message : err);
          fail('internal');
        });
    });

    socket.on('close', () => {
      clearTimeout(helloTimer);
      decoder?.kill();
      stt?.close();
    });
  };
}
