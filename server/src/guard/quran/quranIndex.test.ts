import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { normaliseArabic } from '../arabicNormalise';
import { QuranIndex } from './quranIndex';
import { loadSourceVerses, type SourceVerse } from './tanzil';

/**
 * Detection of verse text (Guard check 3; NFR-9, NFR-10). Every Quranic input
 * below is derived from the verified file at run time; no verse is typed here.
 */
let verses: SourceVerse[];
let index: QuranIndex;

/** Removes tashkeel and Quranic marks only (independent of the normaliser under test). */
const stripMarks = (s: string) => s.replace(/[ؐ-ًؚ-ٰٟۖ-ۭـ]/g, '');

/** A spread sample: every 89th verse with at least 6 words that does not start with the basmala-prefixed first verse. */
function sample(): SourceVerse[] {
  return verses.filter((v, i) => i % 89 === 0 && v.ayah > 1 && v.text.split(' ').length >= 6);
}

/** True when a match covers the expected verse or a verse with identical normalised text (some verses repeat). */
function found(text: string, v: SourceVerse): boolean {
  const key = normaliseArabic(v.text);
  return index
    .findSimilar(text)
    .some((m) => normaliseArabic(verses.find((x) => x.surah === m.surah && x.ayah === m.ayah)!.text) === key && m.coverage >= 0.75);
}

beforeAll(() => {
  verses = loadSourceVerses();
  index = QuranIndex.build(verses.map((v) => ({ surah: v.surah, ayah: v.ayah, textNormalised: normaliseArabic(v.text) })));
});

describe('QuranIndex.findSimilar', () => {
  it('uses a sample of at least 50 verses across the Quran', () => {
    const s = sample();
    expect(s.length).toBeGreaterThanOrEqual(50);
    expect(new Set(s.map((v) => v.surah)).size).toBeGreaterThanOrEqual(25);
  });

  it('finds each verse given exactly as in the source', () => {
    for (const v of sample()) expect(found(v.text, v), `${v.surah}:${v.ayah}`).toBe(true);
  });

  it('finds each verse written without tashkeel', () => {
    for (const v of sample()) expect(found(stripMarks(v.text), v), `${v.surah}:${v.ayah}`).toBe(true);
  });

  it('finds each verse with one word changed', () => {
    for (const v of sample()) {
      const words = stripMarks(v.text).split(/\s+/).filter(Boolean);
      const middle = Math.floor(words.length / 2);
      words[middle] = 'كذلك';
      expect(found(words.join(' '), v), `${v.surah}:${v.ayah}`).toBe(true);
    }
  });

  it('finds each verse embedded in a longer Arabic sentence, at the right place', () => {
    const before = 'ومن الأدلة على هذه المسألة عند أهل العلم قوله تعالى: ';
    const after = ' وهذا يدل على أن الحكم ثابت في حق المكلفين.';
    for (const v of sample()) {
      const inner = stripMarks(v.text).trim();
      const text = before + inner + after;
      expect(found(text, v), `${v.surah}:${v.ayah}`).toBe(true);
      const key = normaliseArabic(v.text);
      const m = index.findSimilar(text).find((x) => normaliseArabic(verses.find((y) => y.surah === x.surah && y.ayah === x.ayah)!.text) === key)!;
      expect(text.slice(m.passageStart, m.passageEnd)).toBe(inner);
    }
  });

  it('does not match ordinary Arabic course text', () => {
    const texts = [
      'الفقه في اللغة هو الفهم، وفي الاصطلاح: العلم بالأحكام الشرعية العملية المكتسب من أدلتها التفصيلية.',
      'أقسام الحكم التكليفي خمسة: الواجب والمندوب والمباح والمكروه والحرام، ولكل قسم منها تعريف وأمثلة.',
      'الواجب هو ما يثاب فاعله امتثالا ويستحق العقاب تاركه، والمندوب ما يثاب فاعله ولا يعاقب تاركه.',
      'قال رسول الله صلى الله عليه وسلم في الحديث الذي رواه البخاري، وهذا الحديث أصل في باب النية.',
      'اختلف العلماء رحمهم الله في هذه المسألة على قولين، والراجح القول الأول لقوة دليله، والله أعلم.',
      'يبدأ الفصل الدراسي في الأسبوع القادم، ويجب على الطلاب حضور المحاضرات في القاعة الكبرى بالكلية.',
      'تنقسم المياه عند الفقهاء إلى ثلاثة أقسام: طهور وطاهر ونجس، والطهور هو الباقي على خلقته.',
      'شروط الصلاة تسعة: الإسلام والعقل والتمييز ورفع الحدث وإزالة النجاسة وستر العورة ودخول الوقت واستقبال القبلة والنية.',
      'علم أصول الفقه يبحث في الأدلة الإجمالية وكيفية الاستفادة منها وحال المستفيد، وهو علم جليل.',
      'رضي الله عنه وأرضاه، كان من أعلم الصحابة بالقضاء، وقد ولاه عمر بن الخطاب على الكوفة.',
    ];
    for (const t of texts) expect(index.findSimilar(t), t).toEqual([]);
  });

  it('does not match the Arabic course material in samples/ that is not Quran text', () => {
    const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../samples/non-quran-text');
    if (!existsSync(dir)) return; // samples/ not provided yet (PROGRESS.md)
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.txt'))) {
      expect(index.findSimilar(readFileSync(path.join(dir, f), 'utf8')), f).toEqual([]);
    }
  });

  it('searches a 300-word passage quickly', () => {
    const passage = Array.from({ length: 30 }, () => 'اختلف العلماء في هذه المسألة على قولين والراجح الأول لقوة دليله').join(' ');
    const t0 = performance.now();
    index.findSimilar(passage);
    expect(performance.now() - t0).toBeLessThan(200);
  });
});
