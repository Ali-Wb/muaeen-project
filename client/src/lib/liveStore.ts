/**
 * Live lecture audio held on the device (Arch §9.2, Figure 6; NFR-26). Each
 * ~1-second chunk is written here before it is sent and removed only when the
 * server confirms it, so a dropped connection or a reloaded page loses nothing.
 */
export interface LiveSessionRecord {
  /** Local id: the server's recording id is known only after the first connection. */
  localId: string;
  workspaceId: string;
  recordingId: string | null;
  mime: string;
  fileName: string;
  startedAt: number;
  /** The student pressed stop (or the page was reloaded): only uploading and saving are left. */
  stopped: boolean;
  /** Seconds recorded, for display. */
  seconds: number;
}

export interface LiveChunkRecord {
  localId: string;
  seq: number;
  data: Blob;
}

const DB = 'muaeen-live';
let opening: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('sessions', { keyPath: 'localId' });
      d.createObjectStore('chunks', { keyPath: ['localId', 'seq'] });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      opening = null;
      reject(req.error ?? new Error('IndexedDB unavailable'));
    };
  });
  return opening;
}

function done<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

async function store(name: 'sessions' | 'chunks', mode: IDBTransactionMode) {
  return (await db()).transaction(name, mode).objectStore(name);
}

/** All chunks of one session: keys [localId, seq] sort by seq within a session. */
const range = (localId: string, from = 0) => IDBKeyRange.bound([localId, from], [localId, Number.MAX_SAFE_INTEGER]);

export const liveStore = {
  async putSession(s: LiveSessionRecord): Promise<void> {
    await done((await store('sessions', 'readwrite')).put(s));
  },
  async sessions(workspaceId: string): Promise<LiveSessionRecord[]> {
    const all = (await done((await store('sessions', 'readonly')).getAll())) as LiveSessionRecord[];
    return all.filter((s) => s.workspaceId === workspaceId).sort((a, b) => a.startedAt - b.startedAt);
  },
  async removeSession(localId: string): Promise<void> {
    await done((await store('chunks', 'readwrite')).delete(range(localId)));
    await done((await store('sessions', 'readwrite')).delete(localId));
  },
  async putChunk(c: LiveChunkRecord): Promise<void> {
    await done((await store('chunks', 'readwrite')).put(c));
  },
  async removeChunk(localId: string, seq: number): Promise<void> {
    await done((await store('chunks', 'readwrite')).delete([localId, seq]));
  },
  /** Chunks still waiting for the server's confirmation, from `from` on, in order. */
  async chunks(localId: string, from = 0, limit = 50): Promise<LiveChunkRecord[]> {
    return (await done((await store('chunks', 'readonly')).getAll(range(localId, from), limit))) as LiveChunkRecord[];
  },
  async count(localId: string): Promise<number> {
    return done((await store('chunks', 'readonly')).count(range(localId)));
  },
  async lastSeq(localId: string): Promise<number> {
    const cursor = await done((await store('chunks', 'readonly')).openCursor(range(localId), 'prev'));
    return cursor ? (cursor.value as LiveChunkRecord).seq : -1;
  },
};
