// Pre-publication policy screening for text, targeting and media metadata.
// This is a conservative local screen modelled on Meta's Advertising Standards; it never replaces
// Meta's own review and never tries to get around it. Hits on regulated topics require a human.
import type { ComplianceIssue, ComplianceResult } from '@shared/types';

interface Rule {
  id: string;
  severity: ComplianceIssue['severity'];
  title: string;
  reason: string;
  fix: string;
  human: boolean;
  patterns: RegExp[];
}

// Patterns cover Hebrew, English and Spanish. Hebrew words are matched with optional prefixes (ו/ה/ב/ל/מ/ש/כ).
const HE = (w: string) => new RegExp(`(^|[^\\u0590-\\u05FF])[והבלמשכ]{0,2}${w}`, 'u');
const W = (w: string) => new RegExp(`\\b${w}\\b`, 'iu');

const RULES: Rule[] = [
  {
    id: 'personal_attributes', severity: 'block', human: true,
    title: 'פנייה למאפיינים אישיים',
    reason: 'המדיניות של Meta אוסרת טקסט שמרמז שהמודעה יודעת מאפיין אישי של הצופה (בריאות, חובות, נטייה, דת ועוד).',
    fix: 'נסח מחדש בגוף שלישי או באופן כללי, למשל "שירות לאנשים שמחפשים..." במקום "אתה סובל מ...?".',
    patterns: [
      /(אתה|את|אתם|אתן)\s+(סובל|סובלת|סובלים|חולה|חולים|בחובות|גרוש|גרושה|בדיכאון|הומו|לסבית|שמן|שמנה)/u,
      /\b(are you|do you have|do you suffer)\b.{0,30}\b(overweight|fat|debt|depress|diabet|gay|lesbian|divorc|bankrupt|cancer|anxiety|disabilit)/iu,
      /¿?\s*(tienes|sufres|estás)\s+.{0,20}(deudas|sobrepeso|diabetes|depresi|ansiedad|divorciad|obes)/iu,
    ],
  },
  {
    id: 'prohibited_products', severity: 'block', human: true,
    title: 'מוצרים אסורים לפרסום',
    reason: 'Meta אוסרת פרסום של נשק, תחמושת, סמים לא חוקיים, זיופים ומוצרים אסורים נוספים.',
    fix: 'אין לפרסם מוצר זה. אם מדובר בשימוש מותר (למשל קורס בטיחות), נסח מחדש ובקש בדיקה אנושית.',
    patterns: [
      HE('(נשק|רובה|אקדח|תחמושת|רימון|סמים|קוקאין|הרואין|זיוף|זיופים|מזויף)'),
      W('(firearm|firearms|ammunition|ammo|cocaine|heroin|meth|counterfeit|replica watches)'),
      W('(armas? de fuego|municiones|cocaína|heroína|falsificad[oa]s?)'),
    ],
  },
  {
    id: 'regulated_health', severity: 'warning', human: true,
    title: 'תחום מפוקח: בריאות, תרופות וירידה במשקל',
    reason: 'מודעות בתחומי בריאות, תרופות, תוספים וירידה במשקל כפופות להגבלות (גיל 18+, ללא תמונות לפני/אחרי, ללא הבטחות רפואיות).',
    fix: 'הסר הבטחות לתוצאה, הגדר גיל מינימלי 18, ובקש אישור אנושי לפני הפרסום.',
    patterns: [HE('(תרופה|תרופות|מרשם|ירידה במשקל|דיאטה|תוסף תזונה|קנאביס|CBD)'), W('(weight loss|diet pills|prescription|supplement|cannabis|cbd)'), W('(bajar de peso|pérdida de peso|suplemento|receta médica)')],
  },
  {
    id: 'regulated_finance', severity: 'warning', human: true,
    title: 'תחום מפוקח: פיננסים, אשראי וקריפטו',
    reason: 'מוצרי אשראי, השקעות וקריפטו מחייבים קטגוריית מודעה מיוחדת (Financial products and services / Credit) ולעתים אישור מוקדם מ-Meta.',
    fix: 'סמן קטגוריה מיוחדת בקמפיין, הימנע מהבטחות תשואה, ובקש בדיקה אנושית.',
    patterns: [HE('(הלוואה|הלוואות|משכנתא|אשראי|השקעה|השקעות|תשואה|קריפטו|ביטקוין|מסחר במט"ח)'), W('(loan|loans|mortgage|credit card|crypto|bitcoin|forex|investment returns?)'), W('(préstamos?|hipoteca|crédito|criptomonedas?|inversión)')],
  },
  {
    id: 'regulated_other', severity: 'warning', human: true,
    title: 'תחום מפוקח: אלכוהול, הימורים, היכרויות',
    reason: 'אלכוהול, הימורים ושירותי היכרויות מוגבלים לפי גיל ומדינה ולעתים דורשים אישור מוקדם.',
    fix: 'הגדר גיל מינימלי מתאים, וודא שהפרסום חוקי במדינת היעד, ובקש בדיקה אנושית.',
    patterns: [HE('(אלכוהול|וודקה|בירה|יין|הימורים|קזינו|הימור|היכרויות)'), W('(alcohol|vodka|beer|wine|casino|gambling|betting|dating)'), W('(alcohol|cerveza|vino|apuestas|casino|citas)')],
  },
  {
    id: 'special_ad_category', severity: 'warning', human: true,
    title: 'קטגוריית מודעה מיוחדת: תעסוקה / דיור',
    reason: 'מודעות דרושים ודיור חייבות להיות מסומנות כקטגוריה מיוחדת ב-Meta, עם הגבלות פילוח (גיל, מגדר, מיקוד גיאוגרפי מינימלי).',
    fix: 'סמן את הקטגוריה המיוחדת בקמפיין והסר פילוח לפי גיל ומגדר.',
    patterns: [HE('(דרושים|דרוש|דרושה|משרה|להשכרה|למכירה דירה|דירה להשכרה)'), W('(hiring|job opening|apartment for rent|house for sale)'), W('(se busca|empleo|vacante|arriendo|se vende casa)')],
  },
  {
    id: 'unrealistic_claims', severity: 'warning', human: false,
    title: 'טענות מוגזמות או הבטחות',
    reason: 'טענות כמו "מובטח", "100%", "ריפוי" עלולות להיחשב מטעות ולגרום לדחיית מודעה.',
    fix: 'החלף בטענה שניתנת להוכחה, למשל "לקוחות רבים מדווחים על...".',
    patterns: [HE('(מובטח|מובטחת|הבטחה|ריפוי|מרפא|100%|ללא סיכון|בלי סיכון|תוצאות מיידיות)'), W('(guaranteed|cure|cures|risk[- ]free|100% (?:results|success)|instant results|get rich)'), W('(garantizado|cura|sin riesgo|resultados inmediatos)')],
  },
  {
    id: 'before_after', severity: 'warning', human: true,
    title: 'תמונות "לפני ואחרי"',
    reason: 'תמונות לפני/אחרי אסורות בתחומי בריאות, משקל וקוסמטיקה.',
    fix: 'השתמש בתמונה אחת שמציגה את השירות ולא השוואה גופנית.',
    patterns: [HE('לפני ואחרי'), W('before and after'), W('antes y después')],
  },
  {
    id: 'copyright_music', severity: 'warning', human: true,
    title: 'זכויות יוצרים',
    reason: 'שימוש במוזיקה, דמויות או סימני מסחר ללא רישיון עלול לגרום להסרה.',
    fix: 'השתמש רק במוזיקה ובתמונות עם רישיון שימוש מסחרי ושמור את הרישיון.',
    patterns: [W('(official soundtrack|disney|marvel|nike|coca[- ]cola)')],
  },
];

