import { useState } from 'react';
import { Calculator, FlaskConical, Pause, Play, Plus, RefreshCw } from 'lucide-react';
import type { ArchitectureDto, VariantInput } from '@/lib/api-types';
import { call, useApi } from '../lib/api';
import { OBJECTIVE_LABEL, dateTime, money } from '../lib/format';
import { AssetPicker } from '../components/AssetPicker';
import { Badge, Button, Card, Field, Input, Modal, Notice, PageHeader, Select, Spinner, Table, Td, Toggle, useAction } from '../components/ui';

const SPECIAL = [['HOUSING', 'דיור'], ['EMPLOYMENT', 'תעסוקה'], ['CREDIT', 'אשראי'], ['FINANCIAL_PRODUCTS_SERVICES', 'מוצרים פיננסיים'], ['ISSUES_ELECTIONS_POLITICS', 'פוליטיקה ובחירות']] as const;
const emptyVariant = (id: string): VariantInput => ({ id, name: id, impressions: 0, clicks: 0, results: 0, spend: 0 });

export default function Campaigns() {
  const list = useApi('campaigns.list');
  const { busy, run } = useAction();
  const [acct, setAcct] = useState<number | null>(null);
  const [create, setCreate] = useState({ open: false, name: '', objective: 'OUTCOME_ENGAGEMENT', special: [] as string[], dailyBudget: '' });
  const [arch, setArch] = useState({ dailyBudget: 30, expectedCostPerResult: 2, creativesAvailable: 3, segmentsRequested: 1, objectives: 1 });
  const [archRes, setArchRes] = useState<ArchitectureDto | null>(null);
  const [ab, setAb] = useState<[VariantInput, VariantInput]>([emptyVariant('A'), emptyVariant('B')]);
  const [abRes, setAbRes] = useState<Awaited<ReturnType<typeof call<'campaigns.compare'>>> | null>(null);

  return (
    <div>
      <PageHeader title="מנהל קמפיינים" subtitle="קמפיינים נוצרים תמיד מושהים. הפעלה = הוצאה כספית, ולכן עוברת את כללי התקציב והאישור." />
      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-64"><Field label="חשבון מודעות"><AssetPicker value={acct} onChange={(id) => setAcct(id)} types={['ad_account']} /></Field></div>
          <Button disabled={!acct} busy={busy === 'sync'} onClick={() => run('sync', async () => { const n = await call('campaigns.sync', acct!); await list.reload(); return n; }, 'הקמפיינים סונכרנו מ-Meta')}><RefreshCw className="h-4 w-4" />סנכרון קמפיינים</Button>
          <Button disabled={!acct} busy={busy === 'ins'} onClick={() => run('ins', () => call('campaigns.syncInsights', acct!), 'נתוני הביצועים עודכנו')}><RefreshCw className="h-4 w-4" />משיכת ביצועים</Button>
          <Button variant="primary" disabled={!acct} onClick={() => setCreate({ ...create, open: true })}><Plus className="h-4 w-4" />קמפיין חדש (מושהה)</Button>
        </div>
      </Card>
      {list.loading ? <Spinner /> : (
        <Table head={['שם', 'מטרה', 'סטטוס מבוקש', 'סטטוס ב-Meta', 'תקציב יומי', 'סנכרון אחרון', '']} empty={!list.data?.length}>
          {list.data?.map((c) => (
            <tr key={c.id}>
              <Td><div className="font-medium">{c.name}</div><div className="ltr text-xs text-muted">{c.metaId ?? 'לא נוצר ב-Meta'}</div></Td>
              <Td>{OBJECTIVE_LABEL[c.objective] ?? c.objective}</Td>
              <Td><Badge tone={c.requestedStatus === 'ACTIVE' ? 'good' : 'muted'}>{c.requestedStatus}</Badge></Td>
              <Td><Badge tone={c.effectiveStatus === 'ACTIVE' ? 'good' : c.effectiveStatus?.includes('DISAPPROVED') ? 'bad' : 'info'}>{c.effectiveStatus ?? '—'}</Badge></Td>
              <Td>{c.dailyBudget != null ? money(c.dailyBudget) : '—'}</Td>
              <Td>{dateTime(c.lastSyncedAt)}</Td>
              <Td className="whitespace-nowrap">
                {c.requestedStatus === 'ACTIVE'
                  ? <Button variant="ghost" busy={busy === 'p' + c.id} onClick={() => run('p' + c.id, async () => { const r = await call('campaigns.setStatus', c.id, 'PAUSED'); await list.reload(); return r; }, 'הקמפיין הושהה')}><Pause className="h-4 w-4" />השהיה</Button>
                  : <Button variant="ghost" busy={busy === 'a' + c.id} disabled={!c.metaId} onClick={() => run('a' + c.id, async () => {
                    const r = await call('campaigns.setStatus', c.id, 'ACTIVE'); await list.reload();
                    if (!r.applied) alert(r.reason); return r;
                  })}><Play className="h-4 w-4" />הפעלה</Button>}
              </Td>
            </tr>
          ))}
        </Table>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title={<span className="flex items-center gap-2"><Calculator className="h-4 w-4" />מחשבון מבנה קמפיין</span>}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="תקציב יומי"><Input type="number" value={arch.dailyBudget} onChange={(e) => setArch({ ...arch, dailyBudget: Number(e.target.value) })} /></Field>
            <Field label="עלות צפויה לתוצאה"><Input type="number" step="0.1" value={arch.expectedCostPerResult} onChange={(e) => setArch({ ...arch, expectedCostPerResult: Number(e.target.value) })} /></Field>
            <Field label="קריאייטיבים זמינים"><Input type="number" value={arch.creativesAvailable} onChange={(e) => setArch({ ...arch, creativesAvailable: Number(e.target.value) })} /></Field>
            <Field label="קהלים/אזורים מבוקשים"><Input type="number" value={arch.segmentsRequested} onChange={(e) => setArch({ ...arch, segmentsRequested: Number(e.target.value) })} /></Field>
          </div>
          <Button className="mt-3" busy={busy === 'arch'} onClick={() => run('arch', async () => setArchRes(await call('campaigns.architecture', arch)))}>חישוב</Button>
          {archRes && <div className="mt-3 space-y-2 text-sm">
            <p><b>{archRes.campaigns}</b> קמפיין · <b>{archRes.adSetsPerCampaign}</b> קבוצות מודעות · <b>{archRes.adsPerAdSet}</b> מודעות לקבוצה · תקציב ברמת {archRes.budgetLevel === 'campaign' ? 'קמפיין' : 'קבוצה'} · ~{Math.round(archRes.weeklyResultsExpected)} תוצאות בשבוע</p>
            <ul className="list-disc pe-5">{archRes.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
            {archRes.warnings.map((w) => <Notice key={w} tone="warn">{w}</Notice>)}
          </div>}
        </Card>
        <Card title={<span className="flex items-center gap-2"><FlaskConical className="h-4 w-4" />השוואת קריאייטיבים (מובהקות סטטיסטית)</span>}>
          {ab.map((v, i) => (
            <div key={i} className="mb-2 grid grid-cols-5 gap-2">
              <Input value={v.name} onChange={(e) => setAb((x) => { const n = [...x] as typeof x; n[i] = { ...v, name: e.target.value }; return n; })} />
              {(['impressions', 'clicks', 'results', 'spend'] as const).map((k) => (
                <Input key={k} type="number" placeholder={k} title={{ impressions: 'חשיפות', clicks: 'קליקים', results: 'תוצאות', spend: 'הוצאה' }[k]} value={v[k] || ''}
                  onChange={(e) => setAb((x) => { const n = [...x] as typeof x; n[i] = { ...v, [k]: Number(e.target.value) }; return n; })} />
              ))}
            </div>
          ))}
          <p className="text-xs text-muted">עמודות: שם · חשיפות · קליקים · תוצאות · הוצאה</p>
          <Button className="mt-2" busy={busy === 'ab'} onClick={() => run('ab', async () => setAbRes(await call('campaigns.compare', ab[0], ab[1])))}>השוואה</Button>
          {abRes && <div className="mt-3 space-y-2">{abRes.map((r) => (
            <div key={r.metric} className="rounded-lg border border-line p-2 text-sm"><b>{r.metric}</b> · <Badge tone={r.winner ? 'good' : 'muted'}>{r.winner ? `מנצח: ${r.winner}` : r.status}</Badge>
              <div className="text-xs text-muted">{r.explanation}{r.pValue != null && ` (p=${r.pValue.toFixed(4)})`}</div></div>
          ))}</div>}
        </Card>
      </div>

      <Modal open={create.open} title="קמפיין חדש" onClose={() => setCreate({ ...create, open: false })}>
        <div className="space-y-3">
          <Field label="שם"><Input value={create.name} onChange={(e) => setCreate({ ...create, name: e.target.value })} /></Field>
          <Field label="מטרה"><Select value={create.objective} onChange={(e) => setCreate({ ...create, objective: e.target.value })}>{Object.entries(OBJECTIVE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
          <Field label="קטגוריה מיוחדת" hint="חובה לסמן אם הקמפיין בתחום – Meta מגבילה בהם פילוח">
            <div className="flex flex-wrap gap-3">{SPECIAL.map(([k, l]) => <Toggle key={k} label={l} checked={create.special.includes(k)} onChange={(v) => setCreate({ ...create, special: v ? [...create.special, k] : create.special.filter((x) => x !== k) })} />)}</div>
          </Field>
          <Field label="תקציב יומי ברמת קמפיין (לא חובה)"><Input type="number" value={create.dailyBudget} onChange={(e) => setCreate({ ...create, dailyBudget: e.target.value })} /></Field>
          <Button variant="primary" busy={busy === 'create'} disabled={!create.name} onClick={() => run('create', async () => {
            await call('campaigns.create', { adAccountAssetId: acct!, name: create.name, objective: create.objective, specialAdCategories: create.special, dailyBudget: create.dailyBudget ? Number(create.dailyBudget) : undefined });
            setCreate({ ...create, open: false, name: '' }); await list.reload();
          }, 'הקמפיין נוצר ב-Meta במצב מושהה')}>יצירה ב-Meta</Button>
        </div>
      </Modal>
    </div>
  );
}
