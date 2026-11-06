import { describe, expect, it } from 'vitest';
import { locateHadith } from '../src/guard/hadithSpans';

describe('hadith in the material (FR-50)', () => {
  const quoted = (text: string) => locateHadith(text).map((s) => text.slice(s.start, s.end));
  it('finds a quotation attributed to the Prophet, with or without tashkeel', () => {
    expect(quoted('قال رسول الله ﷺ: «لا صلاة لمن لم يقرأ بفاتحة الكتاب». وهذا يدل على ركنيتها.')).toEqual(['«لا صلاة لمن لم يقرأ بفاتحة الكتاب»']);
    expect(quoted('عَنِ النَّبِيِّ صلى الله عليه وسلم قَالَ: «إِنَّمَا الأَعْمَالُ بِالنِّيَّاتِ»')).toEqual(['«إِنَّمَا الأَعْمَالُ بِالنِّيَّاتِ»']);
    expect(quoted('وقال ﷺ: "الدين النصيحة"')).toEqual(['"الدين النصيحة"']);
    expect(quoted('وفي الحَدِيثِ: «لا صلاة لمن لم يقرأ بفاتحة الكتاب».')).toEqual(['«لا صلاة لمن لم يقرأ بفاتحة الكتاب»']);
    expect(quoted('ومنه «الدين النصيحة» رواه مسلم.')).toEqual(['«الدين النصيحة»']);
  });
  it('leaves other quotations alone', () => {
    expect(quoted('قال الشافعي: «الفقه هو العلم بالأحكام»')).toEqual([]);
    expect(quoted('ذكر رسول الله في الدرس. ثم قال المؤلف: «تعريف آخر»')).toEqual([]); // a sentence ends before the quotation
    expect(quoted('قال رسول الله ﷺ: «لم يُغلق')).toEqual([]);
  });
});
