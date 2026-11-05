import { describe, expect, it } from 'vitest';
import { findTermSpans, termPatterns } from '@muaeen/shared';

/** FR-33: glossary terms are found in the material whatever their tashkeel. */
const text = 'وَالقِيَاسُ حُجَّةٌ عِنْدَ الجُمْهُورِ، وبالطهارة تصح الصلاة. والعلة الجامعة شرط في القياس.';
const patterns = termPatterns([
  { id: 'qiyas', term: 'القياس' },
  { id: 'tahara', term: 'الطَّهَارَةُ' },
  { id: 'illa', term: 'العلة' },
  { id: 'illa2', term: 'العِلَّة الجامعة' },
  { id: 'empty', term: '—' },
]);
const found = (t: string) => findTermSpans(t, patterns).map((s) => [s.id, t.slice(s.start, s.end)]);

describe('term matching', () => {
  it('ignores tashkeel differences and joined prefixes; the longest term wins', () => {
    expect(found(text)).toEqual([
      ['qiyas', 'وَالقِيَاسُ'],
      ['tahara', 'وبالطهارة'],
      ['illa2', 'والعلة الجامعة'],
      ['qiyas', 'القياس'],
    ]);
  });

  it('does not match inside another word or a lookalike', () => {
    expect(found('القياسات والمقياس')).toEqual([]);
    expect(found('')).toEqual([]);
    expect(termPatterns([{ id: 'x', term: 'abc' }])).toEqual([]);
  });
});
