import pg from 'pg';

/** One connection pool per process. Holds connections only, never per-student state (NFR-34). */
export function createPool(connectionString: string): pg.Pool {
  const pool = new pg.Pool({ connectionString, max: 10, idleTimeoutMillis: 30_000 });
  pool.on('error', (err) => console.error('[db] idle client error', err.message));
  return pool;
}
