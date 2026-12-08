import { describe, expect, it } from 'vitest';
import { checkCompliance } from '../src/main/compliance/engine';
import { recommendArchitecture, findGeoOverlaps } from '../src/main/intelligence/architecture';
import { compareVariants, twoProportionPValue } from '../src/main/intelligence/creative-testing';
import { recommend } from '../src/main/intelligence/optimizer';
import { evaluate } from '../src/main/autopilot/guardrails';
import { DEFAULT_SETTINGS } from '../src/main/services/settings';

const g = { ...DEFAULT_SETTINGS.guardrails, dailyBudget: 100, monthlyBudget: 2500, targetCostPerMessage: 2, maxCampaignBudget: 80 };

describe('compliance', () => {
  it('blocks personal-attribute wording in Hebrew, English and Spanish', () => {
    for (const t of ['אתה סובל מכאבי גב? בוא אלינו', 'Are you overweight? Try this', '¿Tienes deudas? Te ayudamos']) {
      const r = checkCompliance({ text: t });
      expect(r.passed, t).toBe(false);
      expect(r.issues.map((i) => i.ruleId)).toContain('personal_attributes');
    }
  });
  it('passes ordinary business copy', () => {
    const r = checkCompliance({ text: 'מספרה חדשה בלב תל אביב. קבעו תור בוואטסאפ.' });
    expect(r.passed).toBe(true);
    expect(r.issues).toHaveLength(0);
  });
  it('flags regulated topics for human review and requires a special ad category for credit ads', () => {
    const r = checkCompliance({ text: 'הלוואה מהירה עד 50,000 ₪', platform: 'ad', targeting: { specialAdCategories: [] } });
    expect(r.requiresHumanReview).toBe(true);
    expect(r.issues.map((i) => i.ruleId)).toContain('special_category_missing');
  });
  it('blocks sensitive interest targeting', () => {
    const r = checkCompliance({ text: 'שיעורי יוגה', targeting: { interests: ['Yoga', 'Religion and spirituality'] } });
    expect(r.passed).toBe(false);
  });
  it('warns on guarantees', () => {
    expect(checkCompliance({ text: 'תוצאות מובטחות!' }).issues[0].ruleId).toBe('unrealistic_claims');
  });
});

describe('campaign architecture', () => {
  it('does not split a small budget across many ad sets', () => {
    const r = recommendArchitecture({ dailyBudget: 20, expectedCostPerResult: 2, costFromHistory: false, creativesAvailable: 5, segmentsRequested: 4, objectives: 1 });
    expect(r.campaigns).toBe(1);
    expect(r.adSetsPerCampaign).toBe(1);
    expect(r.budgetLevel).toBe('ad_set');
    expect(r.abTest).toBe(false);
    expect(r.warnings.join(' ')).toContain('4');
  });
  it('allows more ad sets and campaign budget when the budget supports it', () => {
    const r = recommendArchitecture({ dailyBudget: 200, expectedCostPerResult: 2, costFromHistory: true, creativesAvailable: 6, segmentsRequested: 4, objectives: 1 });
    expect(r.adSetsPerCampaign).toBe(4);
    expect(r.budgetLevel).toBe('campaign');
  });
  it('detects geo overlap', () => {
    expect(findGeoOverlaps([{ kind: 'city', key: 'MDE', name: 'Medellín' }, { kind: 'neighborhood', key: 'POB', name: 'El Poblado', parentKey: 'MDE' }])).toHaveLength(1);
  });
});

