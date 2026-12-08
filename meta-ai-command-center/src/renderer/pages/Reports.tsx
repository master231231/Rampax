import { useState } from 'react';
import { Download } from 'lucide-react';
import { useApi } from '../lib/api';
import { money, num } from '../lib/format';
import { Bars, LineSeries } from '../components/charts';
import { AssetPicker } from '../components/AssetPicker';
import { Button, Card, Empty, PageHeader, Select, Table, Td } from '../components/ui';

function downloadCsv(name: string, rows: Array<Record<string, unknown>>) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = '﻿' + [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

export default function Reports() {
  const [period, setPeriod] = useState<'day' | 'week' | 'month'>('day');
  const [assetId, setAssetId] = useState<number | null>(null);
  const series = useApi('analytics.series', period);
  const regions = useApi('analytics.regions', assetId ?? undefined);
  const ads = useApi('analytics.ads', assetId ?? undefined);
  const s = (series.data ?? []).map((r) => ({ ...r, cpm: Number(r.messages) ? Number(r.spend) / Number(r.messages) : null }));

  return (
    <div>
      <PageHeader title="דוחות" subtitle="נתונים שסונכרנו מ-Meta Insights בלבד" actions={<>
        <Select value={period} onChange={(e) => setPeriod(e.target.value as typeof period)}><option value="day">יומי</option><option value="week">שבועי</option><option value="month">חודשי</option></Select>
        <Button onClick={() => downloadCsv(`report-${period}.csv`, series.data ?? [])}><Download className="h-4 w-4" />CSV</Button>
      </>} />
      {!s.length ? <Empty title="אין עדיין נתוני ביצועים">משוך ביצועים במנהל הקמפיינים כדי לראות דוחות.</Empty> : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="הוצאה"><LineSeries data={s} x="bucket" series={[{ key: 'spend', label: 'הוצאה' }]} format={(v) => money(v)} /></Card>
          <Card title="הודעות ולידים"><LineSeries data={s} x="bucket" series={[{ key: 'messages', label: 'הודעות', slot: 1 }, { key: 'leads', label: 'לידים', slot: 2 }]} format={num} /></Card>
          <Card title="עלות להודעה"><LineSeries data={s} x="bucket" series={[{ key: 'cpm', label: 'עלות להודעה' }]} format={(v) => money(v)} /></Card>
          <Card title="קליקים"><Bars data={s} x="bucket" series={[{ key: 'clicks', label: 'קליקים' }]} format={num} /></Card>
        </div>
      )}
      <div className="my-4 max-w-xs"><AssetPicker value={assetId} onChange={(id) => setAssetId(id)} types={['ad_account']} allowEmpty emptyLabel="כל חשבונות המודעות" /></div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="ביצועים לפי אזור" actions={<Button variant="ghost" onClick={() => downloadCsv('regions.csv', regions.data ?? [])}><Download className="h-4 w-4" /></Button>}>
          <Table head={['אזור', 'הוצאה', 'הודעות', 'לידים', 'עלות להודעה']} empty={!regions.data?.length}>
            {regions.data?.map((r) => <tr key={String(r.region)}><Td>{r.region}</Td><Td>{money(Number(r.spend))}</Td><Td>{num(Number(r.messages))}</Td><Td>{num(Number(r.leads))}</Td><Td>{Number(r.messages) ? money(Number(r.spend) / Number(r.messages)) : '—'}</Td></tr>)}
          </Table>
        </Card>
        <Card title="ביצועים לפי מודעה" actions={<Button variant="ghost" onClick={() => downloadCsv('ads.csv', ads.data ?? [])}><Download className="h-4 w-4" /></Button>}>
          <Table head={['מודעה', 'הוצאה', 'חשיפות', 'קליקים', 'הודעות']} empty={!ads.data?.length}>
            {ads.data?.map((r) => <tr key={String(r.id)}><Td>{r.name}</Td><Td>{money(Number(r.spend))}</Td><Td>{num(Number(r.impressions))}</Td><Td>{num(Number(r.clicks))}</Td><Td>{num(Number(r.messages))}</Td></tr>)}
          </Table>
        </Card>
      </div>
    </div>
  );
}
