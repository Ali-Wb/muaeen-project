import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { EXPORT_TEXT, type ExportLang } from './exportText';

/**
 * Plan export (FR-78): a PDF in the student's interface language, with Arabic
 * shaped, right to left and with its tashkeel, and an iCalendar file with one
 * event per study session (RFC 5545).
 */
export interface ExportSession {
  id: string;
  date: string;
  minutes: number;
  activities: { reading: number; video: number; practice: number };
  completed: boolean;
  topics: string[];
}

export interface ExportPlanData {
  courseTitle: string;
  faculty: string | null;
  courseCode: string | null;
  examDate: string | null;
  generatedAt: string;
  sessions: ExportSession[];
}

// server/assets/fonts, from the source tree (src/services/export) or the bundled build (dist).
const FONT_DIR = [path.resolve(import.meta.dirname, '../../../assets/fonts'), path.resolve(import.meta.dirname, '../assets/fonts')].find((d) => existsSync(d)) ?? '';
const NASKH = readFileSync(path.join(FONT_DIR, 'NotoNaskhArabic-Regular.ttf'));
const NASKH_BOLD = readFileSync(path.join(FONT_DIR, 'NotoNaskhArabic-Bold.ttf'));

const dateFmt = (lang: ExportLang, iso: string, o: Intl.DateTimeFormatOptions) => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { ...o, timeZone: 'UTC' }).format(Date.UTC(y!, m! - 1, d!));
};
const duration = (lang: ExportLang, minutes: number) => EXPORT_TEXT[lang].hours(Math.floor(minutes / 60), minutes % 60);

// ---------------------------------------------------------------- right-to-left text in PDFKit

type Dir = 'R' | 'L';
interface Seg {
  text: string;
  dir: Dir;
  /** Arabic letters and Arabic punctuation use the Arabic font; Latin letters, digits and other marks the Latin one. */
  arabicFont: boolean;
}

const ARABIC = /[\p{Script_Extensions=Arabic}]/u;
const LATIN = /[\p{Script=Latin}0-9]/u;

/**
 * A small bidi pass for one paragraph: maximal runs of Arabic, of Latin
 * letters and digits, and of anything else; the neutral runs take the
 * direction around them, or the paragraph's. Enough for course titles, topic
 * titles, dates and durations (no nested embeddings).
 */
export function segments(text: string, para: Dir): Seg[] {
  const raw: Array<{ text: string; kind: 'R' | 'L' | 'N' }> = [];
  for (const ch of text) {
    // Digits, Western or Arabic-Indic, are numbers read left to right in either direction.
    const kind = /[0-9\u0660-\u0669\u06F0-\u06F9]/u.test(ch) ? 'L' : ARABIC.test(ch) ? (/[\p{L}\p{M}]/u.test(ch) ? 'R' : 'N') : LATIN.test(ch) ? 'L' : 'N';
    const last = raw.at(-1);
    if (last && last.kind === kind) last.text += ch;
    else raw.push({ text: ch, kind });
  }
  return raw.map((s, i): Seg => {
    const arabicFont = s.kind === 'R' || ARABIC.test(s.text);
    if (s.kind !== 'N') return { text: s.text, dir: s.kind as Dir, arabicFont };
    const before = raw.slice(0, i).reverse().find((x) => x.kind !== 'N')?.kind;
    const after = raw.slice(i + 1).find((x) => x.kind !== 'N')?.kind;
    const dir: Dir = before && before === after ? (before as Dir) : para;
    // A neutral run inside right-to-left text is drawn in visual order, with brackets mirrored.
    const text = dir === 'R' ? [...s.text].reverse().map((c) => MIRROR[c] ?? c).join('') : s.text;
    return { text, dir, arabicFont };
  });
}

const MIRROR: Record<string, string> = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '«': '»', '»': '«', '<': '>', '>': '<' };

/** The direction of a line's first strong character, like dir="auto" (a topic titled in English stays left to right). */
export function firstStrong(text: string): Dir | null {
  for (const ch of text) {
    if (ARABIC.test(ch) && /[\p{L}]/u.test(ch)) return 'R';
    if (/[\p{Script=Latin}]/u.test(ch)) return 'L';
  }
  return null;
}

class Writer {
  constructor(
    private doc: PDFKit.PDFDocument,
    readonly lang: ExportLang,
  ) {}
  get para(): Dir {
    return this.lang === 'ar' ? 'R' : 'L';
  }

  /** Draws a segment so that every font sits on the same baseline, `size` below the line's top. */
  private draw(seg: Seg, bold: boolean, size: number, x: number, y: number) {
    const doc = this.font(seg, bold, size);
    const ascent = ((doc as unknown as { _font: { ascender: number } })._font.ascender / 1000) * (seg.arabicFont ? size * 1.08 : size);
    doc.text(seg.text, x, y + size * 1.1 - ascent, { lineBreak: false });
  }

