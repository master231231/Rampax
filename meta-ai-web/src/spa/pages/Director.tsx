import { useState } from 'react';
import { Link } from '../router';
import { Bot, ImagePlus, Rocket, Sparkles } from 'lucide-react';
import type { DirectorResponse } from '@/lib/api-types';
import { call, useApi } from '../lib/api';
import { OBJECTIVE_LABEL, money } from '../lib/format';
import { AssetPicker } from '../components/AssetPicker';
import { Badge, Button, Card, ErrorBox, Field, Input, Notice, PageHeader, Textarea, useAction } from '../components/ui';

const EXAMPLE = 'אני רוצה להביא יותר לקוחות לעסק שלי באזור מדיין. תכין קמפיין שמטרתו לקבל פניות בוואטסאפ, עם תמונות מקצועיות וטקסטים משכנעים.';

export default function Director() {
  const status = useApi('app.status');
  const [idea, setIdea] = useState('');
  const [assetId, setAssetId] = useState<number | null>(null);
  const [res, setRes] = useState<DirectorResponse | null>(null);
  const [images, setImages] = useState<string[]>([]);
  const [imgUrl, setImgUrl] = useState('');
  const [link, setLink] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const { busy, run } = useAction();

  return (
    <div>
      <PageHeader title="AI Marketing Director" subtitle="כתוב רעיון בשפה חופשית – ה-AI בונה תוכנית מלאה ומסביר כל החלטה" />
      {status.data && !status.data.aiConfigured && <div className="mb-4"><Notice tone="warn">לא הוגדר ספק AI. <Link className="underline" to="/settings">הגדרות ← ספקי AI</Link></Notice></div>}
      <Card>
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="הרעיון שלך"><Textarea className="min-h-32 md:col-span-2" value={idea} placeholder={EXAMPLE} onChange={(e) => setIdea(e.target.value)} /></Field>
          <div className="space-y-3 md:col-span-2">
            <Field label="הדף העסקי (מקור המידע והחשבון המשויך)" hint="המידע העסקי והיסטוריית הביצועים נלקחים רק מהנכס הזה"><AssetPicker value={assetId} onChange={(id) => setAssetId(id)} types={['facebook_page', 'ad_account']} /></Field>
            <div className="flex gap-2">
              <Button variant="primary" busy={busy === 'plan'} disabled={idea.trim().length < 5}
                onClick={() => run('plan', async () => { setErr(null); try { setRes(await call('ai.director', idea, assetId)); } catch (e) { setErr((e as Error).message); } })}>
                <Sparkles className="h-4 w-4" />בניית תוכנית
              </Button>
              <Button variant="ghost" onClick={() => setIdea(EXAMPLE)}>דוגמה</Button>
            </div>
          </div>
        </div>
      </Card>
      <div className="mt-4"><ErrorBox error={err} /></div>

      {res && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Card title={<span className="flex items-center gap-2"><Bot className="h-4 w-4" />הבנת הרעיון</span>} className="lg:col-span-2">
            <p className="text-sm">{res.plan.understanding}</p>
            <p className="mt-2 text-sm text-muted">{res.plan.explanation}</p>
            {res.missingInformation.length > 0 && <div className="mt-3"><Notice tone="warn">מידע חסר שכדאי להשלים: {res.missingInformation.join(' · ')}</Notice></div>}
            {res.adjustments.map((a) => <div key={a} className="mt-2"><Notice tone="info">{a}</Notice></div>)}
          </Card>
          <Card title="עסק, מוצר ומטרה">
            <dl className="grid grid-cols-3 gap-y-2 text-sm">
              <dt className="text-muted">עסק</dt><dd className="col-span-2">{res.plan.business}</dd>
              <dt className="text-muted">מוצר/שירות</dt><dd className="col-span-2">{res.plan.offering}</dd>
              <dt className="text-muted">מטרה</dt><dd className="col-span-2">{OBJECTIVE_LABEL[res.plan.objective] ?? res.plan.objective}</dd>
              <dt className="text-muted">ערוץ המרה</dt><dd className="col-span-2">{res.plan.conversionChannel}</dd>
              <dt className="text-muted">תקציב יומי</dt><dd className="col-span-2">{money(res.plan.budget.dailyBudget, res.plan.budget.currency)} – {res.plan.budget.rationale}</dd>
            </dl>
          </Card>
          <Card title="קהל ואזורים">
            <p className="text-sm">{res.plan.audience.description}</p>
            <p className="mt-1 text-sm text-muted">גילאים {res.plan.audience.ageMin}–{res.plan.audience.ageMax} · שפות: {res.plan.audience.languages.join(', ')}</p>
            <div className="mt-2 flex flex-wrap gap-1">{res.plan.audience.interests.map((i) => <Badge key={i}>{i}</Badge>)}</div>
            <p className="mt-3 text-sm"><b>{res.plan.geo.country}</b> · {[...res.plan.geo.cities, ...res.plan.geo.areas].join(' · ')}</p>
            <p className="text-xs text-muted">{res.plan.geo.rationale}</p>
          </Card>
          <Card title="מבנה הקמפיין (Campaign Architecture Intelligence)">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-surface-2 p-3"><div className="text-2xl font-bold">{res.architecture.campaigns}</div><div className="text-xs text-muted">קמפיינים</div></div>
              <div className="rounded-lg bg-surface-2 p-3"><div className="text-2xl font-bold">{res.architecture.adSetsPerCampaign}</div><div className="text-xs text-muted">קבוצות מודעות</div></div>
              <div className="rounded-lg bg-surface-2 p-3"><div className="text-2xl font-bold">{res.architecture.adsPerAdSet}</div><div className="text-xs text-muted">מודעות לקבוצה</div></div>
            </div>
            <ul className="mt-3 list-disc space-y-1 pe-5 text-sm">{res.architecture.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
            {res.architecture.warnings.map((w) => <div key={w} className="mt-2"><Notice tone="warn">{w}</Notice></div>)}
          </Card>
          <Card title="קריאייטיבים ובדיקת מדיניות">
            <div className="space-y-3">
              {res.plan.creatives.map((c, i) => {
                const comp = res.compliance[i];
                return (
                  <div key={i} className="rounded-lg border border-line p-3 text-sm">
                    <div className="flex items-center justify-between"><b>{c.headline}</b><Badge tone={!comp?.passed ? 'bad' : comp.issues.length ? 'warn' : 'good'}>{!comp?.passed ? 'נחסם' : comp.issues.length ? 'אזהרות' : 'עבר'}</Badge></div>
                    <p className="mt-1">{c.primaryText}</p>
                    <p className="mt-1 text-xs text-muted">{c.format} · {c.concept} · CTA: {c.cta}</p>
                    {comp?.issues.map((x) => <p key={x} className="mt-1 text-xs text-warn">{x}</p>)}
                  </div>
                );
              })}
            </div>
          </Card>
          <Card title="סיכונים וצעדים ידניים" className="lg:col-span-2">
            <ul className="list-disc space-y-1 pe-5 text-sm">{res.plan.risks.map((r) => <li key={r}>{r}</li>)}</ul>
            <ul className="mt-2 list-disc space-y-1 pe-5 text-sm text-warn">{res.plan.manualSteps.map((r) => <li key={r}>{r}</li>)}</ul>
          </Card>
          <Card title="השקה" className="lg:col-span-2">
            {res.draftId == null ? <Notice tone="warn">לא נמצא חשבון מודעות משויך – לא ניתן להשיק. שייך חשבון מודעות לדף ב-Meta Business Suite ורענן נכסים.</Notice> : (
              <div className="space-y-3">
                <p className="text-sm text-muted">ההשקה יוצרת ב-Meta את הקמפיין, קבוצות המודעות, הקריאייטיבים והמודעות – הכל במצב <b>מושהה</b>. הפעלה (הוצאה כספית) עוברת את כללי התקציב והאישור שהגדרת.</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Input className="ltr max-w-sm" placeholder="קישור תמונה ציבורי https://…" value={imgUrl} onChange={(e) => setImgUrl(e.target.value)} />
                  <Button disabled={!/^https:\/\//i.test(imgUrl)} onClick={() => { setImages((x) => [...x, imgUrl.trim()]); setImgUrl(''); }}><ImagePlus className="h-4 w-4" />הוספת תמונה ({images.length})</Button>
                  <Input className="ltr max-w-sm" placeholder="קישור יעד (לא חובה לוואטסאפ)" value={link} onChange={(e) => setLink(e.target.value)} />
                </div>
                {images.length > 0 && <div className="flex flex-wrap gap-2">{images.map((u, i) => <span key={i} className="ltr flex items-center gap-1 rounded bg-surface-2 px-2 py-1 text-xs"><img src={u} className="h-5 w-5 rounded object-cover" alt="" />…{u.slice(-24)}<button className="text-bad" onClick={() => setImages((x) => x.filter((_, j) => j !== i))}>×</button></span>)}</div>}
                {images.length === 0 && <Notice tone="warn">בלי תמונה Meta עלולה לדחות את הקריאייטיב. הוסף קישורי תמונות ציבוריים (https).</Notice>}
                <Button variant="primary" busy={busy === 'launch'} disabled={res.compliance.some((c) => !c.passed)}
                  onClick={() => run('launch', async () => { await call('ai.launchPlan', res.draftId!, images, link); }, 'ההשקה נכנסה לתור המשימות – עקוב במסך האוטומציה')}>
                  <Rocket className="h-4 w-4" />אישור והשקה (מושהה)
                </Button>
                {res.compliance.some((c) => !c.passed) && <p className="text-sm text-bad">יש קריאייטיב שנחסם בבדיקת המדיניות – תקן את הרעיון ובנה תוכנית מחדש.</p>}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
