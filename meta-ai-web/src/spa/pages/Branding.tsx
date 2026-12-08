import { useEffect, useState } from 'react';
import { Palette } from 'lucide-react';
import { call, useApi } from '../lib/api';
import { AssetPicker } from '../components/AssetPicker';
import { Badge, Button, Card, Empty, Field, InDevelopment, Input, PageHeader, Textarea, Toggle, useAction } from '../components/ui';

interface BrandDetail { brandNameOptions: string[]; tone: string; palette: string[]; fonts: string[]; visualLanguage: string; logoConcept: string; profileImageConcept: string; coverImageConcept: string; postTemplateIdeas: string[]; guidelines: string }

export default function Branding() {
  const [assetId, setAssetId] = useState<number | null>(null);
  const [f, setF] = useState({ businessName: '', industry: '', description: '', audience: '', allowNameSuggestions: false });
  const [brand, setBrand] = useState<BrandDetail | null>(null);
  const { busy, run } = useAction();
  const status = useApi('app.status');

  useEffect(() => {
    if (!assetId) return;
    void call('ai.getBranding', assetId).then((b) => {
      const x = b as { businessName: string; industry: string; facts: Record<string, string>; detail: BrandDetail | null } | null;
      setBrand(x?.detail ?? null);
      if (x) setF((p) => ({ ...p, businessName: x.businessName, industry: x.industry ?? '', description: x.facts.description ?? '', audience: x.facts.audience ?? '' }));
    });
  }, [assetId]);

  return (
    <div>
      <PageHeader title="מעבדת מיתוג" subtitle="זהות גרפית ייחודית לכל עסק, לפי התחום והקהל" />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="פרטי העסק">
          <div className="space-y-3">
            <Field label="נכס"><AssetPicker value={assetId} onChange={(id) => setAssetId(id)} types={['facebook_page', 'instagram_account']} /></Field>
            <Field label="שם העסק"><Input value={f.businessName} onChange={(e) => setF({ ...f, businessName: e.target.value })} /></Field>
            <Field label="תחום"><Input value={f.industry} onChange={(e) => setF({ ...f, industry: e.target.value })} /></Field>
            <Field label="תיאור אמיתי של העסק"><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
            <Field label="קהל יעד"><Input value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value })} /></Field>
            <Toggle checked={f.allowNameSuggestions} onChange={(v) => setF({ ...f, allowNameSuggestions: v })} label="מאשר להציע שמות מותג חדשים" />
            <Button variant="primary" busy={busy === 'gen'} disabled={!assetId || !f.businessName || !status.data?.aiConfigured}
              onClick={() => run('gen', async () => setBrand((await call('ai.branding', assetId!, f)) as BrandDetail), 'המיתוג נוצר ונשמר')}>
              <Palette className="h-4 w-4" />יצירת זהות מותג
            </Button>
            {!status.data?.aiConfigured && <p className="text-xs text-warn">נדרש ספק AI מוגדר בהגדרות.</p>}
          </div>
        </Card>
        <div className="space-y-4 lg:col-span-2">
          {!brand ? <Empty title="עוד לא נוצר מיתוג לנכס הזה" /> : (
            <>
              <Card title="פלטת צבעים וטיפוגרפיה">
                <div className="flex flex-wrap gap-3">{brand.palette.map((c) => <div key={c} className="text-center"><div className="h-14 w-20 rounded-lg border border-line" style={{ background: c }} /><div className="ltr mt-1 text-xs">{c}</div></div>)}</div>
                <div className="mt-3 flex flex-wrap gap-2">{brand.fonts.map((x) => <Badge key={x}>{x}</Badge>)}</div>
                <p className="mt-3 text-sm"><b>טון:</b> {brand.tone}</p>
                <p className="mt-1 text-sm"><b>שפה גרפית:</b> {brand.visualLanguage}</p>
              </Card>
              <Card title="תבנית פוסט לדוגמה (מבוססת על הפלטה)">
                <div className="grid gap-3 md:grid-cols-3">
                  {brand.postTemplateIdeas.slice(0, 3).map((t, i) => (
                    <div key={t} className="flex aspect-square flex-col justify-end rounded-xl p-4 text-sm font-semibold" style={{ background: brand.palette[i % brand.palette.length], color: brand.palette[(i + 1) % brand.palette.length], fontFamily: brand.fonts[0] }}>{t}</div>
                  ))}
                </div>
              </Card>
              <Card title="קונספטים">
                <dl className="space-y-2 text-sm">
                  <div><dt className="text-muted">לוגו</dt><dd>{brand.logoConcept}</dd></div>
                  <div><dt className="text-muted">תמונת פרופיל</dt><dd>{brand.profileImageConcept}</dd></div>
                  <div><dt className="text-muted">תמונת קאבר</dt><dd>{brand.coverImageConcept}</dd></div>
                  {brand.brandNameOptions.length > 0 && <div><dt className="text-muted">הצעות שם</dt><dd>{brand.brandNameOptions.join(' · ')}</dd></div>}
                  <div><dt className="text-muted">הנחיות</dt><dd className="whitespace-pre-wrap">{brand.guidelines}</dd></div>
                </dl>
              </Card>
            </>
          )}
          <InDevelopment feature="הפקת קבצי לוגו, פרופיל וקאבר" plan={['חיבור לספק יצירת תמונות (מסך יצירת תמונות)', 'בקרת איכות: רזולוציה, חדות, קריאות, מידות', 'שמירת קבצים וקובצי מקור בספריית המדיה']} />
        </div>
      </div>
    </div>
  );
}