describe('creative testing', () => {
  it('refuses to declare a winner with too little data', () => {
    const v = compareVariants({ id: 'a', name: 'A', impressions: 300, clicks: 10, results: 2, spend: 5 }, { id: 'b', name: 'B', impressions: 300, clicks: 3, results: 1, spend: 5 });
    expect(v.every((x) => x.winner === null && x.status === 'insufficient_data')).toBe(true);
  });
  it('declares a significant CTR winner', () => {
    const v = compareVariants({ id: 'a', name: 'A', impressions: 10000, clicks: 300, results: 40, spend: 50 }, { id: 'b', name: 'B', impressions: 10000, clicks: 150, results: 20, spend: 50 });
    expect(v[0].winner).toBe('a');
    expect(v[1].winner).toBe('a');
  });
  it('p-value is ~1 for identical rates', () => {
    expect(twoProportionPValue(50, 1000, 50, 1000)).toBeCloseTo(1, 5);
  });
});

describe('optimizer', () => {
  const base = { dailyBudget: 20, hoursSinceLastChange: 200, qualifiedShare: null, lifetime: { spend: 100, impressions: 10000, clicks: 200, results: 50 } };
  it('holds during the learning protection window', () => {
    const [r] = recommend([{ ...base, metaId: '1', name: 'x', hoursSinceLastChange: 10, last3: { spend: 30, impressions: 3000, clicks: 60, results: 0 }, prev7: { spend: 0, impressions: 0, clicks: 0, results: 0 } }], g);
    expect(r.action).toBe('hold');
  });
  it('pauses after spending twice the target with no results', () => {
    const [r] = recommend([{ ...base, metaId: '1', name: 'x', last3: { spend: 10, impressions: 3000, clicks: 60, results: 0 }, prev7: { spend: 0, impressions: 0, clicks: 0, results: 0 } }], g);
    expect(r.action).toBe('pause');
  });
  it('scales a strong performer within the allowed step', () => {
    const [r] = recommend([{ ...base, metaId: '1', name: 'x', last3: { spend: 15, impressions: 3000, clicks: 90, results: 12 }, prev7: { spend: 35, impressions: 7000, clicks: 200, results: 25 } }], g);
    expect(r.action).toBe('increase_budget');
    expect(r.newBudget).toBe(24);
  });
  it('detects creative fatigue', () => {
    const [r] = recommend([{ ...base, metaId: '1', name: 'x', last3: { spend: 30, impressions: 6000, clicks: 30, results: 8 }, prev7: { spend: 70, impressions: 10000, clicks: 200, results: 35 } }], g);
    expect(r.action).toBe('new_creative');
  });
});

describe('guardrails', () => {
  const spend = { spendToday: 0, spendMonth: 0, activeDailyBudgets: 50 };
  it('never spends without a configured daily cap', () => {
    expect(evaluate('AUTOPILOT', { ...g, dailyBudget: 0 }, { kind: 'activate', currentBudget: 10, ...spend }).verdict).toBe('deny');
  });
  it('denies activation over the daily cap', () => {
    expect(evaluate('AUTOPILOT', g, { kind: 'activate', currentBudget: 60, ...spend }).verdict).toBe('deny');
  });
  it('asks for approval in ASSISTED mode', () => {
    expect(evaluate('ASSISTED', g, { kind: 'activate', currentBudget: 10, ...spend }).verdict).toBe('needs_approval');
  });
  it('autopilot still needs approval for new spend when configured so', () => {
    expect(evaluate('AUTOPILOT', g, { kind: 'activate', currentBudget: 10, ...spend }).verdict).toBe('needs_approval');
    expect(evaluate('AUTOPILOT', { ...g, requireApprovalForNewSpend: false }, { kind: 'activate', currentBudget: 10, ...spend }).verdict).toBe('allow');
  });
  it('denies a budget jump larger than the allowed step', () => {
    const d = evaluate('AUTOPILOT', { ...g, requireApprovalForNewSpend: false }, { kind: 'set_budget', currentBudget: 20, newBudget: 40, hoursSinceLastChange: 100, ...spend });
    expect(d.verdict).toBe('deny');
  });
  it('allows pausing in autopilot', () => {
    expect(evaluate('AUTOPILOT', g, { kind: 'pause', ...spend }).verdict).toBe('allow');
  });
});
