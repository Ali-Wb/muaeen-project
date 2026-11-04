import type { Client } from 'pg';
import { normaliseArabic } from '../arabicNormalise';
import type { SourceVerse } from './tanzil';

/**
 * Loads the verified verses into quran_verses in one transaction. text_uthmani
 * is written exactly as read from the source file; text_normalised is the
 * matching key (never displayed). Safe to run again: rows are replaced.
 */
export async function importQuran(client: Client, verses: SourceVerse[]): Promise<number> {
  await client.query('begin');
  try {
    await client.query(
      `insert into public.quran_verses (surah, ayah, text_uthmani, text_normalised)
       select * from unnest($1::smallint[], $2::smallint[], $3::text[], $4::text[])
       on conflict (surah, ayah) do update
         set text_uthmani = excluded.text_uthmani, text_normalised = excluded.text_normalised`,
      [verses.map((v) => v.surah), verses.map((v) => v.ayah), verses.map((v) => v.text), verses.map((v) => normaliseArabic(v.text))],
    );
    const { rows } = await client.query<{ n: number }>('select count(*)::int as n from public.quran_verses');
    if (rows[0]!.n !== verses.length) throw new Error(`quran_verses holds ${rows[0]!.n} rows, expected ${verses.length}`);
    await client.query('commit');
    return rows[0]!.n;
  } catch (err) {
    await client.query('rollback');
    throw err;
  }
}