const SENSITIVE_TARGETING = /(religio|דת|נטייה מינית|sexual orientation|lgbt|health condition|מצב בריאותי|ethnic|מוצא|race|political|פוליטי|trade union|איגוד מקצועי)/iu;

export interface ComplianceInput {
  text: string;
  headline?: string;
  targeting?: { ageMin?: number; interests?: string[]; specialAdCategories?: string[] };
  media?: { hasMusic?: boolean; musicLicensed?: boolean; hasText?: boolean };
  platform?: 'facebook_post' | 'instagram_post' | 'ad';
}

export function checkCompliance(i: ComplianceInput): ComplianceResult {
  const text = `${i.headline ?? ''}\n${i.text}`;
  const issues: ComplianceIssue[] = [];
  const add = (r: Omit<ComplianceIssue, 'requiresHumanReview'> & { human: boolean }) =>
    issues.push({ ruleId: r.ruleId, severity: r.severity, title: r.title, explanation: r.explanation, reason: r.reason, fix: r.fix, requiresHumanReview: r.human });

  for (const rule of RULES) {
    const hit = rule.patterns.map((p) => text.match(p)).find(Boolean);
    if (hit) {
      add({ ruleId: rule.id, severity: rule.severity, title: rule.title, explanation: `נמצא בטקסט: "${hit[0].trim()}"`, reason: rule.reason, fix: rule.fix, human: rule.human });
    }
  }

  if (!i.text.trim()) {
    add({ ruleId: 'empty', severity: 'block', title: 'טקסט ריק', explanation: 'אין טקסט לפרסום', reason: 'לא ניתן לפרסם תוכן ריק', fix: 'הוסף טקסט', human: false });
  }
  if (i.platform === 'instagram_post' && i.text.length > 2200) {
    add({ ruleId: 'ig_caption_length', severity: 'block', title: 'כיתוב ארוך מדי ל-Instagram', explanation: `${i.text.length} תווים`, reason: 'Instagram מגביל כיתוב ל-2,200 תווים', fix: 'קצר את הטקסט', human: false });
  }
  if ((text.match(/!/g)?.length ?? 0) > 5 || /\b[A-Z]{6,}\b/.test(text)) {
    add({ ruleId: 'style', severity: 'info', title: 'סגנון אגרסיבי', explanation: 'הרבה סימני קריאה או אותיות גדולות', reason: 'מוריד אמינות ועלול לפגוע בביצועים', fix: 'הורד סימני קריאה ואותיות גדולות', human: false });
  }

  const t = i.targeting;
  if (t?.interests?.some((x) => SENSITIVE_TARGETING.test(x))) {
    add({
      ruleId: 'sensitive_targeting', severity: 'block', title: 'פילוח לפי מאפיין רגיש',
      explanation: `תחומי עניין: ${t.interests.filter((x) => SENSITIVE_TARGETING.test(x)).join(', ')}`,
      reason: 'Meta אינה מאפשרת פילוח לפי דת, בריאות, נטייה מינית, מוצא או השקפה פוליטית.',
      fix: 'הסר את תחומי העניין האלה מהפילוח.', human: true,
    });
  }
  const regulated = issues.some((x) => x.ruleId.startsWith('regulated'));
  if (regulated && (t?.ageMin ?? 18) < 18) {
    add({ ruleId: 'regulated_age', severity: 'block', title: 'גיל מינימלי בתחום מפוקח', explanation: `גיל מינימלי ${t?.ageMin}`, reason: 'תחומים מפוקחים מחייבים גיל 18 ומעלה (ולעתים יותר לפי מדינה).', fix: 'הגדר גיל מינימלי 18 לפחות.', human: false });
  }
  const sac = issues.find((x) => x.ruleId === 'special_ad_category' || x.ruleId === 'regulated_finance');
  if (sac && i.platform === 'ad' && !(t?.specialAdCategories ?? []).some((c) => c !== 'NONE')) {
    add({ ruleId: 'special_category_missing', severity: 'block', title: 'חסרה קטגוריית מודעה מיוחדת', explanation: 'התוכן נראה כמו אשראי/תעסוקה/דיור/פיננסים', reason: 'Meta דורשת הצהרה על קטגוריה מיוחדת בקמפיין.', fix: 'בחר קטגוריה מיוחדת מתאימה בהגדרות הקמפיין.', human: true });
  }
  if (i.media?.hasMusic && !i.media.musicLicensed) {
    add({ ruleId: 'music_license', severity: 'block', title: 'מוזיקה ללא רישיון מאומת', explanation: 'לסרטון יש פס קול שלא סומן כמורשה', reason: 'שימוש במוזיקה ללא זכויות עלול להביא להסרה או חסימה.', fix: 'החלף למוזיקה עם רישיון או סמן את הרישיון בספריית המדיה.', human: true });
  }

  return {
    passed: !issues.some((x) => x.severity === 'block'),
    requiresHumanReview: issues.some((x) => x.requiresHumanReview),
    issues,
  };
}
