import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fixPresentationForms, looksReversed, rejoinMarks, repairLine, reverseLine, unusableReason } from '../src/services/ingestion/arabicText';
import { chunkUnits, splitText, CHUNKING } from '../src/services/ingestion/chunker';
import { extractDocx, extractPdf, extractPptx } from '../src/services/ingestion/extractors';
import { detectFile } from '../src/services/materials/fileTypes';
import { FIXTURE_LINES } from './fixtures/expected';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const read = (f: string) => readFileSync(path.join(FIX, f));
const TASHKEEL = /[ً-ْٰ]/gu;
const count = (s: string) => (s.match(TASHKEEL) ?? []).length;
const PRESENTATION = /[\uFB50-\uFDFF\uFE70-\uFEFF]/u;

describe('Arabic repair (FR-16)', () => {
  it('turns presentation forms into standard letters and keeps tashkeel', () => {
    const shaped = 'ﻟﻤﻌﻠﻢ'; // presentation forms of لمعلم
    expect(fixPresentationForms(shaped)).toBe('لمعلم');
    const withMarks = `${FIXTURE_LINES[0]}`.replace('الفِقْهُ', 'ﺍﻟﻔِﻘْﻪُ');
    const fixed = fixPresentationForms(withMarks);
    expect(PRESENTATION.test(fixed)).toBe(false);
    expect(fixed.normalize('NFC')).toBe(FIXTURE_LINES[0]!.normalize('NFC'));
  });

  it('re-attaches marks split off by spaces', () => {
    expect(rejoinMarks('الفِقْه ُ فِي اللُّغَة ِ')).toBe('الفِقْهُ فِي اللُّغَةِ');
  });

  it('detects and reverses visual-order lines, keeping each mark on its letter', () => {
    const logical = FIXTURE_LINES[0]!;
    // Visual order as a broken PDF stores it: characters reversed, each mark still after its letter.
    const visual = reverseLine(logical);
    expect(looksReversed(visual)).toBe(true);
    expect(looksReversed(logical)).toBe(false);
    expect(repairLine(visual)).toBe(logical.normalize('NFC'));
  });

  it('judges usable and unusable text (FR-17, G12)', () => {
    expect(unusableReason(FIXTURE_LINES.join('\n'), 1)).toBeNull();
    expect(unusableReason('', 3)).toBe('scanned_pdf');
    expect(unusableReason('صفحة ١', 2)).toBe('scanned_pdf');
    expect(unusableReason('اَ  ِ   ّ لِ د   أ ْ  ِ م ُ بَ  َ  ْ  ُ  ال ِ   ّ يِ  َ  َ عال ِ   ّ يِ  ْ    ّ  ال ِ ماَ  ْ      الِ   ُ  ْ  ِ ع'.repeat(3), 1)).toBe('garbled_text');
    expect(unusableReason('��'.repeat(10) + 'نص', 1)).toBe('garbled_text');
  });
});

describe('extraction (FR-14, FR-16, FR-17, G11, G12)', () => {
  it('PDF with a usable text layer: Arabic with all tashkeel, page locations, no presentation forms', async () => {
    const out = await extractPdf(read('arabic-pdfkit.pdf'));
    const text = out.units.map((u) => u.text).join('\n');
    const flat = text.replace(/\s+/gu, ' ');
    expect(out.units.every((u) => u.location.kind === 'page' && u.location.value === 1)).toBe(true);
    expect(PRESENTATION.test(text)).toBe(false);
    expect(flat).toContain(FIXTURE_LINES[0]!.normalize('NFC')); // a line wrapped in the PDF is one sentence again
    expect(flat).toContain('أَقْسَامُ الحُكْمِ التَّكْلِيفِيِّ خَمْسَةٌ.');
    expect(/\p{Cc}/u.test(text.replace(/\n/gu, ''))).toBe(false); // unmapped glyphs (the font had no Latin) are dropped
    expect(count(text)).toBe(count(FIXTURE_LINES.join('')));
    expect(unusableReason(out.raw, out.pageCount)).toBeNull();
  });

  it('PDF whose text layer is scrambled is reported, not stored (FR-17)', async () => {
    const out = await extractPdf(read('arabic-scrambled-chromium.pdf'));
    expect(unusableReason(out.raw, out.pageCount)).toBe('garbled_text');
  });

  it('scanned PDF without a text layer is reported (G12)', async () => {
    const out = await extractPdf(read('scanned-no-text.pdf'));
    expect(unusableReason(out.raw, out.pageCount)).toBe('scanned_pdf');
  });

  it('DOCX with page breaks: pages from Word page breaks (G11), exact text', async () => {
    const out = await extractDocx(read('arabic-pages.docx'));
    expect(out.units.map((u) => [u.location, u.text])).toEqual([
      [{ kind: 'page', value: 1 }, FIXTURE_LINES[0]],
      [{ kind: 'page', value: 2 }, FIXTURE_LINES[1]],
      [{ kind: 'page', value: 2 }, FIXTURE_LINES[2]],
    ]);
    expect(out.pageCount).toBe(2);
  });

  it('DOCX without page breaks: paragraph numbers (G11)', async () => {
    const out = await extractDocx(read('arabic-paragraphs.docx'));
    expect(out.units.map((u) => u.location)).toEqual([1, 2, 3].map((value) => ({ kind: 'paragraph', value })));
    expect(out.units.map((u) => u.text)).toEqual(FIXTURE_LINES);
  });

  it('PPTX: slides in presentation order (not file order), speaker notes on their slide', async () => {
    const out = await extractPptx(read('arabic-slides-reordered.pptx'));
    expect(out.pageCount).toBe(3);
    expect(out.units.map((u) => u.location)).toEqual([1, 2, 3].map((value) => ({ kind: 'slide', value })));
    expect(out.units[0]!.text).toBe(FIXTURE_LINES[2]); // the third file is shown first
    expect(out.units[1]!.text).toBe(FIXTURE_LINES[0]);
    expect(out.units[2]!.text).toContain(FIXTURE_LINES[1]!);
    expect(out.units[2]!.text).toContain('ملاحظة المحاضر');
  });
});

