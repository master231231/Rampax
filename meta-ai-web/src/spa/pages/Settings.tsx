import { useEffect, useState } from 'react';
import { Database, KeyRound, Save } from 'lucide-react';
import type { AppSettings, AutomationMode, ContentLanguage } from '@/lib/types';
import { call, useApi } from '../lib/api';
import { Button, Card, ErrorBox, Field, Input, Notice, PageHeader, Select, Spinner, Toggle, useAction } from '../components/ui';

export const MODE_INFO: Record<AutomationMode, string> = {
  MANUAL: 'ידני – המערכת מכינה, אתה מאשר כל פעולה',
  ASSISTED: 'בסיוע – פעולות שגרתיות אוטומטיות, הוצאה כספית ופרסום דורשים אישור',
  AUTOPILOT: 'טייס אוטומטי – פועל בגבולות כללי התקציב; כל חריגה נעצרת לאישור',
};
const LANGS: Array<[ContentLanguage, string]> = [['he', 'עברית'], ['es', 'ספרדית'], ['en', 'אנגלית']];

/** Removes the fields the main process does not accept in a patch. */
export function toPatch(s: AppSettings) {
  const { uiLanguage: _ui, ...rest } = s;
  return rest;
}

export function GuardrailsForm({ s, set }: { s: AppSettings; set: (s: AppSettings) => void }) {
  const g = s.guardrails;
  const n = (k: keyof typeof g, label: string, hint?: string) => (
    <Field label={label} hint={hint}><Input type="number" min={0} value={g[k] as number} onChange={(e) => set({ ...s, guardrails: { ...g, [k]: Number(e.target.value) } })} /></Field>
  );
  return (
    <div className="grid gap-3 md:grid-cols-3">
      {n('dailyBudget', 'תקציב יומי כולל')}{n('monthlyBudget', 'תקציב חודשי כולל')}{n('maxCampaignBudget', 'תקציב מקסימלי לקמפיין')}
      {n('targetCostPerMessage', 'יעד עלות להודעה')}{n('maxCostPerLead', 'עלות מקסימלית לליד')}{n('stopIfCostPerResultAbove', 'עצירה אם עלות לתוצאה מעל')}
      {n('maxBudgetChangePct', 'שינוי תקציב מקסימלי (%)')}{n('minHoursBetweenChanges', 'מינימום שעות בין שינויים', 'מגן על שלב הלמידה')}{n('checkIntervalMinutes', 'תדירות בדיקה (דקות)')}
      <Field label="מטבע"><Input className="ltr" maxLength={3} value={g.currency} onChange={(e) => set({ ...s, guardrails: { ...g, currency: e.target.value.toUpperCase() } })} /></Field>
      <div className="flex flex-col gap-2 md:col-span-2">
        <Toggle checked={g.requireApprovalForNewSpend} onChange={(v) => set({ ...s, guardrails: { ...g, requireApprovalForNewSpend: v } })} label="אישור ידני לכל הוצאה כספית חדשה" />
        <Toggle checked={g.requireApprovalForPublishing} onChange={(v) => set({ ...s, guardrails: { ...g, requireApprovalForPublishing: v } })} label="אישור ידני לכל פרסום" />
      </div>
    </div>
  );
}

