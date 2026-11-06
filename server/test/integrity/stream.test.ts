import { describe, expect, it } from 'vitest';
import type { RichBlock } from '@muaeen/shared';
import { ContentIntegrityGuard } from '../../src/guard/contentIntegrityGuard';
import { GuardStream } from '../../src/guard/guardStream';
import { MemoryQuranRepository } from '../../src/guard/quran/memoryQuranRepository';
import { loadSourceVerses } from '../../src/guard/quran/tanzil';

/** Streaming mode (Arch §9.4): every segment is checked before it is released. */
const verses = loadSourceVerses();
const guard = new ContentIntegrityGuard(new MemoryQuranRepository(verses));
const chunks = [{ id: 'c1', content: 'الطهارة شرط لصحة الصلاة.', documentId: 'd', recordingId: null, location: { kind: 'page', value: 2 } }];

async function run(pieces: string[]) {
  const s = new GuardStream(guard, { chunks });
  const released: RichBlock[][] = [];
  for (const p of pieces) released.push(await s.push(p));
  const end = await s.end();
  released.push(end.blocks);
  return { released, all: released.flat(), result: end.result };
}

describe('GuardStream', () => {
  it('holds text until a sentence ends, resolves markers, collects citations', async () => {
    const { released, all, result } = await run(['[[covered:yes]]الطهارة ', 'شرط [[cite:c1]]', ' لصحة الصلاة. قال تعالى: [[verse:', '1:1]] وهذا مهم.']);
    expect(released[0]).toEqual([]);
    expect(released[1]).toEqual([]);
    expect(all.find((b) => b.type === 'verse')).toMatchObject({ text: verses[0]!.text });
    expect(result).toEqual({ covered: true, citations: ['c1'], ungrounded: false, formatBroken: false });
  });

  it('replaces a verse the model typed in a streamed sentence', async () => {
    const v = verses.find((x) => x.surah === 2 && x.ayah === 255)!;
    const stripped = v.text.replace(/[ؐ-ًؚ-ٰٟۖ-ۭـ]/gu, '');
    const half = Math.floor(stripped.length / 2);
    const { all } = await run(['[[covered:yes]] ومن ذلك: ', stripped.slice(0, half), stripped.slice(half), '. [[cite:c1]]']);
    expect(all.some((b) => b.type === 'verse' && b.text === v.text)).toBe(true);
    expect(all.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('')).not.toContain(stripped.slice(10, 40));
  });

  it('stops at [[covered:no]] and reports an ungrounded answer', async () => {
    const no = await run(['[[covered:no]] some text.']);
    expect(no.all).toEqual([]);
    expect(no.result.covered).toBe(false);
    const ungrounded = await run(['[[covered:yes]] An answer without any citation. [[cite:not-provided]]']);
    expect(ungrounded.result.ungrounded).toBe(true);
  });
});
