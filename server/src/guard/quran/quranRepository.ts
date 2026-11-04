import type { Pool } from 'pg';
import { QuranIndex, type QuranMatch } from './quranIndex';

/** A verse from the verified table (UML Figure 5: QuranVerse). */
export interface QuranVerse {
  surah: number;
  ayah: number;
  /** The verified text with full tashkeel, exactly as imported (FR-45, NFR-9). */
  textUthmani: string;
}

/**
 * Read-only access to the verified Quran text (UML Figure 6: QuranRepository;
 * FR-45, FR-46). The Integrity Guard uses getVerse/getRange to resolve verse
 * references and findSimilar to detect verse text written by an agent.
 */
export interface QuranRepository {
  getVerse(surah: number, ayah: number): Promise<QuranVerse | null>;
  getRange(surah: number, fromAyah: number, toAyah: number): Promise<QuranVerse[]>;
  findSimilar(text: string): Promise<QuranMatch[]>;
}

const isSurah = (n: number) => Number.isInteger(n) && n >= 1 && n <= 114;
const isAyah = (n: number) => Number.isInteger(n) && n >= 1 && n <= 286;

export class PgQuranRepository implements QuranRepository {
  private index: Promise<QuranIndex> | null = null;

  constructor(private readonly pool: Pool) {}

  async getVerse(surah: number, ayah: number): Promise<QuranVerse | null> {
    if (!isSurah(surah) || !isAyah(ayah)) return null;
    const r = await this.pool.query<QuranVerse>(
      'select surah, ayah, text_uthmani as "textUthmani" from public.quran_verses where surah = $1 and ayah = $2',
      [surah, ayah],
    );
    return r.rows[0] ?? null;
  }

  /** Verses fromAyah..toAyah of one surah, in order; empty when the range is invalid. */
  async getRange(surah: number, fromAyah: number, toAyah: number): Promise<QuranVerse[]> {
    if (!isSurah(surah) || !isAyah(fromAyah) || !isAyah(toAyah) || toAyah < fromAyah) return [];
    const r = await this.pool.query<QuranVerse>(
      `select surah, ayah, text_uthmani as "textUthmani" from public.quran_verses
       where surah = $1 and ayah between $2 and $3 order by ayah`,
      [surah, fromAyah, toAyah],
    );
    return r.rows;
  }

  async findSimilar(text: string): Promise<QuranMatch[]> {
    return (await this.getIndex()).findSimilar(text);
  }

  /** Built on first use from the table and kept for the life of the process (read-only data). */
  private getIndex(): Promise<QuranIndex> {
    this.index ??= this.pool
      .query<{ surah: number; ayah: number; textNormalised: string }>(
        'select surah, ayah, text_normalised as "textNormalised" from public.quran_verses order by surah, ayah',
      )
      .then((r) => {
        if (r.rows.length === 0) throw new Error('quran_verses is empty; run npm run db:import-quran');
        return QuranIndex.build(r.rows);
      })
      .catch((err) => {
        this.index = null; // retry on the next call
        throw err;
      });
    return this.index;
  }
}
