import pg from 'pg';
import { loadEnvFile } from '../config';
import { importQuran } from '../guard/quran/importQuran';
import { loadSourceVerses, TANZIL_FILE } from '../guard/quran/tanzil';

/**
 * npm run db:import-quran — loads the verified Tanzil text (server/data/quran-uthmani.txt,
 * checked against its SHA-256) into quran_verses. Run once after db:migrate.
 */
loadEnvFile();
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('[db:import-quran] DATABASE_URL is missing. Set it in .env (SETUP.md §1.3).');
  process.exit(1);
}

const client = new pg.Client({ connectionString });
try {
  const verses = loadSourceVerses();
  console.log(`[db:import-quran] read ${verses.length} verses from ${TANZIL_FILE}`);
  await client.connect();
  const n = await importQuran(client, verses);
  console.log(`[db:import-quran] quran_verses now holds ${n} verses`);
} catch (err) {
  console.error(`[db:import-quran] ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
