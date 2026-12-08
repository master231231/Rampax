// Performance Optimizer + Cost-per-message optimisation + Ad Duplication decisions.
// Produces explained recommendations from real insights. Execution goes through the guardrails.
import type { Guardrails } from '@shared/types';

export interface AdSetPerformance {
  metaId: string;
  name: string;
  dailyBudget: number | null;
  /** Hours since the last change made to this ad set (budget, targeting, creative). */
  hoursSinceLastChange: number | null;
  last3: Totals;
  prev7: Totals;
  lifetime: Totals;
  /** Share of leads the business marked qualified, when lead quality was recorded. */
  qualifiedShare: number | null;
}

export interface Totals { spend: number; impressions: number; clicks: number; results: number }

export type ActionType = 'pause' | 'increase_budget' | 'decrease_budget' | 'new_creative' | 'review_audience' | 'duplicate_to_new_audience' | 'hold';

export interface Recommendation {
  objectId: string;
  objectName: string;
  action: ActionType;
  /** For budget changes: the new daily budget. */
  newBudget?: number;
  reason: string;
  evidence: Record<string, number | string | null>;
  spendsMoreMoney: boolean;
}

const cpr = (t: Totals) => (t.results > 0 ? t.spend / t.results : null);
const ctr = (t: Totals) => (t.impressions > 0 ? t.clicks / t.impressions : null);
const round2 = (n: number | null) => (n == null ? null : Math.round(n * 100) / 100);

export function recommend(perf: AdSetPerformance[], g: Guardrails): Recommendation[] {
  const recs: Recommendation[] = [];
  const target = g.targetCostPerMessage || g.maxCostPerLead || 0;

  for (const p of perf) {
    const ev = {
      spend_3d: round2(p.last3.spend), results_3d: p.last3.results, cpr_3d: round2(cpr(p.last3)),
      cpr_7d_prev: round2(cpr(p.prev7)), ctr_3d: round2((ctr(p.last3) ?? 0) * 100), target_cpr: target || null,
      hours_since_change: p.hoursSinceLastChange,
    };
    const base = { objectId: p.metaId, objectName: p.name, evidence: ev };

    // Learning-phase protection: no changes too soon after the last one.
    if (p.hoursSinceLastChange != null && p.hoursSinceLastChange < g.minHoursBetweenChanges) {
      recs.push({ ...base, action: 'hold', reason: `שונה לפני ${Math.round(p.hoursSinceLastChange)} שעות; ממתינים ${g.minHoursBetweenChanges} שעות כדי לא לפגוע בשלב הלמידה.`, spendsMoreMoney: false });
      continue;
    }
    // Not enough data to judge.
    const minSpend = target > 0 ? target * 2 : 0;
    if (p.last3.results < 3 && (minSpend === 0 || p.last3.spend < minSpend)) {
      recs.push({ ...base, action: 'hold', reason: 'אין עדיין מספיק נתונים להחלטה (פחות מ-3 תוצאות והוצאה נמוכה).', spendsMoreMoney: false });
      continue;
    }

    const c3 = cpr(p.last3);
    // Spent twice the target with no results, or cost far above the stop threshold: pause.
    if ((p.last3.results === 0 && minSpend > 0 && p.last3.spend >= minSpend) ||
        (g.stopIfCostPerResultAbove > 0 && c3 != null && c3 > g.stopIfCostPerResultAbove)) {
      recs.push({ ...base, action: 'pause', reason: c3 == null
        ? `הוצאה של ${p.last3.spend.toFixed(2)} ב-3 ימים ללא תוצאות (פי 2 מהעלות היעד).`
        : `עלות לתוצאה ${c3.toFixed(2)} מעל תקרת העצירה ${g.stopIfCostPerResultAbove}.`, spendsMoreMoney: false });
      continue;
    }

    // Performance drop: last 3 days CPR at least 30% worse than the previous week.
    const cPrev = cpr(p.prev7);
    if (c3 != null && cPrev != null && c3 > cPrev * 1.3 && p.prev7.results >= 5) {
      const ctrDrop = (ctr(p.last3) ?? 0) < (ctr(p.prev7) ?? 0) * 0.8;
      recs.push({ ...base, action: ctrDrop ? 'new_creative' : 'review_audience', reason: ctrDrop
        ? `העלות לתוצאה עלתה ב-${Math.round((c3 / cPrev - 1) * 100)}% ושיעור ההקלקה ירד – סימן לשחיקת קריאייטיב. מומלץ קריאייטיב חדש.`
        : `העלות לתוצאה עלתה ב-${Math.round((c3 / cPrev - 1) * 100)}% בלי ירידה בהקלקות – בדוק קהל, אזור או חוויית הפנייה.`, spendsMoreMoney: false });
      continue;
    }

    // Low lead quality: cheap messages that do not turn into qualified leads.
    if (p.qualifiedShare != null && p.qualifiedShare < 0.2 && p.lifetime.results >= 20) {
      recs.push({ ...base, action: 'review_audience', reason: `רק ${Math.round(p.qualifiedShare * 100)}% מהפניות סומנו כאיכותיות. עדיף עלות גבוהה יותר לפנייה איכותית – בדוק מסר וקהל.`, spendsMoreMoney: false });
      continue;
    }

    // Strong performer: scale within the allowed step.
    if (target > 0 && c3 != null && c3 <= target * 0.8 && p.last3.results >= 10 && p.dailyBudget) {
      const step = Math.min(g.maxBudgetChangePct, 20) / 100;
      const newBudget = Math.round(p.dailyBudget * (1 + step) * 100) / 100;
      recs.push({ ...base, action: 'increase_budget', newBudget, reason: `עלות לתוצאה ${c3.toFixed(2)} נמוכה ב-${Math.round((1 - c3 / target) * 100)}% מהיעד עם ${p.last3.results} תוצאות – הגדלת תקציב ב-${Math.round(step * 100)}%.`, spendsMoreMoney: true });
      if (p.lifetime.results >= 100 && p.qualifiedShare != null && p.qualifiedShare >= 0.4) {
        recs.push({ ...base, action: 'duplicate_to_new_audience', reason: 'ביצועים יציבים ואיכות פניות גבוהה לאורך זמן – אפשר לבחון את אותו קריאייטיב בקהל או אזור חדש שאינו חופף.', spendsMoreMoney: true });
      }
      continue;
    }
    if (target > 0 && c3 != null && c3 > target * 1.3 && p.dailyBudget) {
      const step = Math.min(g.maxBudgetChangePct, 20) / 100;
      recs.push({ ...base, action: 'decrease_budget', newBudget: Math.round(p.dailyBudget * (1 - step) * 100) / 100, reason: `עלות לתוצאה ${c3.toFixed(2)} גבוהה ב-${Math.round((c3 / target - 1) * 100)}% מהיעד – הקטנת תקציב ב-${Math.round(step * 100)}%.`, spendsMoreMoney: false });
      continue;
    }
    recs.push({ ...base, action: 'hold', reason: 'הביצועים בטווח היעד – אין צורך בשינוי.', spendsMoreMoney: false });
  }
  return recs;
}
