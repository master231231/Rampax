import { describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext } from '../src/main/context';
import { MemoryCipher } from '../src/main/security/cipher';
import { AIServices } from '../src/main/services/ai-services';
import type { TextAI } from '../src/main/ai/provider';
import * as s from '../src/main/db/schema';

const fakePlan = {
  understanding: 'הבנה', business: 'מספרה', offering: 'תספורות', objective: 'OUTCOME_ENGAGEMENT', conversionChannel: 'WHATSAPP',
  audience: { description: 'תושבי האזור', ageMin: 16, ageMax: 70, interests: ['Hair care'], languages: ['es'] },
  geo: { country: 'Colombia', cities: ['Medellín'], areas: ['El Poblado', 'Laureles', 'Envigado', 'Sabaneta'], rationale: 'קרוב לעסק' },
  creatives: [
    { format: 'image', concept: 'א', headline: 'תספורת מקצועית', primaryText: 'Reserva tu cita por WhatsApp', cta: 'Enviar mensaje' },
    { format: 'image', concept: 'ב', headline: 'Resultados garantizados', primaryText: 'Resultados garantizados 100%', cta: 'Enviar mensaje' },
  ],
  estimatedCostPerResult: 1.5, budget: { dailyBudget: 500, currency: 'USD', rationale: 'r' },
  risks: [], missingInformation: ['מחירון'], explanation: 'הסבר',
};

describe('AI Marketing Director', () => {
  it('clamps budget and age, applies the architecture rules and flags compliance issues', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcc-'));
    const ctx = await createContext({ dbFile: join(dir, 'db.sqlite'), migrationsDir: 'drizzle', backupDir: join(dir, 'b'), cipher: new MemoryCipher() });
    await ctx.settings.update({ guardrails: { ...(await ctx.settings.get()).guardrails, dailyBudget: 30, maxCampaignBudget: 25 } });
    const conn = await ctx.db.insert(s.metaConnections).values({ userId: 1, fbUserId: '1', fbUserName: 'x' }).returning();
    await ctx.db.insert(s.assets).values({ connectionId: conn[0].id, type: 'ad_account', metaId: 'act_9', name: 'acc' });
    const [page] = await ctx.db.insert(s.assets).values({ connectionId: conn[0].id, type: 'facebook_page', metaId: 'p1', name: 'page', linkedAdAccountId: 'act_9' }).returning();

    let seenPrompt = '';
    const fake: TextAI = { name: 'fake', async generateJson(o) { seenPrompt = o.prompt; return fakePlan as never; } };
    const svc = new AIServices(ctx.db, ctx.settings, ctx.audit, ctx.content, async () => fake);
    const r = await svc.direct('להביא לקוחות במדיין דרך וואטסאפ', page.id);

    expect(r.plan.budget.dailyBudget).toBe(25);
    expect(r.plan.audience.ageMin).toBe(18);
    expect(r.plan.audience.ageMax).toBe(65);
    expect(r.architecture.adSetsPerCampaign).toBe(2); // ~116 results/week feeds 2 ad sets, not 4
    expect(r.architecture.warnings.join()).toContain('4');
    expect(r.compliance[1].passed).toBe(true);
    expect(r.compliance[1].issues.join()).toContain('טענות מוגזמות');
    expect(r.draftId).not.toBeNull();
    expect(seenPrompt).toContain('מדיין');
    await ctx.tasks.stop();
  });
});
