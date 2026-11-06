import { describe, expect, it } from 'vitest';
import { EXPORT_TEXT } from '../src/services/export/exportText';
import { firstStrong, planIcs, planPdf, segments, type ExportPlanData } from '../src/services/export/planExport';

const data: ExportPlanData = {
  courseTitle: 'التفسير التحليلي (Tafsir 101)',
  faculty: null,
  courseCode: 'QUR-101',
  examDate: '2026-12-20',
  generatedAt: '2026-11-06T10:00:00Z',
  sessions: [{ id: 's1', date: '2026-11-07', minutes: 75, activities: { reading: 45, video: 15, practice: 15 }, completed: false, topics: ['سورة الفاتحة; معانيها, وأحكامها'] }],
};

describe('plan export (FR-78)', () => {
  it('counts sessions in Arabic with the right forms, including none (audit B-8)', () => {
    const ar = EXPORT_TEXT.ar.sessions;
    expect([0, 1, 2, 3, 11].map(ar)).toEqual(['لا جلسات', 'جلسة واحدة', 'جلستان', '3 جلسات', '11 جلسة']);
  });

  it('splits mixed Arabic and Latin text into direction runs', () => {
    expect(firstStrong('(Tafsir) التفسير')).toBe('L');
    expect(segments('التفسير Tafsir', 'R').map((s) => s.arabicFont)).toContain(true);
  });

  it('renders a PDF with mixed scripts in both languages', async () => {
    for (const lang of ['ar', 'en'] as const) {
      const pdf = await planPdf(data, lang);
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(pdf.length).toBeGreaterThan(5000);
    }
  });

  it('escapes calendar text', () => {
    const ics = planIcs(data, 'ar', new Date('2026-11-06T10:00:00Z')).replace(/\r\n /g, '');
    expect(ics).toContain('سورة الفاتحة\\; معانيها\\, وأحكامها');
  });
});
