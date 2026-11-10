import pg from 'pg';

/**
 * Database connections each process may hold. Supabase's Session pooler allows
 * 15 clients per project in total (SETUP.md §1.3), shared by the API and the
 * worker: API 4 + 2 for its queue, worker 5 + 2 for its queue = 13, leaving 2
 * for migrations and the Supabase dashboard. A query beyond the limit waits for
 * a free connection; it does not fail.
 */
export const DB_CONNECTIONS = {
  api: { app: 4, queue: 2 },
  worker: { app: 5, queue: 2 },
  script: { app: 3, queue: 0 },
} as const;

/** One connection pool per process. Holds connections only, never per-student state (NFR-34). */
export function createPool(connectionString: string, role: keyof typeof DB_CONNECTIONS): pg.Pool {
  const pool = new pg.Pool({ connectionString, max: DB_CONNECTIONS[role].app, idleTimeoutMillis: 30_000 });
  pool.on('error', (err) => console.error('[db] idle client error', err.message));
  return pool;
}
