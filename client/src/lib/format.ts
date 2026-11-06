import i18n from '../i18n';

/** Locale for numbers and dates: Arabic interface keeps Western digits, as course material and the API do. */
const locale = () => (i18n.resolvedLanguage === 'ar' ? 'ar-u-nu-latn' : 'en-GB');

/** "2026-12-20" → "20 Dec 2026" / "٢٠ ديسمبر ٢٠٢٦"-style, without a time-zone shift. */
export function formatDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(y!, m! - 1, d!));
}

/** "4.2 MB" / "380 KB", in the interface language. */
export function formatSize(bytes: number | null): string {
  if (bytes === null) return '—';
  const mb = bytes / (1024 * 1024);
  const fmt = new Intl.NumberFormat(locale(), { maximumFractionDigits: mb < 10 ? 1 : 0 });
  return mb >= 1 ? i18n.t('units.mb', { n: fmt.format(mb) }) : i18n.t('units.kb', { n: fmt.format(Math.max(1, Math.round(bytes / 1024))) });
}

/** Seconds as a clock: 75 → "1:15", 4500 → "1:15:00" (shown left to right). */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Minutes as hours and minutes ("3 h 20 min"), in the interface language. */
export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h && m ? i18n.t('plan.hours', { h, m }) : h ? i18n.t('plan.hoursOnly', { h }) : i18n.t('plan.minutesOnly', { m });
}

/** Days from the student's today to an ISO date (negative when past). */
export function daysUntil(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  const now = new Date();
  return Math.round((Date.UTC(y!, m! - 1, d!) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000);
}

/** Today in the student's time zone as YYYY-MM-DD. */
export function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; // taste-skill-ignore: an ISO date, not a label
}

/** Localised weekday name for the API's keys (sat..fri). */
export function weekdayName(key: string): string {
  // 2026-11-07 is a Saturday.
  const offset = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'].indexOf(key);
  return new Intl.DateTimeFormat(locale(), { weekday: 'long', timeZone: 'UTC' }).format(Date.UTC(2026, 10, 7 + offset));
}

/** "5 Nov, 14:05" in the student's time zone. */
export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

/** "Tue 10 Mar" for a session date (YYYY-MM-DD), without a time-zone shift. */
export function formatDay(iso: string): { weekday: string; day: string; month: string } {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const at = Date.UTC(y!, m! - 1, d!);
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale(), { ...o, timeZone: 'UTC' }).format(at);
  return { weekday: f({ weekday: 'short' }), day: f({ day: 'numeric' }), month: f({ month: 'short' }) };
}
