import { describe, expect, it } from 'vitest';
import { normaliseArabic, normalisedWords } from './arabicNormalise';

describe('normaliseArabic (matching key only)', () => {
  it('removes tashkeel and tatweel', () => {
    expect(normaliseArabic('الفِقْهُ فِي اللُّغَةِ')).toBe(normaliseArabic('الفقه في اللغة'));
    expect(normaliseArabic('العلـــم')).toBe(normaliseArabic('العلم'));
  });

  it('unifies alef, ya, ta marbuta and hamza seats', () => {
    expect(normaliseArabic('أحمد إلى آخر')).toBe(normaliseArabic('احمد الي اخر'));
    expect(normaliseArabic('مدرسة')).toBe(normaliseArabic('مدرسه'));
    expect(normaliseArabic('مسؤول سئل')).toBe(normaliseArabic('مسوول سيل'));
  });

  it('gives Uthmani and ordinary spellings the same key', () => {
    // Uthmani spellings (superscript alef, alef wasla, waw read as alef) against modern spelling.
    const pairs: Array<[string, string]> = [
      ['ذَٰلِكَ', 'ذلك'],
      ['هَٰذَا', 'هذا'],
      ['ٱلرَّحْمَٰنِ', 'الرحمن'],
      ['ٱلْعَٰلَمِينَ', 'العالمين'],
      ['ٱلصَّلَوٰةَ', 'الصلاة'],
      ['ٱلزَّكَوٰةَ', 'الزكاة'],
      ['الصلوة', 'الصلاة'], // Uthmani with its marks stripped
    ];
    for (const [uthmani, imlai] of pairs) expect(normaliseArabic(uthmani), uthmani).toBe(normaliseArabic(imlai));
  });

  it('folds presentation forms and drops punctuation, digits and Latin', () => {
    expect(normaliseArabic('ﻻﺳﻠﻢ')).toBe(normaliseArabic('لاسلم'));
    expect(normaliseArabic('العلم، (Lesson 3): ١٢ النور.')).toBe(normaliseArabic('العلم النور'));
  });

  it('keeps the original position of every word', () => {
    const text = 'قال: العِلْمُ نورٌ.';
    const words = normalisedWords(text);
    expect(words.map((w) => text.slice(w.start, w.end))).toEqual(['قال', 'العِلْمُ', 'نورٌ']);
  });
});
