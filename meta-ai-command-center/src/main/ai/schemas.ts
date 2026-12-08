// Output schemas for the AI. Structured outputs guarantee the shape; business rules are applied after.
import { z } from 'zod/v4';

export const MarketingPlanSchema = z.object({
  understanding: z.string(),
  business: z.string(),
  offering: z.string(),
  objective: z.enum(['OUTCOME_ENGAGEMENT', 'OUTCOME_LEADS', 'OUTCOME_TRAFFIC', 'OUTCOME_SALES', 'OUTCOME_AWARENESS']),
  conversionChannel: z.enum(['WHATSAPP', 'MESSENGER', 'INSTAGRAM_DIRECT', 'LEAD_FORM', 'WEBSITE']),
  audience: z.object({
    description: z.string(),
    ageMin: z.number().int(),
    ageMax: z.number().int(),
    interests: z.array(z.string()),
    languages: z.array(z.string()),
  }),
  geo: z.object({ country: z.string(), cities: z.array(z.string()), areas: z.array(z.string()), rationale: z.string() }),
  creatives: z.array(z.object({
    format: z.enum(['image', 'video', 'carousel']),
    concept: z.string(),
    headline: z.string(),
    primaryText: z.string(),
    cta: z.string(),
  })),
  estimatedCostPerResult: z.number(),
  budget: z.object({ dailyBudget: z.number(), currency: z.string(), rationale: z.string() }),
  risks: z.array(z.string()),
  missingInformation: z.array(z.string()),
  explanation: z.string(),
});
export type MarketingPlanAI = z.infer<typeof MarketingPlanSchema>;

export const ContentPlanSchema = z.object({
  posts: z.array(z.object({
    title: z.string(),
    body: z.string(),
    cta: z.string(),
    hashtags: z.array(z.string()),
    contentType: z.enum(['brand', 'professional', 'educational', 'informative', 'product', 'service', 'community', 'promotion']),
    imageIdea: z.string(),
    dayOffset: z.number().int(),
  })),
});
export type ContentPlanAI = z.infer<typeof ContentPlanSchema>;

export const BrandingSchema = z.object({
  brandNameOptions: z.array(z.string()),
  tone: z.string(),
  palette: z.array(z.string()),
  fonts: z.array(z.string()),
  visualLanguage: z.string(),
  logoConcept: z.string(),
  profileImageConcept: z.string(),
  coverImageConcept: z.string(),
  postTemplateIdeas: z.array(z.string()),
  guidelines: z.string(),
});
export type BrandingAI = z.infer<typeof BrandingSchema>;

export const AdCopySchema = z.object({
  variants: z.array(z.object({ headline: z.string(), primaryText: z.string(), cta: z.string(), angle: z.string() })),
});
