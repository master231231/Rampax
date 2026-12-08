// AI Marketing Director, Branding Studio, Content Studio. The AI proposes; deterministic code applies
// budget guardrails, the campaign-architecture rules and the compliance screen, and explains overrides.
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { db } from '@/db';
import * as s from '@/db/schema';
import type { ContentLanguage, MarketingPlan } from '@/lib/types';
import { AI } from './env';
import { getSettings } from './settings';
import { audit } from './audit';
import { assertOwnsAsset } from './scope';
import { createContent, type NewContent } from './operations';
import { enqueue } from './tasks';
import { AiNotConfiguredError, type TextAI } from '@/lib/ai/provider';
import { AnthropicTextAI } from '@/lib/ai/anthropic';
import { BrandingSchema, ContentPlanSchema, MarketingPlanSchema, AdCopySchema } from '@/lib/ai/schemas';
import { recommendArchitecture } from '@/lib/intelligence/architecture';
import { checkCompliance } from '@/lib/compliance/engine';

const LANG_NAME: Record<ContentLanguage, string> = { he: 'Hebrew', es: 'Spanish', en: 'English' };

export function makeTextAI(): TextAI {
  if (!AI.apiKey) throw new AiNotConfiguredError();
  return new AnthropicTextAI(AI.apiKey, AI.model);
}

async function businessContext(ownerId: string, assetId: number | null) {
  if (!assetId) return { facts: 'אין נכס נבחר', memory: [] as string[], history: null as null | { spend: number; results: number } };
  await assertOwnsAsset(ownerId, assetId);
  const [asset] = await db.select().from(s.assets).where(eq(s.assets.id, assetId)).limit(1);
  const [brand] = await db.select().from(s.brandingProfiles).where(eq(s.brandingProfiles.assetId, assetId)).limit(1);
  const [page] = await db.select().from(s.facebookPages).where(eq(s.facebookPages.assetId, assetId)).limit(1);
  const memory = await db.select().from(s.marketingMemory).where(eq(s.marketingMemory.assetId, assetId)).orderBy(desc(s.marketingMemory.id)).limit(20);
  const since = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
  const [linkedAccount] = asset?.linkedAdAccountId
    ? await db.select().from(s.assets).where(and(eq(s.assets.type, 'ad_account'), eq(s.assets.metaId, asset.linkedAdAccountId))).limit(1)
    : asset?.type === 'ad_account' ? [asset] : [];
  let history: { spend: number; results: number } | null = null;
  if (linkedAccount) {
    const [h] = await db.select({ spend: sql<number>`coalesce(sum(spend),0)`, results: sql<number>`coalesce(sum(messages)+sum(leads),0)` }).from(s.analytics).where(and(eq(s.analytics.assetId, linkedAccount.id), eq(s.analytics.level, 'account'), eq(s.analytics.breakdownKey, ''), eq(s.analytics.isDemo, false), gte(s.analytics.date, since)));
    if (Number(h.results) > 0) history = { spend: Number(h.spend), results: Number(h.results) };
  }
  const facts = [`Asset: ${asset?.name} (${asset?.type})`, asset?.businessName ? `Business portfolio: ${asset.businessName}` : '', page?.category ? `Page category: ${page.category}` : '', page?.about ? `About: ${page.about}` : '', page?.website ? `Website: ${page.website}` : '', brand ? `Brand: ${brand.businessName}; industry ${brand.industry ?? '?'}; tone ${brand.tone ?? '?'}; facts ${JSON.stringify(brand.facts)}` : ''].filter(Boolean).join('\n');
  return { facts, memory: memory.map((m) => `[${m.kind}] ${m.subject}: ${m.insight}`), history };
}

async function adAccountFor(assetId: number) {
  const [a] = await db.select().from(s.assets).where(eq(s.assets.id, assetId)).limit(1);
  if (!a) return null;
  if (a.type === 'ad_account') return a;
  if (a.linkedAdAccountId) { const [acc] = await db.select().from(s.assets).where(and(eq(s.assets.type, 'ad_account'), eq(s.assets.metaId, a.linkedAdAccountId))).limit(1); return acc ?? null; }
  return null;
}

