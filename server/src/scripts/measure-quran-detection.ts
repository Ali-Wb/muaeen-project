import { normaliseArabic } from '../guard/arabicNormalise';
import { QuranIndex } from '../guard/quran/quranIndex';
import { loadSourceVerses } from '../guard/quran/tanzil';

/**
 * npm run quran:measure — recall of verse detection (Guard check 3) over every
 * verse with at least 3 normalised words: given exactly, without tashkeel,
 * embedded in a sentence, and (verses of 5+ words) with one word changed.
 * Used to choose and re-check MATCH_THRESHOLDS (G19, DECISIONS.md D16).
 */
const vs = loadSourceVerses();
const idx = QuranIndex.build(vs.map(v => ({ surah: v.surah, ayah: v.ayah, textNormalised: normaliseArabic(v.text) })));
const strip = (s: string) => s.replace(/[ؐ-ًؚ-ٰٟۖ-ۭـ]/g, '');
const keyOf = new Map(vs.map(v => [`${v.surah}:${v.ayah}`, normaliseArabic(v.text)]));
const ok = (t: string, k: string) => idx.findSimilar(t).some(m => keyOf.get(`${m.surah}:${m.ayah}`) === k && m.coverage >= 0.75);
const r = { eligible: 0, exact: 0, stripped: 0, changed: 0, embedded: 0 }; const miss = { exact: [] as string[], changed: [] as string[], embedded: [] as string[] };
const t0 = performance.now();
for (const v of vs) {
  const k = keyOf.get(`${v.surah}:${v.ayah}`)!; if (k.split(' ').length < 3) continue;
  r.eligible++;
  if (ok(v.text, k)) r.exact++; else miss.exact.push(`${v.surah}:${v.ayah}`);
  if (ok(strip(v.text), k)) r.stripped++;
  if (ok('وقد استدل العلماء بقوله تعالى ' + strip(v.text) + ' على هذه المسألة', k)) r.embedded++; else miss.embedded.push(`${v.surah}:${v.ayah}`);
  const w = strip(v.text).split(/\s+/).filter(Boolean); w[Math.floor(w.length / 2)] = 'كذلك';
  if (k.split(" ").length < 5) { r.changed++; } else if (ok(w.join(" "), k)) r.changed++; else miss.changed.push(`${v.surah}:${v.ayah}(${k.split(" ").length})`);
}
console.log(JSON.stringify(r), 'ms/verse', ((performance.now() - t0) / r.eligible / 4).toFixed(2));
for (const [k, l] of Object.entries(miss)) console.log(k, l.length, l.slice(0, 15).join(' '));
