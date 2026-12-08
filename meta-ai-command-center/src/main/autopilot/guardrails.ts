// Decides whether an automated action may run now, needs approval, or is refused.
// Every money-spending action passes through here; the decision is written to the audit log.
import type { AutomationMode, Guardrails } from '@shared/types';

export interface ActionRequest {
  kind: 'activate' | 'pause' | 'set_budget' | 'create_paused' | 'publish_post' | 'duplicate';
  /** For set_budget: current and new daily budget. For activate: the object's daily budget. */
  currentBudget?: number | null;
  newBudget?: number | null;
  /** Today's spend so far across all accounts and the projected month spend. */
  spendToday: number;
  spendMonth: number;
  /** Sum of daily budgets of everything already active. */
  activeDailyBudgets: number;
  hoursSinceLastChange?: number | null;
  complianceRequiresHuman?: boolean;
  /** The user already approved this exact action. */
  approved?: boolean;
}

export type Decision =
  | { verdict: 'allow'; reason: string }
  | { verdict: 'needs_approval'; reason: string }
  | { verdict: 'deny'; reason: string };

export function evaluate(mode: AutomationMode, g: Guardrails, a: ActionRequest): Decision {
  // Pausing always reduces spend: allowed in every mode except MANUAL (recommend only).
  if (a.kind === 'pause') {
    return mode === 'MANUAL' && !a.approved ? { verdict: 'needs_approval', reason: 'מצב ידני – כל פעולה דורשת אישור' } : { verdict: 'allow', reason: 'עצירה מקטינה הוצאה' };
  }
  if (a.kind === 'create_paused') return { verdict: 'allow', reason: 'נוצר במצב מושהה – ללא הוצאה' };
  if (a.complianceRequiresHuman && !a.approved) return { verdict: 'needs_approval', reason: 'בדיקת המדיניות דורשת אישור אנושי' };

  if (a.kind === 'publish_post') {
    if (a.approved) return { verdict: 'allow', reason: 'אושר' };
    if (mode !== 'AUTOPILOT' || g.requireApprovalForPublishing) return { verdict: 'needs_approval', reason: 'פרסום דורש אישור לפי ההגדרות' };
    return { verdict: 'allow', reason: 'טייס אוטומטי עם פרסום מאושר מראש' };
  }

  // From here on: actions that may spend money.
  const newDaily = a.kind === 'set_budget' ? (a.newBudget ?? 0) - (a.currentBudget ?? 0) : (a.currentBudget ?? a.newBudget ?? 0);
  if (g.dailyBudget <= 0) return { verdict: 'deny', reason: 'לא הוגדר תקציב יומי מקסימלי בהגדרות – אין הוצאה אוטומטית' };
  if (a.activeDailyBudgets + Math.max(0, newDaily) > g.dailyBudget) {
    return { verdict: 'deny', reason: `חריגה מהתקציב היומי המקסימלי (${g.dailyBudget} ${g.currency})` };
  }
  if (g.monthlyBudget > 0 && a.spendMonth + Math.max(0, newDaily) > g.monthlyBudget) {
    return { verdict: 'deny', reason: `חריגה מהתקציב החודשי (${g.monthlyBudget} ${g.currency})` };
  }
  if (g.maxCampaignBudget > 0 && (a.newBudget ?? a.currentBudget ?? 0) > g.maxCampaignBudget) {
    return { verdict: 'deny', reason: `מעל התקציב המקסימלי לקמפיין (${g.maxCampaignBudget})` };
  }
  if (a.kind === 'set_budget' && a.currentBudget && a.newBudget != null) {
    const pct = Math.abs(a.newBudget - a.currentBudget) / a.currentBudget * 100;
    if (pct > g.maxBudgetChangePct) return { verdict: 'deny', reason: `שינוי של ${pct.toFixed(0)}% חורג ממגבלת השינוי (${g.maxBudgetChangePct}%)` };
    if (a.hoursSinceLastChange != null && a.hoursSinceLastChange < g.minHoursBetweenChanges) {
      return { verdict: 'deny', reason: `שינוי אחרון לפני ${Math.round(a.hoursSinceLastChange)} שעות – מינימום ${g.minHoursBetweenChanges} שעות בין שינויים` };
    }
  }
  if (a.approved) return { verdict: 'allow', reason: 'אושר על ידי המשתמש ובתוך המגבלות' };
  if (mode === 'MANUAL' || mode === 'ASSISTED') return { verdict: 'needs_approval', reason: mode === 'MANUAL' ? 'מצב ידני – המלצה בלבד' : 'מצב מסייע – נדרש אישור' };
  const increasesSpend = newDaily > 0;
  if (increasesSpend && g.requireApprovalForNewSpend) return { verdict: 'needs_approval', reason: 'הגדרות האישור דורשות אישור לכל הוצאה חדשה' };
  return { verdict: 'allow', reason: 'טייס אוטומטי בתוך גבולות התקציב' };
}