export default function Settings({ onSaved }: { onSaved: (s: AppSettings) => void }) {
  const remote = useApi('settings.get');
  const status = useApi('app.status');
  const [s, setS] = useState<AppSettings | null>(null);
  const { busy, run } = useAction();
  useEffect(() => { if (remote.data) setS(remote.data); }, [remote.data]);
  if (!s) return <><ErrorBox error={remote.error} /><Spinner /></>;

  const save = () => run('save', async () => { const r = await call('settings.update', toPatch(s)); setS(r); onSaved(r); }, 'ההגדרות נשמרו');

  return (
    <div>
      <PageHeader title="הגדרות" actions={<Button variant="primary" busy={busy === 'save'} onClick={save}><Save className="h-4 w-4" />שמירה</Button>} />
      {status.data && !status.data.encryptionAvailable && <div className="mb-4"><Notice tone="warn">מפתח ההצפנה (TOKEN_ENCRYPTION_KEY) לא מוגדר בשרת – לא ניתן לשמור טוקנים של Meta. יש להגדיר אותו במשתני הסביבה ב-Vercel.</Notice></div>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="כללי">
          <div className="space-y-3">
            <Field label="ערכת צבעים"><Select value={s.theme} onChange={(e) => setS({ ...s, theme: e.target.value as AppSettings['theme'] })}><option value="dark">כהה</option><option value="light">בהיר</option></Select></Field>
            <Field label="שפות תוכן"><div className="flex gap-4">{LANGS.map(([k, l]) => <Toggle key={k} label={l} checked={s.contentLanguages.includes(k)} onChange={(v) => { const n = v ? [...s.contentLanguages, k] : s.contentLanguages.filter((x) => x !== k); if (n.length) setS({ ...s, contentLanguages: n }); }} />)}</div></Field>
            <Field label="פוסטים בשבוע לכל דף"><Input type="number" min={0} max={50} value={s.publishingFrequencyPerWeek} onChange={(e) => setS({ ...s, publishingFrequencyPerWeek: Number(e.target.value) })} /></Field>
            <Field label="מצב אוטומציה" hint={MODE_INFO[s.automationMode]}><Select value={s.automationMode} onChange={(e) => setS({ ...s, automationMode: e.target.value as AutomationMode })}>{Object.keys(MODE_INFO).map((m) => <option key={m}>{m}</option>)}</Select></Field>
            <Toggle checked={s.demoData} onChange={(v) => setS({ ...s, demoData: v })} label="נתוני הדגמה בלוח הבקרה (מסומנים בבירור, לא נשמרים)" />
          </div>
        </Card>
        <Card title="Meta App">
          <div className="space-y-3">
            <Notice tone={status.data?.metaConfigured ? 'good' : 'warn'}>
              {status.data?.metaConfigured ? 'אפליקציית Meta מוגדרת בשרת ומשרתת את כל המשתמשים.' : 'App ID ו-App Secret מוגדרים במשתני הסביבה בשרת (META_APP_ID, META_APP_SECRET).'}
            </Notice>
            <div className="grid grid-cols-2 gap-3">
              <Field label="גרסת Graph API"><Input className="ltr" value={s.meta.graphVersion} onChange={(e) => setS({ ...s, meta: { ...s.meta, graphVersion: e.target.value.trim() } })} /></Field>
              <Field label="Login Config ID (לא חובה)"><Input className="ltr" value={s.meta.loginConfigId} onChange={(e) => setS({ ...s, meta: { ...s.meta, loginConfigId: e.target.value.trim() } })} /></Field>
            </div>
            <p className="text-xs text-muted">החיבור מתבצע בתהליך OAuth מאובטח (client חסוי, בדיקת state), והטוקנים נשמרים מוצפנים במסד הנתונים.</p>
          </div>
        </Card>
        <Card title={<span className="flex items-center gap-2"><KeyRound className="h-4 w-4" />ספקי AI</span>}>
          <div className="space-y-3">
            <Notice tone={status.data?.aiConfigured ? 'good' : 'info'}>
              {status.data?.aiConfigured ? 'מפתח Anthropic מוגדר בשרת – תכונות ה-AI פעילות.' : 'מפתח Anthropic מוגדר בשרת (ANTHROPIC_API_KEY). ללא מפתח תכונות ה-AI כבויות.'}
            </Notice>
            <Field label="ספק טקסט"><Select value={s.ai.textProvider} onChange={(e) => setS({ ...s, ai: { ...s.ai, textProvider: e.target.value as 'anthropic' | 'none' } })}><option value="anthropic">Anthropic Claude</option><option value="none">ללא</option></Select></Field>
            <Field label="מודל (נקבע בשרת)"><Input className="ltr" disabled value={s.ai.textModel} /></Field>
            <p className="text-xs text-muted">יצירת תמונות עדיין בפיתוח; בשלב זה משתמשים בקישורי תמונות ציבוריים.</p>
          </div>
        </Card>
        <Card title={<span className="flex items-center gap-2"><Database className="h-4 w-4" />גיבוי ונתונים</span>}>
          <div className="space-y-3">
            <Notice tone="good">מסד הנתונים מתארח ב-Supabase עם גיבוי אוטומטי (Point-in-Time Recovery). אין צורך בגיבוי ידני.</Notice>
            <p className="text-xs text-muted">אחסון: <span className="ltr">Supabase Postgres</span> · גרסה: אתר</p>
          </div>
        </Card>
        <Card title="כללי תקציב (Guardrails)" className="lg:col-span-2"><GuardrailsForm s={s} set={setS} /></Card>
      </div>
    </div>
  );
}
