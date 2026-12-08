// Creative Testing Engine: compares variants with a two-proportion z-test.
// No winner is declared without enough data or without statistical significance.

export interface VariantStats {
  id: string;
  name: string;
  impressions: number;
  clicks: number;
  results: number;
  spend: number;
  qualifiedLeads?: number;
  purchaseValue?: number;
}

export interface VariantMetrics extends VariantStats {
  ctr: number | null;
  cpc: number | null;
  cpm: number | null;
  costPerResult: number | null;
  conversionRate: number | null;
  roas: number | null;
}

export function metricsOf(v: VariantStats): VariantMetrics {
  const div = (a: number, b: number) => (b > 0 ? a / b : null);
  return {
    ...v,
    ctr: div(v.clicks, v.impressions),
    cpc: div(v.spend, v.clicks),
    cpm: v.impressions > 0 ? (v.spend / v.impressions) * 1000 : null,
    costPerResult: div(v.spend, v.results),
    conversionRate: div(v.results, v.clicks),
    roas: v.purchaseValue ? div(v.purchaseValue, v.spend) : null,
  };
}

/** Standard normal CDF (Abramowitz-Stegun 7.1.26). */
function phi(z: number) {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** Two-sided p-value for the difference of two proportions. */
export function twoProportionPValue(x1: number, n1: number, x2: number, n2: number) {
  if (n1 === 0 || n2 === 0) return 1;
  const p = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  if (se === 0) return 1;
  const z = (x1 / n1 - x2 / n2) / se;
  return 2 * (1 - phi(Math.abs(z)));
}

export interface TestVerdict {
  metric: 'ctr' | 'result_rate';
  winner: string | null;
  pValue: number | null;
  confidence: number | null;
  status: 'insufficient_data' | 'no_significant_difference' | 'winner';
  explanation: string;
}

export const MIN_IMPRESSIONS = 1000;
export const MIN_RESULTS = 10;

export function compareVariants(a: VariantStats, b: VariantStats, alpha = 0.05): TestVerdict[] {
  const out: TestVerdict[] = [];
  // CTR: clicks / impressions
  if (a.impressions < MIN_IMPRESSIONS || b.impressions < MIN_IMPRESSIONS) {
    out.push({ metric: 'ctr', winner: null, pValue: null, confidence: null, status: 'insufficient_data', explanation: `נדרשות לפחות ${MIN_IMPRESSIONS} חשיפות לכל גרסה (יש ${a.impressions} ו-${b.impressions}).` });
  } else {
    const p = twoProportionPValue(a.clicks, a.impressions, b.clicks, b.impressions);
    const better = a.clicks / a.impressions >= b.clicks / b.impressions ? a : b;
    out.push(p < alpha
      ? { metric: 'ctr', winner: better.id, pValue: p, confidence: 1 - p, status: 'winner', explanation: `ל"${better.name}" שיעור הקלקה גבוה יותר ברמת ביטחון ${((1 - p) * 100).toFixed(1)}%.` }
      : { metric: 'ctr', winner: null, pValue: p, confidence: 1 - p, status: 'no_significant_difference', explanation: `אין הבדל מובהק בשיעור ההקלקה (p=${p.toFixed(3)}).` });
  }
  // Results per impression: what we pay for
  if (a.results + b.results < MIN_RESULTS * 2 || a.results < MIN_RESULTS / 2 || b.results < MIN_RESULTS / 2) {
    out.push({ metric: 'result_rate', winner: null, pValue: null, confidence: null, status: 'insufficient_data', explanation: `נדרשות לפחות ${MIN_RESULTS} תוצאות לגרסה כדי להשוות עלות לתוצאה (יש ${a.results} ו-${b.results}).` });
  } else {
    const p = twoProportionPValue(a.results, a.impressions, b.results, b.impressions);
    const ma = metricsOf(a); const mb = metricsOf(b);
    const better = (ma.costPerResult ?? Infinity) <= (mb.costPerResult ?? Infinity) ? a : b;
    out.push(p < alpha
      ? { metric: 'result_rate', winner: better.id, pValue: p, confidence: 1 - p, status: 'winner', explanation: `"${better.name}" מביאה תוצאות בעלות נמוכה יותר ברמת ביטחון ${((1 - p) * 100).toFixed(1)}%.` }
      : { metric: 'result_rate', winner: null, pValue: p, confidence: 1 - p, status: 'no_significant_difference', explanation: `אין הבדל מובהק בשיעור התוצאות (p=${p.toFixed(3)}). המשך להריץ.` });
  }
  return out;
}
