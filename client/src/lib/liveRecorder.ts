import { LIVE_BITS_PER_SECOND, LIVE_TIMESLICE_MS, type LiveClientMessage, type LiveErrorCode, type LiveServerMessage } from '@muaeen/shared';
import { API_BASE } from '../services/apiClient';
import { supabase } from './supabase';
import { liveStore, type LiveSessionRecord } from './liveStore';

/**
 * Live lecture recording on the device (Arch §9.2, Figure 6; FR-20, NFR-26):
 * MediaRecorder makes a chunk about every second (WebM/Opus in Chrome and
 * Firefox, MP4/AAC in Safari, NFR-29); each chunk is saved in IndexedDB, then
 * sent over the /api/live WebSocket, and removed when the server acknowledges
 * it. When the connection drops, recording goes on and chunks wait on the
 * device; when it returns they are sent in order. A reloaded page resumes the
 * upload of what was recorded and saves it.
 */
export type LivePhase = 'recording' | 'saving' | 'saved' | 'empty' | 'failed';
export type LiveConnection = 'connecting' | 'online' | 'offline';
export type LiveFailure = LiveErrorCode | 'storage';

export interface LiveSnapshot {
  phase: LivePhase;
  connection: LiveConnection;
  seconds: number;
  /** Chunks on the device not yet confirmed by the server. */
  unsent: number;
  /** Final pieces of live text; `low` when recognised with low confidence (FR-26). */
  finals: Array<{ text: string; low: boolean }>;
  interim: string;
  liveTextUnavailable: boolean;
  recordingId: string | null;
  jobId: string | null;
  error: LiveFailure | null;
  fileName: string;
}

const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm'];
/** A chunk not acknowledged within this time means the connection is gone even if the socket looks open. */
const ACK_TIMEOUT_MS = 10_000;
const MAX_BACKOFF_MS = 10_000;
/** Errors after which trying again cannot help. */
const FINAL_ERRORS: LiveErrorCode[] = ['not_found', 'archived', 'permission_required', 'bad_format', 'missing_chunks'];

export function pickMimeType(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  return MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m)) ?? null;
}

function socketUrl(): string {
  const base = API_BASE.startsWith('http') ? API_BASE : `${window.location.origin}${API_BASE}`;
  return `${base.replace(/^http/u, 'ws')}/live`;
}

export class LiveController {
  private snap: LiveSnapshot;
  private listeners = new Set<() => void>();
  private recorder: MediaRecorder | null = null;
  private recorderDone: boolean;
  private nextSeq = 0;
  private writes: Promise<void> = Promise.resolve();
  private ws: WebSocket | null = null;
  private ready = false;
  private sentUpTo = -1;
  private pumping = false;
  private stopSent = false;
  private sentAt = new Map<number, number>();
  private openedAt = 0;
  private retry = 0;
  private reconnectTimer: number | undefined;
  private ticker: number | undefined;
  private ended = false;
  private everOnline = false;

  private constructor(
    private session: LiveSessionRecord,
    phase: LivePhase,
  ) {
    this.recorderDone = phase !== 'recording';
    this.snap = {
      phase,
      connection: 'connecting',
      seconds: session.seconds,
      unsent: 0,
      finals: [],
      interim: '',
      liveTextUnavailable: false,
      recordingId: session.recordingId,
      jobId: null,
      error: null,
      fileName: session.fileName,
    };
    window.addEventListener('online', this.onOnline);
    window.addEventListener('offline', this.onOffline);
    this.ticker = window.setInterval(() => this.tick(), 1000);
  }

  /** Starts recording from a microphone stream the student allowed (FR-20); the permission was confirmed (FR-21). */
  static async start(input: { workspaceId: string; fileName: string; stream: MediaStream; mime: string }): Promise<LiveController> {
    const session: LiveSessionRecord = {
      localId: crypto.randomUUID(),
      workspaceId: input.workspaceId,
      recordingId: null,
      mime: input.mime,
      fileName: input.fileName,
      startedAt: Date.now(),
      stopped: false,
      seconds: 0,
    };
    await liveStore.putSession(session);
    const c = new LiveController(session, 'recording');
    c.record(input.stream);
    c.connect();
    return c;
  }

