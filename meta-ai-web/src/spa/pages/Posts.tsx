import { useState } from 'react';
import { CalendarClock, ImagePlus, Pencil, Plus, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import type { ComplianceResult, ContentItemDto, ContentLanguage } from '@/lib/types';
import { call, useApi } from '../lib/api';
import { CONTENT_LABEL, CONTENT_TYPE_LABEL, dateTime, tone } from '../lib/format';
import { AssetPicker } from '../components/AssetPicker';
import { Badge, Button, ErrorBox, Field, Input, Modal, Notice, PageHeader, Select, Spinner, Table, Td, Textarea, Toggle, useAction } from '../components/ui';

const LANGS: Array<[ContentLanguage, string]> = [['he', 'עברית'], ['es', 'ספרדית'], ['en', 'אנגלית']];

export function ComplianceView({ r }: { r: ComplianceResult | null }) {
  if (!r) return null;
  if (r.issues.length === 0) return <Notice tone="good">לא נמצאו בעיות מדיניות בבדיקה האוטומטית.</Notice>;
  return (
    <div className="space-y-2">
      {r.issues.map((i) => (
        <div key={i.ruleId + i.reason} className={`rounded-lg border p-3 text-sm ${i.severity === 'block' ? 'border-bad/40 bg-bad/10' : 'border-warn/40 bg-warn/10'}`}>
          <div className="font-semibold">{i.severity === 'block' ? 'חוסם' : 'אזהרה'} · {i.title}</div>
          <div className="mt-1">{i.explanation}</div>
          <div className="mt-1 text-xs text-muted">נמצא: "{i.reason}" · תיקון מוצע: {i.fix}</div>
        </div>
      ))}
      {r.requiresHumanReview && <Notice tone="warn">נדרשת בדיקה אנושית לפני פרסום.</Notice>}
    </div>
  );
}

export default function Posts() {
  const [filterAsset, setFilterAsset] = useState<number | null>(null);
  const list = useApi('content.list', filterAsset ?? undefined);
  const status = useApi('app.status');
  const { busy, run } = useAction();
  const [edit, setEdit] = useState<Partial<ContentItemDto> & { open: boolean }>({ open: false });
  const [check, setCheck] = useState<ComplianceResult | null>(null);
  const [plan, setPlan] = useState({ open: false, assetId: null as number | null, language: 'he' as ContentLanguage, count: 30, focus: '' });
  const [sched, setSched] = useState<{ item: ContentItemDto | null; assetId: number | null; when: string; approved: boolean }>({ item: null, assetId: null, when: '', approved: false });
  const [err, setErr] = useState<string | null>(null);

  const save = () => run('save', async () => {
    if (edit.id) await call('content.update', edit.id, { title: edit.title, body: edit.body, cta: edit.cta ?? undefined, hashtags: edit.hashtags, assetId: edit.assetId ?? null });
    else await call('content.create', { assetId: edit.assetId ?? null, title: edit.title ?? '', body: edit.body ?? '', cta: edit.cta ?? undefined, hashtags: edit.hashtags ?? [], language: edit.language ?? 'he', contentType: edit.contentType ?? 'brand', mediaPath: edit.mediaPath ?? null });
    setEdit({ open: false }); setCheck(null); await list.reload();
  }, 'הפוסט נשמר');

  return (
    <div>
      <PageHeader title="יצירת פוסטים" subtitle="תוכן אורגני לפייסבוק ולאינסטגרם – כל פוסט עובר בדיקת מדיניות לפני פרסום"
        actions={<>
          <Button onClick={() => setPlan({ ...plan, open: true })} disabled={!status.data?.aiConfigured}><Sparkles className="h-4 w-4" />תוכנית 30 פוסטים (AI)</Button>
          <Button variant="primary" onClick={() => { setCheck(null); setEdit({ open: true, language: 'he', contentType: 'brand', hashtags: [] }); }}><Plus className="h-4 w-4" />פוסט חדש</Button>
        </>} />
      <div className="mb-3 max-w-xs"><AssetPicker value={filterAsset} onChange={(id) => setFilterAsset(id)} allowEmpty emptyLabel="כל הנכסים" types={['facebook_page', 'instagram_account']} /></div>
      <ErrorBox error={list.error} />
      {list.loading ? <Spinner /> : (
        <Table head={['כותרת', 'נכס', 'סוג', 'שפה', 'סטטוס', 'מתוזמן / פורסם', '']} empty={!list.data?.length}>
          {list.data?.map((c) => (
            <tr key={c.id}>
              <Td><div className="font-medium">{c.title}</div><div className="line-clamp-1 max-w-md text-xs text-muted">{c.body}</div>{c.error && <div className="text-xs text-bad">{c.error}</div>}</Td>
              <Td>{c.assetName ?? '—'}</Td>
              <Td>{CONTENT_TYPE_LABEL[c.contentType] ?? c.contentType}</Td>
              <Td>{c.language}</Td>
              <Td><Badge tone={tone.content(c.status)}>{CONTENT_LABEL[c.status]}</Badge></Td>
              <Td>{c.publishedAt ? dateTime(c.publishedAt) : dateTime(c.scheduledAt)}</Td>
              <Td className="whitespace-nowrap">
                <Button variant="ghost" title="עריכה" onClick={() => { setCheck(c.compliance); setEdit({ ...c, open: true }); }}><Pencil className="h-4 w-4" /></Button>
                {c.status !== 'PUBLISHED' && <Button variant="ghost" title="תזמון" onClick={() => setSched({ item: c, assetId: c.assetId, when: '', approved: false })}><CalendarClock className="h-4 w-4" /></Button>}
                <Button variant="ghost" title="מחיקה" onClick={() => { if (confirm('למחוק את הפוסט?')) void run('del' + c.id, async () => { await call('content.remove', c.id); await list.reload(); }); }}><Trash2 className="h-4 w-4" /></Button>
              </Td>
            </tr>
          ))}
        </Table>
      )}

      <Modal open={edit.open} title={edit.id ? 'עריכת פוסט' : 'פוסט חדש'} onClose={() => setEdit({ open: false })} wide>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="נכס"><AssetPicker value={edit.assetId ?? null} onChange={(id) => setEdit({ ...edit, assetId: id })} types={['facebook_page', 'instagram_account']} allowEmpty emptyLabel="ללא (טיוטה)" /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="שפה"><Select disabled={!!edit.id} value={edit.language} onChange={(e) => setEdit({ ...edit, language: e.target.value as ContentLanguage })}>{LANGS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
            <Field label="סוג"><Select disabled={!!edit.id} value={edit.contentType} onChange={(e) => setEdit({ ...edit, contentType: e.target.value })}>{Object.entries(CONTENT_TYPE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
          </div>
          <Field label="כותרת פנימית"><Input value={edit.title ?? ''} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></Field>
          <Field label="קריאה לפעולה"><Input value={edit.cta ?? ''} onChange={(e) => setEdit({ ...edit, cta: e.target.value })} /></Field>
          <div className="md:col-span-2"><Field label="טקסט הפוסט"><Textarea className="min-h-40" value={edit.body ?? ''} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></Field></div>
          <Field label="האשטגים (מופרדים ברווח)"><Input value={(edit.hashtags ?? []).join(' ')} onChange={(e) => setEdit({ ...edit, hashtags: e.target.value.split(/\s+/).filter(Boolean) })} /></Field>
          {!edit.id && <Field label="תמונה (קישור ציבורי https)" hint="הפרסום בדף משתמש בקישור תמונה ציבורי"><Input dir="ltr" placeholder="https://…/image.jpg" value={edit.mediaPath ?? ''} onChange={(e) => setEdit({ ...edit, mediaPath: e.target.value || null })} /></Field>}
        </div>
        <div className="mt-4"><ComplianceView r={check} /></div>
        <div className="mt-4 flex gap-2">
          <Button busy={busy === 'check'} disabled={!edit.body} onClick={() => run('check', async () => setCheck(await call('content.check', edit.body!, edit.title, 'facebook_post')))}><ShieldCheck className="h-4 w-4" />בדיקת מדיניות</Button>
          <Button variant="primary" busy={busy === 'save'} disabled={!edit.title || !edit.body} onClick={save}>שמירה</Button>
        </div>
      </Modal>

      <Modal open={plan.open} title="תוכנית תוכן ל-30 יום (AI)" onClose={() => setPlan({ ...plan, open: false })}>
        <div className="space-y-3">
          <Notice tone="info">הפוסטים נוצרים כטיוטות על בסיס פרטי העסק שבמעבדת המיתוג. ה-AI לא ממציא מבצעים, מחירים או המלצות.</Notice>
          <Field label="דף"><AssetPicker value={plan.assetId} onChange={(id) => setPlan({ ...plan, assetId: id })} types={['facebook_page', 'instagram_account']} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="שפה"><Select value={plan.language} onChange={(e) => setPlan({ ...plan, language: e.target.value as ContentLanguage })}>{LANGS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
            <Field label="כמות"><Input type="number" min={1} max={30} value={plan.count} onChange={(e) => setPlan({ ...plan, count: Math.min(30, Math.max(1, Number(e.target.value))) })} /></Field>
          </div>
          <Field label="מיקוד (לא חובה)"><Input value={plan.focus} onChange={(e) => setPlan({ ...plan, focus: e.target.value })} /></Field>
          <ErrorBox error={err} />
          <Button variant="primary" busy={busy === 'plan'} disabled={!plan.assetId} onClick={() => run('plan', async () => {
            setErr(null);
            try { const r = await call('ai.contentPlan', plan.assetId!, { language: plan.language, count: plan.count, focus: plan.focus }); setPlan({ ...plan, open: false }); await list.reload(); return r; } catch (e) { setErr((e as Error).message); throw e; }
          }, 'הטיוטות נוצרו')}><Sparkles className="h-4 w-4" />יצירה</Button>
        </div>
      </Modal>

      <Modal open={!!sched.item} title="תזמון פרסום" onClose={() => setSched({ ...sched, item: null })}>
        <div className="space-y-3">
          <Field label="יעד"><AssetPicker value={sched.assetId} onChange={(id) => setSched({ ...sched, assetId: id })} types={['facebook_page', 'instagram_account']} /></Field>
          <Field label="מועד" hint="10 דקות עד 29 יום קדימה – תזמון מקורי ב-Meta; מוקדם יותר – פרסום מהתור המקומי (האפליקציה צריכה להיות פתוחה)"><Input type="datetime-local" className="ltr" value={sched.when} onChange={(e) => setSched({ ...sched, when: e.target.value })} /></Field>
          <Toggle checked={sched.approved} onChange={(v) => setSched({ ...sched, approved: v })} label="אני מאשר את התוכן לפרסום" />
          <Button variant="primary" busy={busy === 'sched'} disabled={!sched.assetId || !sched.when} onClick={() => run('sched', async () => {
            const r = await call('content.schedule', sched.item!.id, sched.assetId!, new Date(sched.when).toISOString(), sched.approved);
            setSched({ ...sched, item: null }); await list.reload(); return r;
          }, 'נכנס לתור הפרסום')}>תזמון</Button>
        </div>
      </Modal>
    </div>
  );
}