  private font(seg: Seg, bold: boolean, size: number) {
    if (seg.arabicFont) this.doc.font(bold ? 'naskh-bold' : 'naskh');
    else this.doc.font(bold ? 'Helvetica-Bold' : 'Helvetica');
    return this.doc.fontSize(seg.arabicFont ? size * 1.08 : size);
  }

  width(text: string, size: number, bold = false): number {
    return segments(text, firstStrong(text) ?? this.para).reduce((w, s) => w + this.font(s, bold, size).widthOfString(s.text), 0);
  }

  /** Splits a paragraph into lines that fit `max` points, at spaces. */
  wrap(text: string, size: number, max: number, bold = false): string[] {
    const words = text.split(/\s+/u).filter(Boolean);
    const lines: string[] = [];
    let cur = '';
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (cur && this.width(next, size, bold) > max) {
        lines.push(cur);
        cur = w;
      } else cur = next;
    }
    if (cur) lines.push(cur);
    return lines;
  }

  /**
   * Draws one line inside [x, x + w] at y, aligned to the paragraph's start
   * (right in Arabic) or `align: 'end'`. Runs are placed in visual order; each
   * Arabic run is shaped by fontkit, which also lays its glyphs right to left.
   */
  line(text: string, x: number, y: number, w: number, o: { size: number; bold?: boolean; color?: string; align?: 'start' | 'end' }) {
    const base = firstStrong(text) ?? this.para;
    const segs = segments(text, base);
    const total = segs.reduce((n, s) => n + this.font(s, !!o.bold, o.size).widthOfString(s.text), 0);
    const rtl = base === 'R';
    // Start-aligned text sits at the right edge in an Arabic document and at the left in English; 'end' is the other side.
    const alignRight = (this.para === 'R') !== (o.align === 'end');
    const cursor = alignRight ? x + w : x + total; // the right edge of what is drawn
    // Group consecutive segments of one direction, in logical order.
    const ordered: Seg[][] = [];
    for (const s of segs) {
      const last = ordered.at(-1);
      if (last && last[0]!.dir === s.dir) last.push(s);
      else ordered.push([s]);
    }
    let left = cursor - total;
    this.doc.fillColor(o.color ?? '#141414');
    if (rtl) {
      let right = cursor;
      for (const run of ordered) {
        const widths = run.map((s) => this.font(s, !!o.bold, o.size).widthOfString(s.text));
        const runWidth = widths.reduce((a, b) => a + b, 0);
        if (run[0]!.dir === 'R') {
          let r = right;
          run.forEach((s, i) => {
            r -= widths[i]!;
            this.draw(s, !!o.bold, o.size, r, y);
          });
        } else {
          let l = right - runWidth;
          run.forEach((s, i) => {
            this.draw(s, !!o.bold, o.size, l, y);
            l += widths[i]!;
          });
        }
        right -= runWidth;
      }
    } else {
      for (const run of ordered) {
        const widths = run.map((s) => this.font(s, !!o.bold, o.size).widthOfString(s.text));
        const runWidth = widths.reduce((a, b) => a + b, 0);
        if (run[0]!.dir === 'L') {
          let l = left;
          run.forEach((s, i) => {
            this.draw(s, !!o.bold, o.size, l, y);
            l += widths[i]!;
          });
        } else {
          let r = left + runWidth;
          run.forEach((s, i) => {
            r -= widths[i]!;
            this.draw(s, !!o.bold, o.size, r, y);
          });
        }
        left += runWidth;
      }
    }
  }
}

