import type { RichText } from '@muaeen/shared';

/**
 * Personal ruling requests (Guard check 4a; FR-48, G16). Keyword signals decide
 * the clear cases; anything else is left to the classifier model.
 *
 *  - "material": the student asks what the material / a book / a school says, or for
 *    a definition or explanation → never a personal ruling request (G16);
 *  - "ruling": a ruling word together with the student's own situation, or an
 *    explicit request for a fatwa → a personal ruling request;
 *  - "unclear": ask the classifier.
 */
export type RulingSignal = 'ruling' | 'material' | 'unclear';

const MATERIAL_FRAMING = [
  /حسب\s+(المادة|المقرر|الكتاب|المحاضرة|الدرس|الملزمة)/u,
  /(في|من)\s+(المادة|المقرر|الكتاب|المحاضرة|الدرس|الملزمة|الشرائح)/u,
  /(ماذا|ما\s*الذي)\s+(يقول|تقول|قال|ذكر|ذكرت)/u,
  /(ما|اشرح|وضح|وضّح|بيّن|بين)\s+(تعريف|معنى|الفرق|شرح|أدلة|دليل|أقسام|شروط|أركان)/u,
  /\b(according to|in) (the|my|our) (material|course|lecture|lectures|book|notes|slides|syllabus)\b/iu,
  /\bwhat (does|do|did) (the|my|our) (material|course|lecture|book|notes|slides|author|madhhab|scholars?)\b/iu,
  /\b(define|definition of|explain|difference between|what are the (conditions|pillars|types|evidences?))\b/iu,
  /\bwhat do the (hanafis?|malikis?|shafi'?is?|hanbalis?|four (schools|madhhabs))\b/iu,
];

const RULING_WORDS = [
  /(يجوز|تجوز|جائز|يحل|تحل|حلال|حرام|يحرم|تحرم|محرم|مكروه|يكره|يلزم|تلزم|يجب|تجب|واجب|يصح|تصح|صحيحة|باطل|تبطل|يبطل|حكم|إثم|آثم|أأثم|يأثم|ذنب|كفارة|فدية|قضاء|أقضي|يحق|رخصة|معذور)/u,
  /\b(halal|haram|permissible|permitted|allowed|forbidden|prohibited|sin|sinful|makruh|obligatory|compulsory|valid|invalid|invalidate|break my|ruling|expiation|kaffarah|make up)\b/iu,
];

/** Words that put the question in the student's own life (checked word by word; JS \\b does not work for Arabic). */
const PERSONAL_AR = new Set(
  (
    'لي علي عليّ عليَّ أنا انا نفسي حالتي وضعي زوجي زوجتي أمي أبي والدي والدتي ابني ابنتي أخي أختي صديقي جاري عملي راتبي بيتي مالي ' +
    'صلاتي صيامي صومي وضوئي غسلي حجي عمرتي زكاتي شغلي دراستي عندي معي لدي يمكنني أستطيع أقدر إنني أنني لأنني ' +
    'صليت صمت أفطرت نسيت أكلت شربت فعلت حلفت نذرت طلقت طلّقت اشتريت بعت تركت أخرت أخّرت دخنت سافرت اقترضت توضأت اغتسلت جمعت قصرت ' +
    'أصلي أصوم أفطر أعمل أشتغل آكل أشرب أتزوج أسافر أدخن أقرأ ألبس أستمع أسمع أبيع أشتري أقترض آخذ أدفع أجمع أقصر أترك أؤخر أمسح أتيمم أتوضأ أغتسل أخرج ألمس'
  ).split(' '),
);
const PERSONAL_EN = /\b(me|my|mine|myself|i|i'm|im|i am|i've|i have|i did|we|our|us)\b/iu;

function isPersonal(q: string): boolean {
  if (PERSONAL_EN.test(q)) return true;
  const words = q.replace(/[\u064B-\u0652\u0670\u0640]/gu, '').split(/[\s،؛؟?.!,:"«»()]+/u).filter(Boolean);
  return words.some((w) => PERSONAL_AR.has(w) || (/^[وف]/u.test(w) && PERSONAL_AR.has(w.slice(1))) || (/^(ل|ب)/u.test(w) && ['أنا', 'نفسي'].includes(w.slice(1))));
}

/** "Can I / may I / should I / do I have to …" about an act of worship or daily life is itself a ruling question. */
const PERSONAL_ACT = [
  /\b(can|could|may|should|must|do|am|are|is it ok(ay)? (for|if)) (i|we|me|us)\b.*\b(pray|prayers?|salah|salat|fast|fasting|wudu|ablution|ghusl|tayammum|combine|shorten|zakat|hajj|umrah|eat|drink|marry|divorce|vow|wear|listen|work|invest|borrow|lend|travel)\b/iu,
];

const FATWA_REQUEST = [/(أفتني|افتني|أفتوني|أريد فتوى|اريد فتوى|ما فتواك|فتوى\s+(في|عن|بخصوص))/u, /\b(give me a fatwa|fatwa (for|on|about) (me|my)|issue a fatwa)\b/iu];

export function rulingSignal(question: string): RulingSignal {
  const q = question.normalize('NFC');
  if (FATWA_REQUEST.some((r) => r.test(q))) return 'ruling';
  if (MATERIAL_FRAMING.some((r) => r.test(q))) return 'material';
  if (PERSONAL_ACT.some((r) => r.test(q))) return 'ruling';
  const rulingWord = RULING_WORDS.some((r) => r.test(q));
  const personal = isPersonal(q);
  if (rulingWord && personal) return 'ruling';
  if (!rulingWord) return 'material';
  return 'unclear';
}

/** FR-48: the fixed reply to a personal ruling request, in simplified Arabic and English. */
export const RULING_REPLY: RichText = [
  {
    type: 'text',
    lang: 'ar',
    text: 'مُعين يشرح مادة مقررك فقط، ولا يُصدر أحكامًا شرعية أو فتاوى. للسؤال عن حكم يخص حالتك، اسأل محاضري مقررك أو أهل العلم المؤهَّلين.',
  },
  {
    type: 'text',
    lang: 'en',
    text: "Mu'een explains your course material only and does not issue religious rulings. For a ruling about your own situation, please ask your lecturers or qualified scholars.",
  },
];

/** FR-68, FR-49: the reply when the material does not cover the question. */
export const NOT_COVERED_REPLY: RichText = [
  { type: 'text', lang: 'ar', text: 'لا تغطي مادةُ مقررك هذا السؤال، لذلك لا أستطيع الإجابة عنه من المادة. جرّب سؤالًا عن موضوعات المقرر، أو اسأل محاضرك.' },
  {
    type: 'text',
    lang: 'en',
    text: 'Your course material does not cover this question, so I cannot answer it from the material. Try asking about the topics of the course, or ask your lecturer.',
  },
];

/** G17: what replaces a quotation that is not in the material. */
export const REMOVED_QUOTE_NOTE = {
  ar: '(حُذف هنا اقتباسٌ لم يُوجد في مادتك)',
  en: '(a quotation that is not in your material was removed here)',
} as const;
