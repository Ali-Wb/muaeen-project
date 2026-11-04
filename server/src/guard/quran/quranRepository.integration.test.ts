import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, hasLocalTestDatabase, type TestDatabase } from '../../db/testDatabase';
import { importQuran } from './importQuran';
import { PgQuranRepository } from './quranRepository';
import { loadSourceVerses, VERSE_COUNT, type SourceVerse } from './tanzil';

/** NFR-9: verses returned from the database equal the verified source character for character. */
describe.skipIf(!hasLocalTestDatabase)('PgQuranRepository (local PostgreSQL)', () => {
  let db: TestDatabase;
  let pool: pg.Pool;
  let repo: PgQuranRepository;
  let source: SourceVerse[];

  beforeAll(async () => {
    db = await createTestDatabase('quran');
    source = loadSourceVerses();
    await importQuran(db.client, source);
    pool = new pg.Pool({ connectionString: db.url });
    repo = new PgQuranRepository(pool);
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
    await db?.drop();
  });

  it(`holds all ${VERSE_COUNT} verses`, async () => {
    const r = await db.client.query('select count(*)::int as n, count(distinct surah)::int as s from quran_verses');
    expect(r.rows[0]).toEqual({ n: VERSE_COUNT, s: 114 });
  });

  it('returns each verse of a 60+ verse sample exactly as in the source, diacritics included', async () => {
    // Every 100th verse plus the first and last verse of the Quran and of the longest surah.
    const picks = source.filter((v, i) => i % 100 === 0 || (v.surah === 2 && (v.ayah === 1 || v.ayah === 286)) || i === source.length - 1);
    expect(picks.length).toBeGreaterThanOrEqual(60);
    for (const v of picks) {
      const got = await repo.getVerse(v.surah, v.ayah);
      expect(got?.textUthmani, `${v.surah}:${v.ayah}`).toBe(v.text);
      expect([...got!.textUthmani].length).toBe([...v.text].length);
    }
  });

  it('every stored verse equals the source (whole table)', async () => {
    const r = await db.client.query<{ surah: number; ayah: number; text_uthmani: string }>(
      'select surah, ayah, text_uthmani from quran_verses order by surah, ayah',
    );
    const mismatches = r.rows.filter((row, i) => row.surah !== source[i]!.surah || row.ayah !== source[i]!.ayah || row.text_uthmani !== source[i]!.text);
    expect(mismatches).toEqual([]);
  });

  it('getRange returns consecutive verses in order; invalid references return nothing', async () => {
    const range = await repo.getRange(2, 1, 5);
    expect(range.map((v) => v.ayah)).toEqual([1, 2, 3, 4, 5]);
    expect(range.map((v) => v.textUthmani)).toEqual(source.filter((v) => v.surah === 2 && v.ayah <= 5).map((v) => v.text));
    expect(await repo.getVerse(115, 1)).toBeNull();
    expect(await repo.getVerse(1, 8)).toBeNull();
    expect(await repo.getRange(1, 5, 2)).toEqual([]);
  });

  it('findSimilar works from the stored normalised text', async () => {
    const v = source.find((x) => x.surah === 2 && x.ayah === 255)!;
    const stripped = v.text.replace(/[ؐ-ًؚ-ٰٟۖ-ۭـ]/g, '');
    const matches = await repo.findSimilar(`قال المؤلف: ${stripped} انتهى.`);
    expect(matches.map((m) => `${m.surah}:${m.ayah}`)).toEqual(['2:255']);
  });

  it('import is safe to run again', async () => {
    await expect(importQuran(db.client, source)).resolves.toBe(VERSE_COUNT);
  });
});