export async function director(ownerId: string, idea: string, assetId: number | null) {
  const ai = makeTextAI();
  const st = await getSettings(ownerId);
  const ctx = await businessContext(ownerId, assetId);
  const g = st.guardrails;
  const system = `You are the marketing director of a small business, planning Meta (Facebook/Instagram) advertising.
Write every human-readable field in Hebrew. Ad copy (headline, primaryText, cta) must be in the target audience's language.
Rules you must follow:
- Use only facts given below. Never invent business details, prices, reviews, results or offers. List anything missing in missingInformation.
- Never use sensitive attributes for targeting (health, religion, sexual orientation, ethnicity, politics, financial status) and never write copy that asserts the reader's personal attributes.
- Keep the daily budget within the user's limits: max daily ${g.dailyBudget || 'not set'} ${g.currency}, max per campaign ${g.maxCampaignBudget || 'not set'}.
- Ages 18-65 unless the business clearly needs otherwise; regulated topics need 18+.
- estimatedCostPerResult: your honest estimate in ${g.currency} per conversation/lead for this market; it will be replaced by real history when available.
- Explain your decisions in plain Hebrew for a non-expert in "explanation".`;
  const prompt = `The user's idea:\n"""${idea}"""\n\nKnown business facts:\n${ctx.facts}\n\nWhat worked before for this business only:\n${ctx.memory.join('\n') || 'No history yet.'}\n\nContent languages enabled: ${st.contentLanguages.map((l) => LANG_NAME[l]).join(', ')}.`;
  const ai_plan = await ai.generateJson({ system, prompt, schema: MarketingPlanSchema, effort: 'high' });

  const adjustments: string[] = [];
  let daily = ai_plan.budget.dailyBudget;
  const cap = Math.min(...[g.dailyBudget, g.maxCampaignBudget].filter((x) => x > 0));
  if (Number.isFinite(cap) && daily > cap) { adjustments.push(`התקציב היומי שה-AI הציע (${daily}) הוקטן ל-${cap} לפי ההגדרות.`); daily = cap; }
  if (!Number.isFinite(cap)) adjustments.push('לא הוגדרו תקרות תקציב – הקמפיין ייווצר מושהה ולא יופעל אוטומטית.');
  const cpr = ctx.history ? ctx.history.spend / ctx.history.results : ai_plan.estimatedCostPerResult;
  if (ctx.history) adjustments.push(`עלות לתוצאה לפי היסטוריה אמיתית של העסק: ${cpr.toFixed(2)} ${g.currency} (במקום הערכת ה-AI ${ai_plan.estimatedCostPerResult}).`);
  const architecture = recommendArchitecture({ dailyBudget: daily, expectedCostPerResult: cpr, costFromHistory: !!ctx.history, creativesAvailable: ai_plan.creatives.length, segmentsRequested: Math.max(1, ai_plan.geo.areas.length || ai_plan.geo.cities.length), objectives: 1 });
  const compliance = ai_plan.creatives.map((c, i) => { const r = checkCompliance({ text: c.primaryText, headline: c.headline, platform: 'ad', targeting: { ageMin: ai_plan.audience.ageMin, interests: ai_plan.audience.interests } }); return { creative: i, passed: r.passed, issues: r.issues.map((x) => `${x.title}: ${x.fix}`) }; });
  const ageMin = Math.max(18, ai_plan.audience.ageMin);
  if (ageMin !== ai_plan.audience.ageMin) adjustments.push('גיל מינימלי הועלה ל-18.');
  const plan: MarketingPlan = {
    understanding: ai_plan.understanding, business: ai_plan.business, offering: ai_plan.offering, objective: ai_plan.objective, conversionChannel: ai_plan.conversionChannel,
    audience: { ...ai_plan.audience, ageMin, ageMax: Math.min(65, ai_plan.audience.ageMax) }, geo: ai_plan.geo, creatives: ai_plan.creatives,
    structure: { campaigns: architecture.campaigns, adSetsPerCampaign: architecture.adSetsPerCampaign, adsPerAdSet: architecture.adsPerAdSet, budgetLevel: architecture.budgetLevel, rationale: architecture.reasons.join(' ') },
    budget: { dailyBudget: daily, currency: g.currency, rationale: ai_plan.budget.rationale }, risks: ai_plan.risks, manualSteps: [], explanation: ai_plan.explanation,
  };
  if (plan.conversionChannel === 'WHATSAPP') plan.manualSteps.push('ודא שמספר WhatsApp Business מחובר לדף (הגדרות הדף ← WhatsApp).');
  plan.manualSteps.push('ודא שקיים אמצעי תשלום פעיל בחשבון המודעות.');

  let draftId: number | null = null;
  const adAccount = assetId ? await adAccountFor(assetId) : null;
  if (adAccount) {
    const [row] = await db.insert(s.campaigns).values({ adAccountAssetId: adAccount.id, name: `AI: ${plan.offering}`.slice(0, 120), objective: plan.objective, requestedStatus: 'DRAFT', dailyBudget: daily, planJson: { plan, architecture, compliance, adjustments, pageAssetId: assetId, idea } }).returning();
    draftId = row.id;
  } else adjustments.push('לא נמצא חשבון מודעות משויך לנכס – התוכנית נשמרה לצפייה בלבד. שייך חשבון מודעות כדי להשיק.');
  await audit(ownerId, 'director.plan', { actor: ownerId, target: assetId ? `asset:${assetId}` : null, details: { idea, objective: plan.objective, daily, draftId } });
  return { plan, architecture, compliance, adjustments, missingInformation: ai_plan.missingInformation, draftId };
}

