/**
 * The words of the exported plan (FR-78), in the student's interface language
 * (FR-7). The server's own small localisation file: the client's files are
 * not available to the server.
 */
export type ExportLang = 'ar' | 'en';

export const EXPORT_TEXT = {
  en: {
    title: 'Study plan',
    exam: 'Exam',
    noExam: 'No exam date',
    made: 'Plan made',
    sessions: (n: number) => `${n} ${n === 1 ? 'session' : 'sessions'}`,
    total: 'In total',
    reading: 'Reading',
    video: 'Video',
    practice: 'Practice',
    done: 'Done',
    topics: 'Topics',
    footer: "Mu'een — a study aid, not a religious authority",
    page: (n: number, of: number) => `Page ${n} of ${of}`,
    eventSummary: (duration: string, course: string) => `Study ${duration} — ${course}`,
    calendarName: (course: string) => `${course} — study plan`,
    hours: (h: number, m: number) => (h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`),
    fileName: 'study-plan',
  },
  ar: {
    title: 'الخطة الدراسية',
    exam: 'الاختبار',
    noExam: 'لا يوجد موعد اختبار',
    made: 'أُعِدّت الخطة',
    sessions: (n: number) => (n === 0 ? 'لا جلسات' : n === 1 ? 'جلسة واحدة' : n === 2 ? 'جلستان' : n <= 10 ? `${n} جلسات` : `${n} جلسة`),
    total: 'المجموع',
    reading: 'قراءة',
    video: 'فيديو',
    practice: 'تدريب',
    done: 'أُنجِزت',
    topics: 'الموضوعات',
    footer: 'مُعين — أداة مساعدة على الدراسة، وليس مرجعًا شرعيًا',
    page: (n: number, of: number) => `صفحة ${n} من ${of}`,
    eventSummary: (duration: string, course: string) => `دراسة ${duration} — ${course}`,
    calendarName: (course: string) => `${course} — الخطة الدراسية`,
    hours: (h: number, m: number) => (h && m ? `${h} س ${m} د` : h ? `${h} س` : `${m} د`),
    fileName: 'الخطة-الدراسية',
  },
} as const;
