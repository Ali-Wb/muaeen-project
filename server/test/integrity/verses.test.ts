import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RichBlock } from '@muaeen/shared';
import { agentRichText } from '../../src/agents/schemas';
import { ContentIntegrityGuard } from '../../src/guard/contentIntegrityGuard';
import { normaliseArabic } from '../../src/guard/arabicNormalise';
import { MemoryQuranRepository } from '../../src/guard/quran/memoryQuranRepository';
import { loadSourceVerses } from '../../src/guard/quran/tanzil';

/** NFR-9, NFR-10, FR-45, FR-46: verse text shown to a student is always the verified text. Inputs come from the file. */
const verses = loadSourceVerses();
const guard = new ContentIntegrityGuard(new MemoryQuranRepository(verses));
const schema = z.object({ body: agentRichText });
const source = (s: number, a: number) => verses.find((v) => v.surah === s && v.ayah === a)!.text;
const sample = verses.filter((v, i) => i % 89 === 0 && v.ayah > 1 && v.text.split(' ').length >= 6);
const strip = (t: string) => t.replace(/[ؐ-ًؚ-ٰٟۖ-ۭـ]/gu, '').replace(/\s+/gu, ' ').trim();

async function body(blocks: unknown[]): Promise<RichBlock[]> {
  const r = await guard.check({ body: blocks }, schema, { chunks: [] });
  if (r.status !== 'ok') throw new Error(r.status);
  return r.output.body as unknown as RichBlock[];
}

/** No Arabic text block may still contain the verse's words. */
function noVerseLeftInText(blocks: RichBlock[], s: number, a: number): boolean {
  const key = normaliseArabic(source(s, a));
  return blocks.filter((b) => b.type === 'text').every((b) => !normaliseArabic(b.text).includes(key.slice(0, Math.min(40, key.length))));
}

describe('verse references are resolved to the verified text (FR-45, FR-46, NFR-9)', () => {
  it(`resolves a sample of ${sample.length} verses character for character`, async () => {
    expect(sample.length).toBeGreaterThanOrEqual(50);
    for (const v of sample) {
      const [b] = await body([{ type: 'verse_ref', surah: v.surah, ayahFrom: v.ayah, ayahTo: v.ayah }]);
      expect(b).toEqual({ type: 'verse', surah: v.surah, ayahFrom: v.ayah, ayahTo: v.ayah, text: v.text });
    }
  });

  it('resolves a range of consecutive verses', async () => {
    const [b] = await body([{ type: 'verse_ref', surah: 2, ayahFrom: 1, ayahTo: 5 }]);
    expect(b).toMatchObject({ type: 'verse', text: [1, 2, 3, 4, 5].map((a) => source(2, a)).join(' ') });
  });

  it('removes a reference to a verse that does not exist', async () => {
    const out = await body([{ type: 'text', lang: 'en', text: 'See ' }, { type: 'verse_ref', surah: 1, ayahFrom: 9, ayahTo: 9 }]);
    expect(out).toEqual([{ type: 'text', lang: 'en', text: 'See ' }]);
  });
});

describe('verse text written by a model is replaced (NFR-10)', () => {
  const cases: Array<[string, (t: string) => string]> = [
    ['with full tashkeel', (t) => t],
    ['without tashkeel', strip],
    [
      'with one word changed',
      (t) => {
        const w = strip(t).split(' ');
        w[Math.floor(w.length / 2)] = 'كذلك';
        return w.join(' ');
      },
    ],
  ];
  for (const [label, transform] of cases) {
    it(`${label}: every sampled verse becomes the authentic verse block`, async () => {
      for (const v of sample) {
        const written = `قال الشارح: ${transform(v.text)} وهذا أصل في الباب.`;
        const out = await body([{ type: 'text', lang: 'ar', text: written }]);
        const verse = out.find((b) => b.type === 'verse');
        expect(verse, `${v.surah}:${v.ayah}`).toBeDefined();
        expect(normaliseArabic((verse as { text: string }).text)).toBe(normaliseArabic(source((verse as { surah: number }).surah, (verse as { ayahFrom: number }).ayahFrom)));
        expect(verses.some((x) => x.text === (verse as { text: string }).text)).toBe(true); // text is a verified verse, never the model's
        expect(noVerseLeftInText(out, v.surah, v.ayah)).toBe(true);
        expect(out[0]).toMatchObject({ type: 'text', text: expect.stringContaining('قال الشارح') });
      }
    });
  }
});
