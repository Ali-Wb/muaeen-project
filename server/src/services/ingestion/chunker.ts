import type { Location, TextUnit } from './extractors';

/**
 * Splits extracted text into chunks for retrieval (FR-18). A chunk never
 * crosses a page or slide boundary, so every chunk keeps an exact location
 * (FR-14, FR-66 citations). Paragraph-located DOCX text is grouped into chunks
 * of consecutive paragraphs.
 *
 * Sizes (G19, DECISIONS.md D18): provisional until retrieval is tested on samples/.
 */
export const CHUNKING = { targetChars: 1200, overlapChars: 200, minChars: 40 } as const;

export interface Chunk {
  location: Location;
  content: string;
}

/** Cuts text into pieces of about targetChars at sentence or word boundaries, overlapping by overlapChars. */
export function splitText(text: string, target: number = CHUNKING.targetChars, overlap: number = CHUNKING.overlapChars): string[] {
  const clean = text.trim();
  if (clean.length <= target) return clean ? [clean] : [];
  const out: string[] = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(clean.length, start + target);
    if (end < clean.length) {
      // Prefer the last sentence end (. ؟ ! ؛ or a line break), then the last space, in the second half of the window.
      const window = clean.slice(start + Math.floor(target / 2), end);
      const sentence = Math.max(...['.', '؟', '?', '!', '؛', '\n'].map((c) => window.lastIndexOf(c)));
      const space = window.lastIndexOf(' ');
      const cut = sentence >= 0 ? sentence + 1 : space >= 0 ? space : -1;
      if (cut >= 0) end = start + Math.floor(target / 2) + cut;
    }
    out.push(clean.slice(start, end).trim());
    if (end >= clean.length) break;
    // Start the next piece `overlap` characters back, at a word boundary.
    let next = Math.max(end - overlap, start + 1);
    const space = clean.indexOf(' ', next);
    if (space > 0 && space < end) next = space + 1;
    start = next;
  }
  return out.filter((c) => c.length > 0);
}

export function chunkUnits(units: TextUnit[]): Chunk[] {
  const chunks: Chunk[] = [];
  // Group consecutive paragraph units into blocks of about targetChars; pages and slides stay separate.
  let group: { from: number; to: number; text: string } | null = null;
  const flush = () => {
    if (!group) return;
    for (const content of splitText(group.text)) {
      chunks.push({ location: { kind: 'paragraph', value: group.from, ...(group.to !== group.from ? { to: group.to } : {}) }, content });
    }
    group = null;
  };
  for (const unit of units) {
    if (unit.location.kind === 'paragraph') {
      const n = unit.location.value;
      if (group && group.text.length + unit.text.length + 1 <= CHUNKING.targetChars) {
        group.text += `\n${unit.text}`;
        group.to = n;
      } else {
        flush();
        group = { from: n, to: n, text: unit.text };
      }
      continue;
    }
    flush();
    // Pages and slides are split on their own; small neighbours on one page are merged below.
    for (const content of splitText(unit.text)) chunks.push({ location: unit.location, content });
  }
  flush();
  return mergeSameLocation(chunks).filter((c) => c.content.length >= CHUNKING.minChars || chunks.length === 1);
}

/** DOCX pages arrive as one unit per paragraph: join small neighbours on the same page before storing. */
function mergeSameLocation(chunks: Chunk[]): Chunk[] {
  const out: Chunk[] = [];
  for (const c of chunks) {
    const prev = out[out.length - 1];
    if (
      prev &&
      prev.location.kind === c.location.kind &&
      prev.location.kind !== 'paragraph' &&
      prev.location.value === c.location.value &&
      prev.content.length + c.content.length + 1 <= CHUNKING.targetChars
    ) {
      prev.content += `\n${c.content}`;
    } else out.push({ ...c, location: { ...c.location } });
  }
  return out;
}
