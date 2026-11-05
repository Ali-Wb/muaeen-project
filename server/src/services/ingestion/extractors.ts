import JSZip from 'jszip';
import { getDocumentProxy } from 'unpdf';
import { repairLine } from './arabicText';

/** Where a fragment of text came from (FR-14, G11): stored in chunks.location. */
export type Location =
  | { kind: 'page'; value: number }
  | { kind: 'slide'; value: number }
  | { kind: 'paragraph'; value: number; to?: number };

export interface TextUnit {
  location: Location;
  text: string;
}

export interface Extracted {
  units: TextUnit[];
  /** Pages (PDF, DOCX with page breaks), slides (PPTX) or 1 (image). */
  pageCount: number;
  /** The text as extracted, before repair: used to judge whether it is usable (FR-17). */
  raw: string;
}

// ---------------------------------------------------------------- PDF

/** PDF text per page with pdf.js (DECISIONS.md D6), repaired line by line. */
export async function extractPdf(data: Buffer): Promise<Extracted> {
  const pdf = await getDocumentProxy(new Uint8Array(data));
  const units: TextUnit[] = [];
  const rawPages: string[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();
    let line = '';
    const lines: string[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      line += item.str;
      if (item.hasEOL) {
        lines.push(line);
        line = '';
      }
    }
    if (line) lines.push(line);
    rawPages.push(lines.join('\n'));
    const text = lines.map(repairLine).filter(Boolean).join('\n');
    if (text) units.push({ location: { kind: 'page', value: n }, text });
  }
  return { units, pageCount: pdf.numPages, raw: rawPages.join('\n') };
}

// ---------------------------------------------------------------- Office XML

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/giu, (_, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e]!,
  );
}

/** The text of one DOCX paragraph or one PPTX text body, in document order. */
function runsText(xml: string, textTag: 'w:t' | 'a:t'): string {
  const pattern =
    textTag === 'w:t'
      ? /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br(?:\s[^>]*)?\/>/gu
      : /<a:t>([\s\S]*?)<\/a:t>|<a:br(?:\s[^>]*)?\/>/gu;
  let out = '';
  for (const m of xml.matchAll(pattern)) {
    if (m[1] !== undefined) out += decodeXml(m[1]);
    else out += m[0].includes('tab') ? '\t' : '\n';
  }
  return out;
}

/**
 * DOCX (DECISIONS.md D7, G11): text by paragraph; the location is the page
 * taken from Word's stored page breaks when the file has them, otherwise the
 * paragraph number.
 */
export async function extractDocx(data: Buffer): Promise<Extracted> {
  const zip = await JSZip.loadAsync(data);
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) throw new Error('word/document.xml missing');
  const body = xml.slice(xml.indexOf('<w:body'));
  const paragraphs = body.split(/<\/w:p>/u);
  const hasBreaks = /w:lastRenderedPageBreak|<w:br\s+w:type="page"|w:pageBreakBefore/u.test(body);

  let page = 1;
  let paragraphNo = 0;
  let seenText = false;
  // A page break takes effect at the next text, so text before a break inside a paragraph stays on its
  // page, and consecutive breaks with no text between them (Word writes a manual break and a
  // "last rendered" marker for the same change of page) count once.
  let pendingBreak = false;
  const units: TextUnit[] = [];
  const raw: string[] = [];
  for (const p of paragraphs) {
    if (!p.includes('<w:p')) continue;
    if (/w:pageBreakBefore(?!\s+w:val="(?:0|false)")/u.test(p) && seenText) pendingBreak = true;
    const parts = p.split(/<w:br\s+w:type="page"\s*\/>|<w:lastRenderedPageBreak\s*\/>/u);
    let counted = false;
    for (const [i, part] of parts.entries()) {
      if (i > 0 && seenText) pendingBreak = true;
      const text = runsText(part, 'w:t');
      if (!text.trim()) continue;
      if (pendingBreak) {
        page++;
        pendingBreak = false;
      }
      seenText = true;
      if (!counted) {
        paragraphNo++;
        counted = true;
      }
      raw.push(text);
      const repaired = text.split('\n').map(repairLine).filter(Boolean).join('\n');
      if (!repaired) continue;
      const location: Location = hasBreaks ? { kind: 'page', value: page } : { kind: 'paragraph', value: paragraphNo };
      units.push({ location, text: repaired });
    }
  }
  return { units, pageCount: hasBreaks ? page : 1, raw: raw.join('\n') };
}

/** PPTX: text per slide (and its speaker notes) in presentation order (DECISIONS.md D7). */
export async function extractPptx(data: Buffer): Promise<Extracted> {
  const zip = await JSZip.loadAsync(data);
  const presentation = await zip.file('ppt/presentation.xml')?.async('string');
  const rels = await zip.file('ppt/_rels/presentation.xml.rels')?.async('string');
  if (!presentation || !rels) throw new Error('presentation.xml missing');
  const targets = new Map([...rels.matchAll(/<Relationship\b[^>]*?Id="([^"]+)"[^>]*?Target="([^"]+)"/gu)].map((m) => [m[1]!, m[2]!]));
  const order = [...presentation.matchAll(/<p:sldId\b[^>]*?r:id="([^"]+)"/gu)].map((m) => targets.get(m[1]!)).filter(Boolean) as string[];

  const units: TextUnit[] = [];
  const raw: string[] = [];
  for (const [i, target] of order.entries()) {
    const slidePath = `ppt/${target.replace(/^\.?\/?/u, '').replace(/^\/ppt\//u, '')}`;
    const slide = await zip.file(slidePath)?.async('string');
    if (!slide) continue;
    const parts = slide.split(/<\/a:p>/u).map((p) => runsText(p, 'a:t'));
    // Speaker notes belong to the same slide.
    const slideRels = await zip.file(slidePath.replace(/slides\/(slide\d+\.xml)$/u, 'slides/_rels/$1.rels'))?.async('string');
    const notesTarget = slideRels?.match(/Target="\.\.\/notesSlides\/(notesSlide\d+\.xml)"/u)?.[1];
    if (notesTarget) {
      const notes = await zip.file(`ppt/notesSlides/${notesTarget}`)?.async('string');
      if (notes) parts.push(...notes.split(/<\/a:p>/u).map((p) => runsText(p, 'a:t')).filter((t) => !/^\d+$/u.test(t.trim())));
    }
    const text = parts.map((t) => t.split('\n').map(repairLine).filter(Boolean).join('\n')).filter(Boolean).join('\n');
    raw.push(parts.join('\n'));
    if (text) units.push({ location: { kind: 'slide', value: i + 1 }, text });
  }
  return { units, pageCount: order.length, raw: raw.join('\n') };
}