/** FR-78: the plan as a printable A4 PDF. */
export function planPdf(data: ExportPlanData, lang: ExportLang): Promise<Buffer> {
  const T = EXPORT_TEXT[lang];
  const doc = new PDFDocument({ size: 'A4', margin: 50, bufferPages: true, info: { Title: `${T.title} — ${data.courseTitle}`, Author: "Mu'een" }, lang });
  doc.registerFont('naskh', NASKH);
  doc.registerFont('naskh-bold', NASKH_BOLD);
  const out: Buffer[] = [];
  doc.on('data', (b: Buffer) => out.push(b));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(out))));

  const W = new Writer(doc, lang);
  const left = 50;
  const width = doc.page.width - 100;
  const bottom = doc.page.height - 70;
  let y = 50;
  const ensure = (h: number) => {
    if (y + h > bottom) {
      doc.addPage();
      y = 50;
    }
  };
  const rule = (color = '#e3e2df') => {
    doc.moveTo(left, y).lineTo(left + width, y).lineWidth(0.6).strokeColor(color).stroke();
  };

  W.line(T.title, left, y, width, { size: 11, color: '#595959' });
  y += 20;
  for (const l of W.wrap(data.courseTitle, 22, width, true)) {
    W.line(l, left, y, width, { size: 22, bold: true });
    y += 30;
  }
  const meta = [data.faculty, data.courseCode].filter(Boolean).join(' · ');
  if (meta) {
    W.line(meta, left, y, width, { size: 11, color: '#595959' });
    y += 18;
  }
  const total = data.sessions.reduce((n, s) => n + s.minutes, 0);
  const facts = [
    `${T.exam}: ${data.examDate ? dateFmt(lang, data.examDate, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : T.noExam}`,
    `${T.total}: ${T.sessions(data.sessions.length)} · ${duration(lang, total)}`,
    `${T.made}: ${dateFmt(lang, data.generatedAt, { day: 'numeric', month: 'long', year: 'numeric' })}`,
  ];
  y += 6;
  for (const f of facts) {
    W.line(f, left, y, width, { size: 11 });
    y += 17;
  }
  y += 10;
  rule('#141414');
  y += 14;

  const dateCol = 120;
  const body = width - dateCol - 16;
  const rtl = lang === 'ar';
  const dateX = rtl ? left + width - dateCol : left;
  const bodyX = rtl ? left : left + dateCol + 16;
  let month = '';
  for (const s of data.sessions) {
    const m = dateFmt(lang, s.date, { month: 'long', year: 'numeric' });
    const acts = (['reading', 'video', 'practice'] as const).filter((a) => s.activities[a] > 0).map((a) => `${T[a]} ${duration(lang, s.activities[a])}`).join(' · ');
    const topicLines = s.topics.flatMap((t) => W.wrap(t, 10.5, body - 14).map((text, i) => ({ text, first: i === 0 })));
    const h = 18 + 16 + topicLines.length * 18 + 14;
    ensure(h + (m !== month ? 28 : 0));
    if (m !== month) {
      month = m;
      W.line(m, left, y, width, { size: 13, bold: true });
      y += 24;
    }
    const top = y;
    W.line(dateFmt(lang, s.date, { weekday: 'short', day: 'numeric', month: 'short' }), dateX, y, dateCol, { size: 11, bold: true });
    W.line(`${duration(lang, s.minutes)}${s.completed ? ` · ${T.done}` : ''}`, bodyX, y, body, { size: 11, bold: true });
    y += 18;
    if (acts) {
      W.line(acts, bodyX, y, body, { size: 9.5, color: '#595959' });
      y += 17;
    }
    for (const l of topicLines) {
      // The bullet at the start side of the column, the topic beside it.
      if (l.first) W.line('•', bodyX, y, body, { size: 10.5, color: '#595959' });
      W.line(l.text, rtl ? bodyX : bodyX + 14, y, body - 14, { size: 10.5 });
      y += 18;
    }
    y = Math.max(y, top + 36) + 6;
    rule();
    y += 10;
  }

  // Footer on every page: the study-aid notice (NFR-36) and the page number.
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const fy = doc.page.height - 45;
    W.line(T.footer, left, fy, width, { size: 8.5, color: '#595959' });
    W.line(T.page(i + 1, range.count), left, fy, width, { size: 8.5, color: '#595959', align: 'end' });
  }
  doc.end();
  return done;
}

// ---------------------------------------------------------------- iCalendar (RFC 5545)

const escapeText = (s: string) => s.replace(/\\/gu, '\\\\').replace(/;/gu, '\\;').replace(/,/gu, '\\,').replace(/\r?\n/gu, '\\n');

/** Folds a content line at 75 octets without splitting a UTF-8 character (RFC 5545 §3.1). */
export function fold(line: string): string {
  const parts: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > (parts.length ? 74 : 75)) {
      parts.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += b;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}

const compactDate = (iso: string) => iso.slice(0, 10).replace(/-/gu, '');
const nextDay = (iso: string) => {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

/**
 * FR-78: one all-day event per session (the plan has dates and minutes, not
 * times of day), titled with its length; the description lists its topics and
 * the reading / video / practice minutes. Free time (TRANSP), so it does not
 * block the student's calendar.
 */
export function planIcs(data: ExportPlanData, lang: ExportLang, now = new Date()): string {
  const T = EXPORT_TEXT[lang];
  const stamp = now.toISOString().replace(/[-:]/gu, '').replace(/\.\d{3}/u, '');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    "PRODID:-//Mu'een//Study plan//EN",
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(T.calendarName(data.courseTitle))}`,
  ];
  for (const s of data.sessions) {
    const acts = (['reading', 'video', 'practice'] as const).filter((a) => s.activities[a] > 0).map((a) => `${T[a]} ${duration(lang, s.activities[a])}`).join(' · ');
    const description = [`${T.topics}:`, ...s.topics.map((t) => `- ${t}`), '', acts].join('\n');
    lines.push(
      'BEGIN:VEVENT',
      `UID:${s.id}@muaeen`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${compactDate(s.date)}`,
      `DTEND;VALUE=DATE:${compactDate(nextDay(s.date))}`,
      `SUMMARY:${escapeText(T.eventSummary(duration(lang, s.minutes), data.courseTitle))}`,
      `DESCRIPTION:${escapeText(description)}`,
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