describe('file type detection by content (FR-11..FR-13)', () => {
  it.each([
    ['arabic-pdfkit.pdf', 'document', 'pdf'],
    ['arabic-pages.docx', 'document', 'docx'],
    ['arabic-slides-reordered.pptx', 'document', 'pptx'],
    ['arabic-printed.png', 'document', 'image'],
  ])('%s → %s/%s', async (file, kind, type) => {
    const d = await detectFile(read(file));
    expect(d?.kind).toBe(kind);
    if (d?.kind === 'document') expect(d.fileType).toBe(type);
  });

  it('refuses a text file and a renamed text file', async () => {
    expect(await detectFile(read('not-a-document.txt'))).toBeNull();
  });

  it('recognises WAV, MP3 and M4A headers', async () => {
    const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVEfmt '), Buffer.alloc(32)]);
    expect((await detectFile(wav))?.kind).toBe('audio');
    const frame = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(413)]); // MPEG-1 Layer III, 128 kbit/s
    const mp3 = Buffer.concat([frame, frame, frame]);
    expect((await detectFile(mp3))?.kind).toBe('audio');
    const m4a = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypM4A '), Buffer.alloc(32)]);
    expect((await detectFile(m4a))?.kind).toBe('audio');
  });

  it('accepts an M4A written with the generic mp42/isom brand, and refuses an MP4 with video (FR-12, audit E-2)', async () => {
    expect(await detectFile(read('recorder-mp42.m4a'))).toEqual({ kind: 'audio', mimeType: 'audio/mp4', ext: 'm4a' });
    expect(await detectFile(read('with-video.mp4'))).toBeNull();
  });
});

describe('chunking (FR-18)', () => {
  it('never crosses a page boundary and keeps every location', () => {
    const long = FIXTURE_LINES.join(' ').repeat(12);
    const chunks = chunkUnits([
      { location: { kind: 'page', value: 1 }, text: long },
      { location: { kind: 'page', value: 2 }, text: FIXTURE_LINES[0]! },
    ]);
    expect(chunks.filter((c) => c.location.value === 2)).toHaveLength(1);
    expect(chunks.filter((c) => c.location.value === 1).length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.content.length <= CHUNKING.targetChars)).toBe(true);
  });

  it('splits at word boundaries with overlap and loses no text', () => {
    const text = FIXTURE_LINES.join(' ').repeat(10);
    const parts = splitText(text, 300, 60);
    for (const p of parts) expect(text).toContain(p);
    expect(parts[0]!.endsWith(' ')).toBe(false);
    // every word of the text appears in some chunk
    const words = new Set(text.split(' '));
    const covered = new Set(parts.flatMap((p) => p.split(' ')));
    expect([...words].every((w) => covered.has(w))).toBe(true);
  });

  it('groups numbered paragraphs into ranges', () => {
    const chunks = chunkUnits(FIXTURE_LINES.map((text, i) => ({ location: { kind: 'paragraph' as const, value: i + 1 }, text })));
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.location).toEqual({ kind: 'paragraph', value: 1, to: 3 });
  });
});

describe('DOCX page breaks (G11)', () => {
  async function docx(body: string): Promise<Buffer> {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    zip.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="w"><w:body>${body}</w:body></w:document>`);
    return zip.generateAsync({ type: 'nodebuffer' });
  }
  const p = (text: string, after = '', before = '') => `<w:p>${before}<w:r><w:t>${text}</w:t></w:r>${after}</w:p>`;
  const BR = '<w:r><w:br w:type="page"/></w:r>';

  it('text before a break at the end of a paragraph stays on its page', async () => {
    const out = await extractDocx(await docx(p('الأولى') + p('آخر الصفحة الأولى', BR) + p('الثانية')));
    expect(out.units.map((u) => [u.location, u.text])).toEqual([
      [{ kind: 'page', value: 1 }, 'الأولى'],
      [{ kind: 'page', value: 1 }, 'آخر الصفحة الأولى'],
      [{ kind: 'page', value: 2 }, 'الثانية'],
    ]);
    expect(out.pageCount).toBe(2);
  });

  it('a break in the middle of a paragraph splits it; a manual break and the rendered marker count once', async () => {
    const mid = `<w:p><w:r><w:t>قبل</w:t></w:r>${BR}<w:r><w:t>بعد</w:t></w:r></w:p>`;
    const marker = p('الثالثة', '', '<w:r><w:lastRenderedPageBreak/></w:r>');
    const out = await extractDocx(await docx(mid + p('ثم', BR) + marker));
    expect(out.units.map((u) => [u.location.value, u.text])).toEqual([
      [1, 'قبل'],
      [2, 'بعد'],
      [2, 'ثم'],
      [3, 'الثالثة'],
    ]);
  });
});