  /** Uploads and saves a recording that was interrupted by a reload (NFR-26). */
  static async resume(session: LiveSessionRecord): Promise<LiveController> {
    if (!session.stopped) await liveStore.putSession({ ...session, stopped: true });
    const c = new LiveController({ ...session, stopped: true }, 'saving');
    c.set({ unsent: await liveStore.count(session.localId) });
    c.connect();
    return c;
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = () => this.snap;

  private set(patch: Partial<LiveSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  private record(stream: MediaStream) {
    const rec = new MediaRecorder(stream, { mimeType: this.session.mime, audioBitsPerSecond: LIVE_BITS_PER_SECOND });
    this.recorder = rec;
    rec.ondataavailable = (e) => {
      if (!e.data.size) return;
      const seq = this.nextSeq++;
      // Saved on the device first (step 4), then sent (step 5).
      this.writes = this.writes
        .then(async () => {
          await liveStore.putChunk({ localId: this.session.localId, seq, data: e.data });
          this.set({ unsent: this.snap.unsent + 1 });
          void this.pump();
        })
        .catch(() => this.fail('storage'));
    };
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      void this.writes.then(async () => {
        this.recorderDone = true;
        await liveStore.putSession({ ...this.session, stopped: true, seconds: this.snap.seconds });
        void this.maybeFinish();
      });
    };
    // The microphone can be taken away (another app, iPhone in the background): keep what was recorded.
    stream.getAudioTracks().forEach((t) => (t.onended = () => this.stop()));
    rec.start(LIVE_TIMESLICE_MS);
  }

  /** Step 9: the student stops; what is left is uploaded, then saved (steps 10–11). */
  stop() {
    if (this.snap.phase !== 'recording') return;
    this.set({ phase: 'saving' });
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    else this.recorderDone = true;
    void this.maybeFinish();
  }

  /** Leaves without saving (only for a recording that cannot be saved). */
  async discard() {
    this.end();
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    await liveStore.removeSession(this.session.localId);
  }

  /** Stops the connection and timers; the device copy stays for a later resume. */
  dispose() {
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    this.end();
  }

  private end() {
    this.ended = true;
    window.clearInterval(this.ticker);
    window.clearTimeout(this.reconnectTimer);
    window.removeEventListener('online', this.onOnline);
    window.removeEventListener('offline', this.onOffline);
    const ws = this.ws;
    this.ws = null;
    this.ready = false;
    ws?.close();
  }

  private tick() {
    if (this.snap.phase === 'recording') this.set({ seconds: Math.floor((Date.now() - this.session.startedAt) / 1000) });
    // A connection that stopped answering is replaced (the browser may not notice a dropped network for minutes).
    const now = Date.now();
    const stale = [...this.sentAt.values()].some((t) => now - t > ACK_TIMEOUT_MS);
    const stuck = this.ws && !this.ready && now - this.openedAt > ACK_TIMEOUT_MS;
    if (this.ws && (stale || stuck)) this.drop();
  }

  private onOnline = () => {
    if (!this.ws) {
      window.clearTimeout(this.reconnectTimer);
      this.retry = 0;
      this.connect();
    }
  };
  private onOffline = () => this.drop();

  private drop() {
    const ws = this.ws;
    this.ws = null;
    this.ready = false;
    this.sentAt.clear();
    ws?.close();
    this.scheduleReconnect();
  }

  private scheduleReconnect() {
    if (this.ended) return;
    // Never connected yet: "connecting" for the first try only, then the student is told the audio waits on the device.
    this.set({ connection: this.everOnline || this.retry > 0 || navigator.onLine === false ? 'offline' : 'connecting' });
    window.clearTimeout(this.reconnectTimer);
    const delay = Math.min(1000 * 2 ** this.retry, MAX_BACKOFF_MS);
    this.retry += 1;
    this.reconnectTimer = window.setTimeout(() => this.connect(), delay);
  }

  private connect() {
    if (this.ended || this.ws) return;
    let ws: WebSocket;
    try {
      ws = new WebSocket(socketUrl());
    } catch {
      return this.scheduleReconnect();
    }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    this.openedAt = Date.now();
    this.ready = false;
    ws.onopen = async () => {
      const { data } = await supabase.auth.getSession();
      if (this.ws !== ws) return;
      // Step 2: the socket is authenticated by the first message, never by the URL.
      this.send(ws, {
        type: 'hello',
        token: data.session?.access_token ?? '',
        workspaceId: this.session.workspaceId,
        recordingId: this.session.recordingId,
        mime: this.session.mime,
        permissionConfirmed: true,
        fileName: this.session.fileName,
      });
    };
    ws.onmessage = (e) => {
      if (this.ws !== ws || typeof e.data !== 'string') return;
      void this.onMessage(JSON.parse(e.data) as LiveServerMessage);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.ready = false;
      this.sentAt.clear();
      this.scheduleReconnect();
    };
  }

  private send(ws: WebSocket, m: LiveClientMessage) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
  }