export async function launchPlan(ownerId: string, draftId: number, imageUrls: string[], link: string) {
  const [draft] = await db.select().from(s.campaigns).where(eq(s.campaigns.id, draftId)).limit(1);
  if (!draft) throw new Error('טיוטת הקמפיין לא נמצאה');
  await assertOwnsAsset(ownerId, draft.adAccountAssetId);
  const task = await enqueue(ownerId, { type: 'launch_plan', label: `השקת תוכנית: ${draft.name}`, assetId: draft.adAccountAssetId, dedupeKey: `launch:${draftId}`, payload: { campaignDraftId: draftId, imageUrls, link, approved: true }, requiredPermissions: ['ads_management'] });
  await audit(ownerId, 'director.launch', { actor: ownerId, target: `campaign:${draftId}`, details: { images: imageUrls.length } });
  return { taskId: task.id };
}

export async function branding(ownerId: string, assetId: number, input: { businessName: string; industry: string; description: string; audience: string; allowNameSuggestions: boolean }) {
  await assertOwnsAsset(ownerId, assetId);
  const ai = makeTextAI();
  const r = await ai.generateJson({
    system: 'You are a brand designer. Write all descriptions in Hebrew. Colors as hex codes. Fonts must be real fonts that support Hebrew (e.g. Heebo, Rubik, Assistant, Frank Ruhl Libre, Secular One). Create an identity that fits this specific industry, not a generic one. Use only the facts given.',
    prompt: `Business: ${input.businessName}\nIndustry: ${input.industry}\nDescription: ${input.description}\nAudience: ${input.audience}\n${input.allowNameSuggestions ? 'Also suggest 5 brand name options.' : 'Do not suggest new names: return an empty brandNameOptions list.'}`,
    schema: BrandingSchema,
  });
  const values = { assetId, businessName: input.businessName, industry: input.industry, tone: r.tone, palette: r.palette.filter((c) => /^#[0-9a-f]{6}$/i.test(c)), fonts: r.fonts, guidelines: JSON.stringify(r), facts: { description: input.description, audience: input.audience }, updatedAt: new Date().toISOString() };
  const [prev] = await db.select().from(s.brandingProfiles).where(eq(s.brandingProfiles.assetId, assetId)).limit(1);
  if (prev) await db.update(s.brandingProfiles).set(values).where(eq(s.brandingProfiles.id, prev.id));
  else await db.insert(s.brandingProfiles).values(values);
  await audit(ownerId, 'branding.generate', { actor: ownerId, target: `asset:${assetId}` });
  return r;
}

export async function getBranding(ownerId: string, assetId: number) {
  await assertOwnsAsset(ownerId, assetId);
  const [b] = await db.select().from(s.brandingProfiles).where(eq(s.brandingProfiles.assetId, assetId)).limit(1);
  return b ? { ...b, detail: b.guidelines ? JSON.parse(b.guidelines) : null } : null;
}

export async function contentPlan(ownerId: string, assetId: number, opts: { language: ContentLanguage; count: number; focus: string }) {
  await assertOwnsAsset(ownerId, assetId);
  const ai = makeTextAI();
  const ctx = await businessContext(ownerId, assetId);
  const r = await ai.generateJson({
    system: `You are a social media content strategist. Write posts in ${LANG_NAME[opts.language]}. Mix content types: brand, professional, educational, informative, product, service, community, and promotion only for promotions the facts mention. Never invent offers, prices, testimonials or facts. Natural, non-spammy tone; hashtags only when relevant (max 5). dayOffset spreads posts over 30 days.`,
    prompt: `Business facts:\n${ctx.facts}\n\nFocus: ${opts.focus || 'general'}\nNumber of posts: ${opts.count}`,
    schema: ContentPlanSchema,
  });
  let created = 0;
  for (const p of r.posts.slice(0, opts.count)) { await createContent(ownerId, { assetId, title: p.title, body: p.body, cta: p.cta, hashtags: p.hashtags, language: opts.language, contentType: p.contentType, source: 'ai' } as NewContent); created++; }
  await audit(ownerId, 'content.plan.generate', { actor: ownerId, target: `asset:${assetId}`, details: { count: created, language: opts.language } });
  return { created, ideas: r.posts.map((p) => ({ title: p.title, imageIdea: p.imageIdea, dayOffset: p.dayOffset })) };
}

export async function adCopy(language: ContentLanguage, brief: string, n = 4) {
  const ai = makeTextAI();
  const r = await ai.generateJson({ system: `Write Meta ad copy variants in ${LANG_NAME[language]}. Each variant tests a different angle. No personal-attribute phrasing ("Are you...?"), no guarantees, no invented facts. Primary text up to 300 characters, headline up to 40.`, prompt: `Brief: ${brief}\nVariants: ${n}`, schema: AdCopySchema, effort: 'low' });
  return r.variants.map((v) => ({ ...v, compliance: checkCompliance({ text: v.primaryText, headline: v.headline, platform: 'ad' }) }));
}
