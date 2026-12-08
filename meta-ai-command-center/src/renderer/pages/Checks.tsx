import { useState } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import type { HealthReport } from '@shared/types';
import { call, useApi } from '../lib/api';
import { ASSET_LABEL, HEALTH_LABEL, dateTime, tone } from '../lib/format';
import { useAssets } from '../components/AssetPicker';
import { Badge, Button, Card, Notice, PageHeader, Table, Td, Textarea, useAction } from '../components/ui';
import { ComplianceView } from './Posts';

export default function Checks() {
  const assets = useAssets();
  const verif = useApi('verification.list');
  const [report, setReport] = useState<HealthReport | null>(null);
  const [text, setText] = useState('');
  const [comp, setComp] = useState<Awaited<ReturnType<typeof call<'content.check'>>> | null>(null);
  const { busy, run } = useAction();
  const reportAsset = assets.list.find((a) => a.id === report?.assetId);

  return (
    <div>
      <PageHeader title="בדיקות ואימות" subtitle="מוכנות הנכסים, אימותים ובדיקת מדיניות תוכן" actions={
        <Button busy={busy === 'all'} disabled={!assets.list.length} onClick={() => run('all', async () => { const n = await call('assets.healthBulk', assets.list.map((a) => a.id)); return n; }, 'בדיקות נכנסו לתור – התוצאות יתעדכנו')}><RefreshCw className="h-4 w-4" />בדיקת כל הנכסים</Button>} />
      <Notice tone="info">בדיקה ש-Meta לא מאפשרת לאמת דרך API מסומנת "לא ניתן לאימות" – לעולם לא "תקין" – ולא נספרת בציון המוכנות.</Notice>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="נכסים">
          <Table head={['נכס', 'סוג', 'בריאות', 'מוכנות', '']} empty={!assets.list.length}>
            {assets.list.map((a) => (
              <tr key={a.id}><Td>{a.name}</Td><Td>{ASSET_LABEL[a.type]}</Td><Td><Badge tone={tone.health(a.healthStatus)}>{HEALTH_LABEL[a.healthStatus]}</Badge></Td><Td>{a.readinessScore}%</Td>
                <Td><Button variant="ghost" busy={busy === 'h' + a.id} onClick={() => run('h' + a.id, async () => { setReport(await call('assets.health', a.id)); await assets.reload(); })}><ShieldCheck className="h-4 w-4" />בדיקה</Button></Td></tr>
            ))}
          </Table>
        </Card>
        <Card title={report ? `דוח: ${reportAsset?.name ?? report.assetId} · ${dateTime(report.checkedAt)}` : 'דוח בדיקה'}>
          {!report ? <p className="text-sm text-muted">בחר נכס לבדיקה.</p> : (
            <div className="space-y-2">
              <div className="flex gap-2"><Badge tone={tone.health(report.overall)}>{HEALTH_LABEL[report.overall]}</Badge><Badge tone="accent">מוכנות {report.readinessScore}%</Badge></div>
              {report.items.map((i) => (
                <div key={i.key} className="flex items-start justify-between gap-2 rounded-lg border border-line p-2 text-sm">
                  <div><div className="font-medium">{i.label}</div><div className="text-xs text-muted">{i.detail}</div></div>
                  <Badge tone={tone.health(i.status)}>{HEALTH_LABEL[i.status]}</Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card title="אימותים ופעולות ידניות נדרשות">
          {!verif.data?.length ? <p className="text-sm text-muted">אין בקשות אימות פתוחות. אימות עסק ומסמכים מתבצע רק ב-Meta Business Suite – המערכת לא מגישה מסמכים ולא עוקפת אימות.</p> : (
            <ul className="space-y-2 text-sm">{verif.data.map((v) => <li key={v.id} className="rounded-lg border border-line p-2"><b>{v.assetName}</b> · {v.kind} · <Badge>{v.status}</Badge><ul className="mt-1 list-disc pe-5 text-xs text-muted">{v.requiredActions.map((r) => <li key={r}>{r}</li>)}</ul></li>)}</ul>
          )}
        </Card>
        <Card title="בדיקת מדיניות לטקסט">
          <Textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="הדבק טקסט של פוסט או מודעה" />
          <Button className="mt-2" busy={busy === 'c'} disabled={!text} onClick={() => run('c', async () => setComp(await call('content.check', text, undefined, 'ad')))}>בדיקה</Button>
          <div className="mt-3"><ComplianceView r={comp} /></div>
          <p className="mt-2 text-xs text-muted">בדיקה מקדימה בלבד – ההחלטה הסופית היא של Meta.</p>
        </Card>
      </div>
    </div>
  );
}
