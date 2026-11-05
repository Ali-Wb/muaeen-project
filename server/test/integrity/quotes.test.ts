import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RichBlock } from '@muaeen/shared';
import { agentRichText } from '../../src/agents/schemas';
import { ContentIntegrityGuard, type SourceChunk } from '../../src/guard/contentIntegrityGuard';
import { MemoryQuranRepository } from '../../src/guard/quran/memoryQuranRepository';
import { loadSourceVerses } from '../../src/guard/quran/tanzil';
import { REMOVED_QUOTE_NOTE } from '../../src/guard/rulings';
import { FIXTURE_LINES } from '../fixtures/expected';

/** FR-47, NFR-10, G17: quotations shown to a student come from their material, character for character. */
const guard = new ContentIntegrityGuard(new MemoryQuranRepository(loadSourceVerses()));
const schema = z.object({ body: agentRichText });
const chunk: SourceChunk = { id: 'chunk-1', content: FIXTURE_LINES.join('\n'), documentId: 'doc-1', recordingId: null, location: { kind: 'page', value: 3 } };
const other: SourceChunk = { ...chunk, id: 'chunk-other', content: 'نص آخر لا علاقة له' };

async function body(blocks: unknown[], chunks = [chunk]): Promise<RichBlock[]> {
  const r = await guard.check({ body: blocks }, schema, { chunks });
  if (r.status !== 'ok') throw new Error(r.status);
  return r.output.body as unknown as RichBlock[];
}

describe('source quotes (FR-47)', () => {
  it('copies the exact characters of the chunk, with its location', async () => {
    const start = chunk.content.indexOf('العِلْمُ');
    const end = chunk.content.indexOf('،', start) > 0 ? chunk.content.indexOf('.', start) : start + 20;
    const [q] = await body([{ type: 'source_quote', chunkId: 'chunk-1', start, end }]);
    expect(q).toEqual({ type: 'quote', chunkId: 'chunk-1', text: chunk.content.slice(start, end), location: { documentId: 'doc-1', recordingId: null, kind: 'page', value: 3 } });
  });

  it('removes a quote that points outside the chunk, or at a chunk the agent was not given', async () => {
    expect(await body([{ type: 'source_quote', chunkId: 'chunk-1', start: 5, end: 99999 }])).toEqual([]);
    expect(await body([{ type: 'source_quote', chunkId: 'chunk-of-another-student', start: 0, end: 10 }])).toEqual([]);
  });
});

describe('quotations written inside text (G17)', () => {
  it('removes an invented quotation after a narration formula and says so', async () => {
    const out = await body([{ type: 'text', lang: 'ar', text: 'قال رسول الله ﷺ: كلامٌ مخترعٌ للاختبار لا أصل له في المادة. وهذا يدل على أهمية الطهارة.' }]);
    const text = out.map((b) => (b.type === 'text' ? b.text : '')).join('');
    expect(text).not.toContain('مخترع');
    expect(text).toContain(REMOVED_QUOTE_NOTE.ar);
    expect(out.some((b) => b.type === 'quote')).toBe(false);
  });

  it('removes an invented quotation in quotation marks', async () => {
    const out = await body([{ type: 'text', lang: 'ar', text: 'ومن ذلك قولهم «كلامٌ مخترعٌ آخر للاختبار فقط» في هذا الباب.' }], [chunk, other]);
    expect(JSON.stringify(out)).not.toContain('مخترعٌ آخر');
  });

  it('keeps a real quotation from the material and shows the material’s own text (with its tashkeel)', async () => {
    const out = await body([{ type: 'text', lang: 'ar', text: 'وعرّفه المؤلف بأنه «العلم بالأحكام الشرعية العملية» كما في الدرس.' }]);
    const quote = out.find((b) => b.type === 'quote') as { text: string } | undefined;
    expect(quote?.text).toBe('العِلْمُ بِالأَحْكَامِ الشَّرْعِيَّةِ العَمَلِيَّةِ');
    expect(chunk.content).toContain(quote!.text);
  });

  it('leaves short quoted terms alone', async () => {
    const out = await body([{ type: 'text', lang: 'ar', text: 'مصطلح «الواجب» مهم.' }]);
    expect(out).toEqual([{ type: 'text', lang: 'ar', text: 'مصطلح «الواجب» مهم.' }]);
  });
});
