// Campaign Architecture Intelligence: how many campaigns, ad sets and ads a budget can support
// without splitting it so thin that no ad set gets out of Meta's learning phase.
// Meta's guidance is about 50 optimisation events per ad set per week to exit learning.

export interface ArchitectureInput {
  dailyBudget: number;
  /** Expected cost per optimisation event (message / lead). From history when available. */
  expectedCostPerResult: number;
  /** Is the expected cost from real history (true) or from a user estimate (false)? */
  costFromHistory: boolean;
  creativesAvailable: number;
  /** Distinct geo or audience segments the user wants to compare. */
  segmentsRequested: number;
  objectives: number;
  audienceSizeEstimate?: number | null;
}

export interface ArchitectureRecommendation {
  campaigns: number;
  adSetsPerCampaign: number;
  adsPerAdSet: number;
  budgetLevel: 'campaign' | 'ad_set';
  abTest: boolean;
  weeklyResultsExpected: number;
  reasons: string[];
  warnings: string[];
}

export const LEARNING_EVENTS_PER_WEEK = 50;

export function recommendArchitecture(i: ArchitectureInput): ArchitectureRecommendation {
  const reasons: string[] = [];
  const warnings: string[] = [];
  if (i.dailyBudget <= 0 || i.expectedCostPerResult <= 0) {
    return { campaigns: 0, adSetsPerCampaign: 0, adsPerAdSet: 0, budgetLevel: 'campaign', abTest: false, weeklyResultsExpected: 0, reasons: ['חסר תקציב או עלות צפויה לתוצאה – אי אפשר לחשב מבנה'], warnings };
  }
  const weeklyResults = (i.dailyBudget * 7) / i.expectedCostPerResult;
  if (!i.costFromHistory) warnings.push('העלות לתוצאה היא הערכה ולא נתון היסטורי. המבנה יעודכן כשיצטברו נתונים אמיתיים.');

  const campaigns = Math.max(1, Math.min(i.objectives, Math.floor(weeklyResults / LEARNING_EVENTS_PER_WEEK) || 1));
  if (i.objectives > campaigns) warnings.push(`התקציב תומך ב-${campaigns} מטרות בלבד. כדאי להתמקד במטרה המרכזית.`);
  reasons.push(`צפי של כ-${Math.round(weeklyResults)} תוצאות בשבוע בתקציב ${i.dailyBudget} ליום ועלות ${i.expectedCostPerResult} לתוצאה.`);

  const perCampaignWeekly = weeklyResults / campaigns;
  const maxAdSets = Math.max(1, Math.floor(perCampaignWeekly / LEARNING_EVENTS_PER_WEEK));
  const adSets = Math.max(1, Math.min(maxAdSets, Math.max(1, i.segmentsRequested)));
  if (i.segmentsRequested > adSets) {
    warnings.push(`ביקשת ${i.segmentsRequested} אזורים/קהלים נפרדים, אבל התקציב מספיק ל-${adSets} קבוצות מודעות שיוצאות משלב הלמידה. אחד אזורים קרובים לקבוצה אחת.`);
  }
  reasons.push(`כל קבוצת מודעות צריכה כ-${LEARNING_EVENTS_PER_WEEK} תוצאות בשבוע כדי לצאת משלב הלמידה, ולכן ${adSets} קבוצות לכל קמפיין.`);

  // More ads than ~2 per 25 weekly results per ad set dilutes delivery.
  const perAdSetWeekly = perCampaignWeekly / adSets;
  const adsCap = perAdSetWeekly >= 100 ? 6 : perAdSetWeekly >= 50 ? 4 : perAdSetWeekly >= 20 ? 3 : 2;
  const ads = Math.max(1, Math.min(adsCap, i.creativesAvailable || 1));
  reasons.push(`${ads} מודעות בכל קבוצה (${i.creativesAvailable} קריאייטיבים זמינים, תקרה ${adsCap} לפי נפח התוצאות).`);
  if (i.creativesAvailable < 2) warnings.push('מומלץ לפחות 2 קריאייטיבים כדי שהמערכת תוכל ללמוד מה עובד.');

  const budgetLevel = adSets > 1 ? 'campaign' : 'ad_set';
  reasons.push(budgetLevel === 'campaign'
    ? 'תקציב ברמת הקמפיין (Advantage campaign budget) כדי ש-Meta תעביר תקציב לקבוצה שמביאה תוצאות זולות יותר.'
    : 'קבוצת מודעות אחת – התקציב מוגדר ברמת קבוצת המודעות.');

  // A/B test only if each arm can reach the learning threshold on its own.
  const abTest = perAdSetWeekly / 2 >= LEARNING_EVENTS_PER_WEEK && i.creativesAvailable >= 2;
  reasons.push(abTest ? 'התקציב מספיק לבדיקת A/B מסודרת בין שתי גרסאות.' : 'התקציב אינו מספיק לבדיקת A/B מבוקרת; הקריאייטיבים ירוצו יחד ו-Meta תחלק ביניהם.');

  if (i.audienceSizeEstimate != null && i.audienceSizeEstimate < 50_000 * adSets) {
    warnings.push('הקהל קטן יחסית למספר הקבוצות – קיים סיכון לחפיפה ולעלייה בעלויות.');
  }
  return { campaigns, adSetsPerCampaign: adSets, adsPerAdSet: ads, budgetLevel, abTest, weeklyResultsExpected: Math.round(weeklyResults), reasons, warnings };
}

/** Finds overlapping geo targets (a neighbourhood inside a city that is also targeted, duplicates). */
export function findGeoOverlaps(targets: Array<{ kind: string; key: string; name: string; parentKey?: string | null }>) {
  const overlaps: string[] = [];
  const keys = new Set<string>();
  for (const t of targets) {
    const k = `${t.kind}:${t.key}`;
    if (keys.has(k)) overlaps.push(`"${t.name}" מופיע פעמיים`);
    keys.add(k);
  }
  for (const t of targets) {
    if (t.parentKey && targets.some((o) => o.key === t.parentKey && o !== t)) {
      overlaps.push(`"${t.name}" נמצא בתוך אזור אחר שכבר מפולח – חפיפה בין קבוצות מודעות`);
    }
  }
  return overlaps;
}
