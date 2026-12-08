import { useEffect, useState } from 'react';
import { Database, KeyRound, Save } from 'lucide-react';
import type { AppSettings, AutomationMode, ContentLanguage } from '@shared/types';
import { call, useApi } from '../lib/api';
import { Badge, Button, Card, ErrorBox, Field, Input, Notice, PageHeader, Select, Spinner, Toggle, useAction } from '../components/ui';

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
  const secrets = useApi('settings.secretStatus');
  const backups = useApi('security.listBackups');
  const status = useApi('app.status');
  const [s, setS] = useState<AppSettings | null>(null);
  const [key, setKey] = useState({ anthropic_api_key: '', image_api_key: '', relay_client_key: '' });
  const { busy, run } = useAction();
  useEffect(() => { if (remote.data) setS(remote.data); }, [remote.data]);
  if (!s) return <><ErrorBox error={remote.error} /><Spinner /></>;

  const save = () => run('save', async () => { const r = await call('settings.update', toPatch(s)); setS(r); onSaved(r); }, 'ההגדרות נשמרו');
  const secret = (name: keyof typeof key, label: string) => (
    <Field label={label} hint={secrets.data?.[name] ? <Badge tone="good">שמור מוצפן</Badge> : <Badge>לא הוגדר</Badge>}>
      <div className="flex gap-2">
        <Input type="password" className="ltr" autoComplete="off" value={key[name]} onChange={(e) => setKey({ ...key, [name]: e.target.value })} />
        <Button busy={busy === name} disabled={!key[name]} onClick={() => run(name, async () => { await call('settings.setSecret', name, key[name]); setKey({ ...key, [name]: '' }); await secrets.reload(); await status.reload(); }, 'נשמר ב-Secure Storage')}>שמירה</Button>
        {secrets.data?.[name] && <Button variant="ghost" onClick={() => run(name + 'd', async () => { await call('settings.setSecret', name, ''); await secrets.reload(); }, 'נמחק')}>מחיקה</Button>}
      </div>
    </Field>
  );

  return (
    <div>
      <PageHeader title="הגדרות" actions={<Button variant="primary" busy={busy === 'save'} onClick={save}><Save className="h-4 w-4" />שמירה</Button>} />
      {status.data && !status.data.encryptionAvailable && <div className="mb-4"><Notice tone="warn">הצפנת מערכת ההפעלה לא זמינה – לא ניתן לשמור טוקנים וסודות. המערכת מסרבת לשמור אותם בטקסט גלוי.</Notice></div>}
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
            <Field label="App ID" hint="מזהה האפליקציה שלך ב-developers.facebook.com. App Secret לעולם לא נשמר באפליקציה."><Input className="ltr" value={s.meta.appId} onChange={(e) => setS({ ...s, meta: { ...s.meta, appId: e.target.value.trim() } })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="גרסת Graph API"><Input className="ltr" value={s.meta.graphVersion} onChange={(e) => setS({ ...s, meta: { ...s.meta, graphVersion: e.target.value.trim() } })} /></Field>
              <Field label="Login Config ID (לא חובה)"><Input className="ltr" value={s.meta.loginConfigId} onChange={(e) => setS({ ...s, meta: { ...s.meta, loginConfigId: e.target.value.trim() } })} /></Field>
            </div>
            <Field label="החלפת קוד לטוקן" hint={s.meta.exchangeMode === 'pkce' ? 'PKCE ישירות מהמחשב – טוקן קצר-מועד (כשעה-שעתיים), נדרש חיבור מחדש' : 'דרך שרת האימות שלך שמחזיק את ה-App Secret – טוקן ארוך-מועד (~60 יום)'}>
              <Select value={s.meta.exchangeMode} onChange={(e) => setS({ ...s, meta: { ...s.meta, exchangeMode: e.target.value as 'pkce' | 'relay' } })}><option value="pkce">PKCE (ללא שרת)</option><option value="relay">שרת אימות (Auth Relay)</option></Select>
            </Field>
            {s.meta.exchangeMode === 'relay' && <>
              <Field label="כתובת שרת האימות"><Input className="ltr" placeholder="https://" value={s.meta.relayUrl} onChange={(e) => setS({ ...s, meta: { ...s.meta, relayUrl: e.target.value.trim() } })} /></Field>
              {secret('relay_client_key', 'מפתח לקוח לשרת האימות')}
            </>}
            <Field label="פורט Redirect מקומי" hint={`http://localhost:${s.meta.loopbackPort}/oauth/callback – יש להוסיף ב-Valid OAuth Redirect URIs`}><Input type="number" value={s.meta.loopbackPort} onChange={(e) => setS({ ...s, meta: { ...s.meta, loopbackPort: Number(e.target.value) } })} /></Field>
          </div>
        </Card>
        <Card title={<span className="flex items-center gap-2"><KeyRound className="h-4 w-4" />ספקי AI</span>}>
          <div className="space-y-3">
            <Field label="ספק טקסט"><Select value={s.ai.textProvider} onChange={(e) => setS({ ...s, ai: { ...s.ai, textProvider: e.target.value as 'anthropic' | 'none' } })}><option value="anthropic">Anthropic Claude</option><option value="none">ללא</option></Select></Field>
            <Field label="מודל"><Input className="ltr" value={s.ai.textModel} onChange={(e) => setS({ ...s, ai: { ...s.ai, textModel: e.target.value.trim() } })} /></Field>
            {secret('anthropic_api_key', 'Anthropic API Key')}
            <Field label="ספק תמונות" hint="מנוע התמונות עדיין בפיתוח"><Select value={s.ai.imageProvider} onChange={(e) => setS({ ...s, ai: { ...s.ai, imageProvider: e.target.value as 'none' | 'openai_compatible' } })}><option value="none">ללא</option><option value="openai_compatible">תואם OpenAI Images</option></Select></Field>
            {s.ai.imageProvider !== 'none' && <><Field label="Endpoint"><Input className="ltr" value={s.ai.imageEndpoint} onChange={(e) => setS({ ...s, ai: { ...s.ai, imageEndpoint: e.target.value } })} /></Field>{secret('image_api_key', 'מפתח ספק תמונות')}</>}
          </div>
        </Card>
        <Card title={<span className="flex items-center gap-2"><Database className="h-4 w-4" />גיבוי ושחזור</span>}>
          <div className="space-y-3">
            <Toggle checked={s.security.autoBackup} onChange={(v) => setS({ ...s, security: { ...s.security, autoBackup: v } })} label="גיבוי אוטומטי יומי (כשהאוטומציה פועלת)" />
            <Field label="מספר גיבויים לשמירה"><Input type="number" min={1} max={100} value={s.security.backupKeep} onChange={(e) => setS({ ...s, security: { ...s.security, backupKeep: Number(e.target.value) } })} /></Field>
            <Button busy={busy === 'bk'} onClick={() => run('bk', async () => { const f = await call('security.backup'); await backups.reload(); return f; }, 'הגיבוי נוצר')}>גיבוי עכשיו</Button>
            <ul className="max-h-40 space-y-1 overflow-auto text-sm">{backups.data?.map((b) => (
              <li key={b} className="flex items-center justify-between"><span className="ltr text-xs">{b}</span>
                <Button variant="ghost" onClick={() => { if (confirm('שחזור יחליף את מסד הנתונים הנוכחי ויפעיל מחדש את האפליקציה. להמשיך?')) void run('rs', () => call('security.restore', b)); }}>שחזור</Button></li>
            ))}</ul>
            <p className="text-xs text-muted">נתונים: <span className="ltr">{status.data?.dataDir}</span> · גרסה {status.data?.version}</p>
          </div>
        </Card>
        <Card title="כללי תקציב (Guardrails)" className="lg:col-span-2"><GuardrailsForm s={s} set={setS} /></Card>
      </div>
    </div>
  );
}
