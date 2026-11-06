import { normaliseArabic } from '../../src/guard/arabicNormalise';
import { QuranIndex, type QuranMatch } from '../../src/guard/quran/quranIndex';
import type { QuranRepository, QuranVerse } from '../../src/guard/quran/quranRepository';
import type { SourceVerse } from '../../src/guard/quran/tanzil';

/** The repository over the verified source file in memory (tests only; the app uses PgQuranRepository). */
export class MemoryQuranRepository implements QuranRepository {
  private readonly byKey = new Map<string, QuranVerse>();
  private readonly index: QuranIndex;

  constructor(verses: SourceVerse[]) {
    for (const v of verses) this.byKey.set(`${v.surah}:${v.ayah}`, { surah: v.surah, ayah: v.ayah, textUthmani: v.text });
    this.index = QuranIndex.build(verses.map((v) => ({ surah: v.surah, ayah: v.ayah, textNormalised: normaliseArabic(v.text) })));
  }

  async getVerse(surah: number, ayah: number): Promise<QuranVerse | null> {
    return this.byKey.get(`${surah}:${ayah}`) ?? null;
  }

  async getRange(surah: number, fromAyah: number, toAyah: number): Promise<QuranVerse[]> {
    const out: QuranVerse[] = [];
    for (let a = fromAyah; a <= toAyah; a++) {
      const v = this.byKey.get(`${surah}:${a}`);
      if (!v) return [];
      out.push(v);
    }
    return out;
  }

  async findSimilar(text: string): Promise<QuranMatch[]> {
    return this.index.findSimilar(text);
  }
}