  private async onMessage(m: LiveServerMessage) {
    switch (m.type) {
      case 'ready':
        if (!this.session.recordingId) {
          this.session = { ...this.session, recordingId: m.recordingId };
          await liveStore.putSession(this.session);
        }
        this.ready = true;
        this.everOnline = true;
        this.retry = 0;
        this.stopSent = false; // a stop sent on a connection that dropped is sent again
        this.sentUpTo = -1; // everything still on the device is sent again; the server ignores what it already has
        this.set({ connection: 'online', recordingId: m.recordingId });
        void this.pump();
        return;
      case 'ack':
        // Step 8: confirmed, so the device copy is cleared.
        this.sentAt.delete(m.seq);
        await liveStore.removeChunk(this.session.localId, m.seq);
        this.set({ unsent: await liveStore.count(this.session.localId) });
        void this.maybeFinish();
        return;
      case 'text':
        if (m.final) this.set({ finals: [...this.snap.finals, { text: m.text, low: m.lowConfidence }].slice(-400), interim: '' });
        else this.set({ interim: m.text });
        return;
      case 'notice':
        this.set({ liveTextUnavailable: true });
        return;
      case 'saved':
        await liveStore.removeSession(this.session.localId);
        this.set({ phase: 'saved', jobId: m.jobId, recordingId: m.recordingId, unsent: 0 });
        this.end();
        return;
      case 'error':
        if (m.code === 'already_saved') {
          await liveStore.removeSession(this.session.localId);
          this.set({ phase: 'saved', unsent: 0 });
          return this.end();
        }
        if (m.code === 'empty') {
          await liveStore.removeSession(this.session.localId);
          this.set({ phase: 'empty', unsent: 0 });
          return this.end();
        }
        if (m.code === 'too_long') return this.stop();
        if (FINAL_ERRORS.includes(m.code)) return this.fail(m.code);
        // unauthorized (an expired token is refreshed on the next try) and internal: try again.
        return;
    }
  }

  private fail(code: LiveFailure) {
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    this.set({ phase: 'failed', error: code });
    this.end();
  }

  private async pump() {
    if (this.pumping || !this.ready) return;
    this.pumping = true;
    try {
      for (;;) {
        const ws = this.ws;
        if (!ws || !this.ready) return;
        const list = await liveStore.chunks(this.session.localId, this.sentUpTo + 1, 20);
        if (!list.length) break;
        for (const c of list) {
          if (this.ws !== ws || !this.ready) return;
          const body = new Uint8Array(await c.data.arrayBuffer());
          const frame = new Uint8Array(4 + body.length);
          new DataView(frame.buffer).setUint32(0, c.seq);
          frame.set(body, 4);
          ws.send(frame);
          this.sentAt.set(c.seq, Date.now());
          this.sentUpTo = c.seq;
        }
      }
    } finally {
      this.pumping = false;
    }
    void this.maybeFinish();
  }

  private async maybeFinish() {
    if (this.snap.phase !== 'saving' || !this.recorderDone || !this.ready || this.stopSent || !this.ws) return;
    if ((await liveStore.count(this.session.localId)) > 0) return;
    this.stopSent = true;
    this.send(this.ws, { type: 'stop' });
  }
}
