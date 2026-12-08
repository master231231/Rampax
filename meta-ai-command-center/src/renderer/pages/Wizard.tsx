import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import type { AppSettings, AutomationMode, ContentLanguage } from '@shared/types';
import { call, useApi } from '../lib/api';
import { Button, Card, Field, Input, Notice, Spinner, Toggle, useAction } from '../components/ui';
import { GuardrailsForm, MODE_INFO, toPatch } from './Settings';

const STEPS = ['ברוכים הבאים', 'Meta App', 'בינה מלאכותית', 'שפות ותחומים', 'מצב אוטומציה', 'כללי תקציב', 'סיום'];
const LANGS: Array<[ContentLanguage, string]> = [['he', 'עברית'], ['es', 'ספרדית'], ['en', 'אנגלית']];

export default function Wizard({ onDone }: { onDone: (s: AppSettings) => void }) {
  const remote = useApi('settings.get');
  const status = useApi('app.status');
  const [s, setS] = useState<AppSettings | null>(null);
  const [step, setStep] = useState(0);
  const [aiKey, setAiKey] = useState('');
  const [cats, setCats] = useState('');
  const { busy, run } = useAction();
  useEffect(() => { if (remote.data) { setS(remote.data); setCats(remote.data.businessCategories.join(', ')); } }, [remote.data]);
  if (!s) return <Spinner />;

  const finish = () => run('done', async () => {
    if (aiKey) await call('settings.setSecret', 'anthropic_api_key', aiKey);
    const r = await call('settings.update', { ...toPatch(s), businessCategories: cats.split(',').map((x) => x.trim()).filter(Boolean), setupCompleted: true });
    onDone(r);
  }, 'ההגדרה הראשונית הושלמה');

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="mb-1 text-2xl font-bold">הגדרה ראשונית</h1>
      <p className="mb-4 text-sm text-muted">שלב {step + 1} מתוך {STEPS.length}: {STEPS[step]}</p>
      <div className="mb-4 flex gap-1">{STEPS.map((x, i) => <div key={x} className={`h-1.5 flex-1 rounded ${i <= step ? 'bg-accent' : 'bg-surface-2'}`} />)}</div>
      <Card>
        {step === 0 && <div className="space-y-3 text-sm">
          <p>META AI COMMAND CENTER מנהל עד 50 נכסי Meta – דפים, חשבונות מודעות, Instagram ו-WhatsApp – דרך ממשקי Meta הרשמיים בלבד.</p>
          <ul className="list-disc space-y-1 pe-5 text-muted">
            <li>התחברות רק דרך Facebook Login הרשמי. סיסמאות לא נשמרות ולא נעשה שימוש בעוגיות או באוטומציית דפדפן.</li>
            <li>טוקנים וסודות נשמרים מוצפנים בהצפנת מערכת ההפעלה.</li>
            <li>כל קמפיין נוצר מושהה. הוצאה כספית רק בגבולות שתגדיר.</li>
            <li>כל פעולה נרשמת, ואפשר לעצור את האוטומציה בכל רגע.</li>
          </ul>
          {status.data && !status.data.encryptionAvailable && <Notice tone="warn">הצפנת מערכת ההפעלה לא זמינה במחשב הזה – לא ניתן יהיה לשמור טוקנים עד שתהיה זמינה.</Notice>}
        </div>}
        {step === 1 && <div className="space-y-3">
          <Notice tone="info">צור אפליקציה ב-developers.facebook.com (סוג Business), הוסף את Facebook Login, והוסף ל-Valid OAuth Redirect URIs את: <span className="ltr font-mono">http://localhost:{s.meta.loopbackPort}/oauth/callback</span></Notice>
          <Field label="App ID"><Input className="ltr" value={s.meta.appId} onChange={(e) => setS({ ...s, meta: { ...s.meta, appId: e.target.value.trim() } })} /></Field>
          <Button variant="ghost" onClick={() => void call('app.openExternal', 'https://developers.facebook.com/apps/')}>פתיחת Meta for Developers</Button>
          <p className="text-xs text-muted">אפשר לדלג ולהשלים מאוחר יותר בהגדרות.</p>
        </div>}
        {step === 2 && <div className="space-y-3">
          <Field label="Anthropic API Key" hint="נשמר מוצפן. ללא מפתח – תכונות ה-AI יהיו כבויות, השאר עובד."><Input type="password" className="ltr" value={aiKey} onChange={(e) => setAiKey(e.target.value)} /></Field>
          <Field label="מודל"><Input className="ltr" value={s.ai.textModel} onChange={(e) => setS({ ...s, ai: { ...s.ai, textModel: e.target.value.trim() } })} /></Field>
        </div>}
        {step === 3 && <div className="space-y-3">
          <Field label="שפות תוכן"><div className="flex gap-4">{LANGS.map(([k, l]) => <Toggle key={k} label={l} checked={s.contentLanguages.includes(k)} onChange={(v) => { const n = v ? [...s.contentLanguages, k] : s.contentLanguages.filter((x) => x !== k); if (n.length) setS({ ...s, contentLanguages: n }); }} />)}</div></Field>
          <Field label="תחומי עסקים (מופרדים בפסיק)"><Input value={cats} onChange={(e) => setCats(e.target.value)} /></Field>
          <Field label="פוסטים בשבוע לכל דף"><Input type="number" min={0} max={50} value={s.publishingFrequencyPerWeek} onChange={(e) => setS({ ...s, publishingFrequencyPerWeek: Number(e.target.value) })} /></Field>
        </div>}
        {step === 4 && <div className="space-y-2">{(Object.keys(MODE_INFO) as AutomationMode[]).map((m) => (
          <label key={m} className={`block cursor-pointer rounded-lg border p-3 ${s.automationMode === m ? 'border-accent bg-accent/10' : 'border-line'}`}>
            <input type="radio" className="me-2" checked={s.automationMode === m} onChange={() => setS({ ...s, automationMode: m })} /><b>{m}</b>
            <div className="text-sm text-muted">{MODE_INFO[m]}</div>
          </label>
        ))}</div>}
        {step === 5 && <GuardrailsForm s={s} set={setS} />}
        {step === 6 && <div className="space-y-2 text-sm">
          <p>הכל מוכן. השלב הבא: <b>חיבור חשבונות</b> – התחברות ל-Facebook ובחירת הנכסים לניהול.</p>
          <p className="text-muted">אפשר לשנות כל הגדרה בהמשך במסך ההגדרות.</p>
        </div>}
        <div className="mt-6 flex justify-between">
          <Button variant="ghost" disabled={step === 0} onClick={() => setStep(step - 1)}><ArrowRight className="h-4 w-4" />הקודם</Button>
          {step < STEPS.length - 1
            ? <Button variant="primary" onClick={() => setStep(step + 1)}>הבא<ArrowLeft className="h-4 w-4" /></Button>
            : <Button variant="primary" busy={busy === 'done'} onClick={finish}><Check className="h-4 w-4" />סיום</Button>}
        </div>
      </Card>
    </div>
  );
}
