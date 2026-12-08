import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { HeartPulse, Trash2 } from 'lucide-react';
import { ASSET_TYPES, type AssetDto, type AssetType } from '@shared/types';
import { call, useApi } from '../lib/api';
import { ASSET_LABEL, HEALTH_LABEL, dateTime, tone } from '../lib/format';
import { Badge, Button, Card, Empty, ErrorBox, Input, Modal, PageHeader, Select, Spinner, Table, Td, useAction } from '../components/ui';

type SortKey = 'name' | 'type' | 'readinessScore' | 'connectedAt';

export default function Assets() {
  const { data, error, loading, reload } = useApi('assets.list');
  const [q, setQ] = useState('');
  const [type, setType] = useState<AssetType | ''>('');
  const [health, setHealth] = useState('');
  const [sort, setSort] = useState<SortKey>('name');
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [detail, setDetail] = useState<AssetDto | null>(null);
  const report = useApi('assets.healthLatest', detail?.id ?? 1);
  const { busy, run } = useAction();

  const rows = useMemo(() => (data ?? [])
    .filter((a) => (!type || a.type === type) && (!health || a.healthStatus === health) && (!q || `${a.name} ${a.metaId} ${a.businessName ?? ''}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (sort === 'readinessScore' ? b.readinessScore - a.readinessScore : String(a[sort]).localeCompare(String(b[sort]), 'he'))), [data, q, type, health, sort]);

  if (loading && !data) return <Spinner />;
  const all = rows.length > 0 && rows.every((r) => sel.has(r.id));

  return (
    <div>
      <PageHeader title="חשבונות ונכסים" subtitle={`${data?.length ?? 0} מתוך יעד ניהול של 50 נכסים`}
        actions={<Link to="/connect"><Button variant="primary">הוספת נכסים</Button></Link>} />
      <ErrorBox error={error} />
      <Card className="mb-4">
        <div className="grid gap-2 md:grid-cols-5">
          <Input placeholder="חיפוש לפי שם, מזהה או עסק" value={q} onChange={(e) => setQ(e.target.value)} className="md:col-span-2" />
          <Select value={type} onChange={(e) => setType(e.target.value as AssetType)}><option value="">כל הסוגים</option>{ASSET_TYPES.filter((t) => t !== 'facebook_user').map((t) => <option key={t} value={t}>{ASSET_LABEL[t]}</option>)}</Select>
          <Select value={health} onChange={(e) => setHealth(e.target.value)}><option value="">כל מצבי התקינות</option>{Object.entries(HEALTH_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          <Select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}><option value="name">מיון: שם</option><option value="type">מיון: סוג</option><option value="readinessScore">מיון: ציון מוכנות</option><option value="connectedAt">מיון: תאריך חיבור</option></Select>
        </div>
        {sel.size > 0 && (
          <div className="mt-3 flex items-center gap-2 border-t border-line pt-3 text-sm">
            <span>{sel.size} נבחרו</span>
            <Button busy={busy === 'bulk'} onClick={() => run('bulk', async () => { await call('assets.healthBulk', [...sel]); }, 'בדיקות התקינות נשלחו לתור המשימות')}><HeartPulse className="h-4 w-4" />בדיקת תקינות</Button>
            <Link to="/posts"><Button>יצירת תוכן קבוצתית</Button></Link>
            <Link to="/reports"><Button>דוח קבוצתי</Button></Link>
            <Button variant="danger" busy={busy === 'rm'} onClick={() => run('rm', async () => { await call('assets.remove', [...sel]); setSel(new Set()); await reload(); }, 'הנכסים הוסרו מהמערכת (לא מ-Meta)')}><Trash2 className="h-4 w-4" />הסרה מהמערכת</Button>
          </div>
        )}
      </Card>
      {!rows.length ? <Empty title="אין נכסים להצגה"><Link className="underline" to="/connect">חבר חשבון Meta</Link></Empty> : (
        <Table head={[<input key="a" type="checkbox" checked={all} onChange={(e) => setSel(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())} />, 'נכס', 'סוג', 'מזהה', 'Business Portfolio', 'חשבון מודעות', 'חיבור', 'הרשאות', 'תוקף Token', 'תקינות', 'מוכנות']}>
          {rows.map((a) => (
            <tr key={a.id} className="cursor-pointer hover:bg-surface-2" onClick={() => setDetail(a)}>
              <Td><input type="checkbox" checked={sel.has(a.id)} onClick={(e) => e.stopPropagation()} onChange={(e) => setSel((s) => { const n = new Set(s); if (e.target.checked) n.add(a.id); else n.delete(a.id); return n; })} /></Td>
              <Td><div className="flex items-center gap-2">{a.pictureUrl ? <img src={a.pictureUrl} alt="" className="h-8 w-8 rounded-full" /> : <div className="h-8 w-8 rounded-full bg-surface-2" />}<span className="font-medium">{a.name}</span></div></Td>
              <Td>{ASSET_LABEL[a.type]}</Td>
              <Td><span className="ltr text-xs text-muted">{a.metaId}</span></Td>
              <Td>{a.businessName ?? '—'}</Td>
              <Td><span className="ltr text-xs">{a.linkedAdAccountId ?? '—'}</span></Td>
              <Td><Badge tone={a.connectionStatus === 'connected' ? 'good' : 'bad'}>{a.connectionStatus === 'connected' ? 'מחובר' : 'מנותק'}</Badge></Td>
              <Td><Badge tone={a.permissionStatus === 'full' ? 'good' : a.permissionStatus === 'partial' ? 'warn' : 'bad'}>{a.permissionStatus === 'full' ? 'מלאות' : a.permissionStatus === 'partial' ? 'חלקיות' : 'חסרות'}</Badge></Td>
              <Td>{a.tokenExpiresAt ? dateTime(a.tokenExpiresAt) : '—'}</Td>
              <Td><Badge tone={tone.health(a.healthStatus)}>{HEALTH_LABEL[a.healthStatus]}</Badge></Td>
              <Td><div className="flex items-center gap-2"><div className="h-1.5 w-16 rounded bg-surface-2"><div className="h-full rounded bg-[var(--series-1)]" style={{ width: `${a.readinessScore}%` }} /></div><span className="tabular-nums">{a.readinessScore}</span></div></Td>
            </tr>
          ))}
        </Table>
      )}

      <Modal open={!!detail} title={detail?.name ?? ''} wide onClose={() => setDetail(null)}>
        {detail && (
          <div className="space-y-3 text-sm">
            <div className="grid gap-2 md:grid-cols-3">
              <div><span className="text-muted">סוג: </span>{ASSET_LABEL[detail.type]}</div>
              <div><span className="text-muted">חובר: </span>{dateTime(detail.connectedAt)}</div>
              <div><span className="text-muted">תפקידים: </span>{detail.tasks.join(', ') || '—'}</div>
            </div>
            {detail.missingPermissions.length > 0 && <ErrorBox error={`הרשאות חסרות: ${detail.missingPermissions.join(', ')}`} />}
            <div className="flex items-center justify-between"><h4 className="font-semibold">בדיקת תקינות אחרונה</h4>
              <Button busy={busy === 'hc'} onClick={() => run('hc', async () => { await call('assets.health', detail.id); await report.reload(); await reload(); }, 'הבדיקה הושלמה')}>הרצת בדיקה עכשיו</Button></div>
            {report.data ? (
              <Table head={['בדיקה', 'סטטוס', 'פירוט']}>
                {report.data.items.map((i) => <tr key={i.key}><Td>{i.label}</Td><Td><Badge tone={tone.health(i.status)}>{HEALTH_LABEL[i.status]}</Badge></Td><Td>{i.detail}</Td></tr>)}
              </Table>
            ) : <Empty title="עוד לא בוצעה בדיקה" />}
          </div>
        )}
      </Modal>
    </div>
  );
}
