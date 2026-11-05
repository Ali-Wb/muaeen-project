import { describe, expect, it } from 'vitest';
import { normaliseForWer, wordErrorRate } from '../src/services/transcription/wer';

describe('word error rate (NFR-12)', () => {
  it('ignores tashkeel, punctuation and spelling variants', () => {
    expect(normaliseForWer('الفِقْهُ فِي اللُّغَةِ: هُوَ الفَهْمُ.')).toEqual(['الفقه', 'في', 'اللغه', 'هو', 'الفهم']);
    expect(wordErrorRate('إِنَّمَا الأعمالُ بالنِّيَّاتِ', 'انما الاعمال بالنيات').wer).toBe(0);
    expect(wordErrorRate('مستشفى ١٢', 'مستشفي 12').wer).toBe(0);
  });

  it('counts substitutions, deletions and insertions', () => {
    const r = wordErrorRate('الواجب ما يثاب فاعله ويعاقب تاركه', 'الواجب ما يثاب فاعله ويعاقب على تركه');
    expect(r).toEqual({ wer: 2 / 6, referenceWords: 6, substitutions: 1, deletions: 0, insertions: 1 });
    expect(wordErrorRate('أقسام الحكم خمسة', 'أقسام خمسة')).toMatchObject({ deletions: 1, wer: 1 / 3 });
    expect(wordErrorRate('', '').wer).toBe(0);
  });
});
