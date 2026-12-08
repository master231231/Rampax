import { useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { call, useApi } from '../lib/api';
import { dateTime, num } from '../lib/format';
import { AssetPicker } from '../components/AssetPicker';
import { Badge, Button, Card, Field, Input, Notice, PageHeader, Select, Table, Td, Toggle, useAction } from '../components/ui';

export default function Audience() {
  const [acct, setAcct] = useState<number | null>(null);
  const [q, setQ] = useState({ loc: '', int: '' });
  const [locs, setLocs] = useState<Awaited<ReturnType<typeof call<'campaigns.searchLocations'>>>>([]);
  const [ints, setInts] = useState<Awaited<ReturnType<typeof call<'campaigns.searchInterests'>>>>([]);
  const [page, setPage] = useState<number | null>(null);
  const leads = useApi('leads.list', page ?? undefined);
  const memory = useApi('memory.list', page ?? 0);
  const [lead, setLead] = useState({ channel: 'whatsapp', quality: 'unknown' as 'qualified' | 'unqualified' | 'unknown', note: '', converted: false });
  const { busy, run } = useAction();

  return (
    <div>
      <PageHeader title="צמיחת קהל" subtitle="קהלים אמיתיים בלבד – מחקר מיקומים ותחומי עניין מ-Meta, מעקב לידים ואיכותם" />
      <Notice tone="info">אין לייקים מזויפים, אין פעילות מלאכותית ואין פילוח לפי מאפיינים רגישים. צמיחה מגיעה מתוכן טוב ומודעות ממומנות לקהל רלוונטי.</Notice>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="מחקר מיקוד (Targeting Search)">
          <Field label="חשבון מודעות"><AssetPicker value={acct} onChange={(id) => setAcct(id)} types={['ad_account']} /></Field>
          <div className="mt-3 flex gap-2"><Input placeholder="עיר / אזור" value={q.loc} onChange={(e) => setQ({ ...q, loc: e.target.value })} />
            <Button disabled={!acct || q.loc.length < 2} busy={busy === 'loc'} onClick={() => run('loc', async () => setLocs(await call('campaigns.searchLocations', acct!, q.loc)))}><Search className="h-4 w-4" /></Button></div>
          <ul className="mt-2 space-y-1 text-sm">{locs.map((l) => <li key={l.key}>{l.name} <span className="text-muted">· {l.type} · {l.region} {l.country_code}</span></li>)}</ul>
          <div className="mt-4 flex gap-2"><Input placeholder="תחום עניין" value={q.int} onChange={(e) => setQ({ ...q, int: e.target.value })} />
            <Button disabled={!acct || q.int.length < 2} busy={busy === 'int'} onClick={() => run('int', async () => setInts(await call('campaigns.searchInterests', acct!, q.int)))}><Search className="h-4 w-4" /></Button></div>
          <ul className="mt-2 space-y-1 text-sm">{ints.map((i) => (
            <li key={i.id} className={i.sensitive ? 'text-bad' : ''}>{i.name} <span className="text-muted">· {i.audience_size_lower_bound ? `${num(i.audience_size_lower_bound)}–${num(i.audience_size_upper_bound)}` : 'גודל לא ידוע'}</span>
              {i.sensitive && <Badge tone="bad">רגיש – חסום לשימוש</Badge>}</li>))}</ul>
          <p className="mt-2 text-xs text-muted">גדלי הקהל הם הערכות של Meta – המערכת לא ממציאה נתוני קהל.</p>
        </Card>
        <Card title="רישום ליד (איכות לידים)">
          <div className="space-y-3">
            <Field label="דף"><AssetPicker value={page} onChange={(id) => setPage(id)} types={['facebook_page', 'instagram_account', 'whatsapp_account']} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="ערוץ"><Select value={lead.channel} onChange={(e) => setLead({ ...lead, channel: e.target.value })}><option value="whatsapp">WhatsApp</option><option value="messenger">Messenger</option><option value="instagram">Instagram</option><option value="form">טופס</option><option value="phone">טלפון</option></Select></Field>
              <Field label="איכות"><Select value={lead.quality} onChange={(e) => setLead({ ...lead, quality: e.target.value as typeof lead.quality })}><option value="qualified">איכותי</option><option value="unqualified">לא רלוונטי</option><option value="unknown">לא ידוע</option></Select></Field>
            </div>
            <Field label="הערה"><Input value={lead.note} onChange={(e) => setLead({ ...lead, note: e.target.value })} /></Field>
            <Toggle checked={lead.converted} onChange={(v) => setLead({ ...lead, converted: v })} label="הפך ללקוח" />
            <Button variant="primary" disabled={!page} busy={busy === 'lead'} onClick={() => run('lead', async () => { await call('leads.add', { assetId: page!, channel: lead.channel, quality: lead.quality, note: lead.note || undefined, converted: lead.converted }); await leads.reload(); }, 'הליד נשמר')}><Plus className="h-4 w-4" />שמירה</Button>
          </div>
        </Card>
      </div>
      <Card title="לידים" className="mt-4">
        <Table head={['תאריך', 'ערוץ', 'איכות', 'הומר', 'הערה']} empty={!leads.data?.length}>
          {leads.data?.map((l) => <tr key={l.id}><Td>{dateTime(l.receivedAt)}</Td><Td>{l.channel}</Td><Td><Badge tone={l.quality === 'qualified' ? 'good' : l.quality === 'unqualified' ? 'bad' : 'muted'}>{l.quality}</Badge></Td><Td>{l.converted ? 'כן' : 'לא'}</Td><Td>{l.note ?? ''}</Td></tr>)}
        </Table>
      </Card>
      {page && <Card title="זיכרון שיווקי של הנכס" className="mt-4">
        {memory.data?.length ? <ul className="space-y-1 text-sm">{memory.data.map((m) => <li key={m.id}><Badge>{m.kind}</Badge> {m.subject}: {m.insight}</li>)}</ul> : <p className="text-sm text-muted">אין עדיין תובנות שנלמדו מנתונים אמיתיים.</p>}
      </Card>}
    </div>
  );
}
