import { useEffect, useState } from 'react';
import { Link } from '../router';
import { ExternalLink, LogIn, RefreshCw, ShieldCheck, Unplug } from 'lucide-react';
import type { DiscoveryResponse } from '@/lib/api-types';
import { call, useApi } from '../lib/api';
import { ASSET_LABEL, dateTime } from '../lib/format';
import { Badge, Button, Card, Empty, ErrorBox, Modal, Notice, PageHeader, Table, Td, Toggle, useAction } from '../components/ui';

export default function Connect() {
  const status = useApi('app.status');
  const users = useApi('users.list');
  const conns = useApi('meta.connections');
  const catalog = useApi('meta.permissionsCatalog');
  const [userId, setUserId] = useState<number | null>(null);
  const [extra, setExtra] = useState<string[]>([]);
  const [discovery, setDiscovery] = useState<DiscoveryResponse | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [disc, setDisc] = useState<{ id: number; name: string } | null>(null);
  const [revoke, setRevoke] = useState(true);
  const [returnError, setReturnError] = useState<string | null>(null);
  const { busy, run } = useAction();
  const uid = userId ?? users.data?.[0]?.id ?? null;

  const openDiscovery = (r: DiscoveryResponse | undefined) => {
    if (!r) return;
    setDiscovery(r);
    setPicked(new Set(r.discovered.filter((a) => !a.alreadyAdded).map((a) => `${a.type}:${a.metaId}`)));
    void conns.reload();
  };

  // Web OAuth is a full-page redirect: start it by sending the browser to Meta.
  const startConnect = async (userId: number) => {
    const r = await call('meta.connect', userId, extra) as unknown as { url: string };
    if (r?.url) window.location.href = r.url;
  };

  // Returning from Meta: ?connected=1&connection=ID opens asset discovery; ?error=… shows the reason.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const q = new URLSearchParams(window.location.search);
    const err = q.get('error');
    if (err) { setReturnError(err); window.history.replaceState({}, '', '/connect'); return; }
    const cid = q.get('connection');
    if (q.get('connected') === '1' && cid) {
      window.history.replaceState({}, '', '/connect');
      void (async () => { try { openDiscovery(await call('meta.rediscover', Number(cid))); } catch { /* listed below anyway */ } await conns.reload(); })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div>
      <PageHeader title="חיבור חשבונות" subtitle="חיבור רשמי דרך Facebook Login. המערכת לא שומרת סיסמאות ולא מפעילה את הדפדפן במקומך." />
      {status.data && !status.data.metaConfigured && (
        <div className="mb-4"><Notice tone="warn">אפליקציית Meta לא הוגדרה בשרת (META_APP_ID / META_APP_SECRET ב-Vercel). יש להשלים זאת לפני החיבור.</Notice></div>
      )}
      {returnError && <div className="mb-4"><ErrorBox error={returnError} /></div>}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="CONNECT META ACCOUNT" className="lg:col-span-2">
          <ol className="mb-4 list-decimal space-y-1 pe-5 text-sm text-muted">
            <li>לחיצה על הכפתור מעבירה אותך לדף ההתחברות הרשמי של Meta.</li>
            <li>מתחברים לחשבון האמיתי ומאשרים את ההרשאות המבוקשות.</li>
            <li>המערכת מקבלת הרשאה בתהליך OAuth עם בדיקת state, ומזהה את הנכסים הזמינים.</li>
            <li>בוחרים אילו נכסים להוסיף, והמערכת מריצה בדיקת חיבור.</li>
          </ol>
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-muted">הרשאות נוספות (WhatsApp, לידים)</summary>
            <div className="mt-2 grid gap-1 md:grid-cols-2">
              {(catalog.data ?? []).filter((p) => !p.default).map((p) => (
                <Toggle key={p.name} checked={extra.includes(p.name)} label={`${p.label} (${p.name})`} onChange={(v) => setExtra((x) => (v ? [...x, p.name] : x.filter((n) => n !== p.name)))} />
              ))}
            </div>
          </details>
          <div className="mt-4 flex items-center gap-2">
            <Button variant="primary" className="px-6 py-3 text-base" busy={busy === 'connect'} disabled={!uid || !status.data?.metaConfigured}
              onClick={() => run('connect', () => startConnect(uid!))}>
              <LogIn className="h-5 w-5" /> CONNECT META ACCOUNT
            </Button>
            {busy === 'connect' && <span className="text-sm text-muted">מעביר להתחברות Meta…</span>}
          </div>
        </Card>
        <Card title="הרשאות שיתבקשו">
          <ul className="space-y-2 text-sm">
            {(catalog.data ?? []).filter((p) => p.default || extra.includes(p.name)).map((p) => (
              <li key={p.name}><div className="font-medium">{p.label} <span className="ltr text-xs text-muted">{p.name}</span></div><div className="text-xs text-muted">{p.purpose}</div></li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted">רוב ההרשאות דורשות אישור App Review של Meta לשימוש מעבר למפתחי האפליקציה.</p>
        </Card>
      </div>

      <Card title="חיבורים קיימים" className="mt-4">
        {conns.error && <ErrorBox error={conns.error} />}
        {!conns.data?.length ? <Empty title="אין חיבורים">חבר חשבון Meta כדי להתחיל.</Empty> : (
          <Table head={['משתמש Facebook', 'משתמש במערכת', 'סטטוס', 'הרשאות', 'תוקף Token', 'חובר', '']}>
            {conns.data.map((c) => (
              <tr key={c.id}>
                <Td><div className="font-medium">{c.fbUserName}</div><div className="ltr text-xs text-muted">{c.fbUserId}</div></Td>
                <Td>{users.data?.find((u) => u.id === c.userId)?.displayName ?? c.userId}</Td>
                <Td><Badge tone={c.status === 'connected' ? 'good' : 'bad'}>{c.status === 'connected' ? 'מחובר' : c.status === 'expired' ? 'פג תוקף' : c.status}</Badge></Td>
                <Td><span title={c.grantedScopes.join(', ')}>{c.grantedScopes.length} הוענקו</span>{c.declinedScopes.length > 0 && <span className="text-warn" title={c.declinedScopes.join(', ')}> · {c.declinedScopes.length} נדחו</span>}</Td>
                <Td>{c.tokenExpiresAt ? dateTime(c.tokenExpiresAt) : 'לא דווח'}</Td>
                <Td>{dateTime(c.connectedAt)}</Td>
                <Td>
                  <div className="flex gap-1">
                    <Button variant="ghost" busy={busy === `re${c.id}`} onClick={() => run(`re${c.id}`, async () => openDiscovery(await call('meta.rediscover', c.id)))} title="רענון נכסים"><RefreshCw className="h-4 w-4" /></Button>
                    <Button variant="ghost" onClick={() => run('connect', () => startConnect(c.userId))} title="חיבור מחדש"><ShieldCheck className="h-4 w-4" /></Button>
                    <Button variant="ghost" onClick={() => setDisc({ id: c.id, name: c.fbUserName })} title="ניתוק"><Unplug className="h-4 w-4 text-bad" /></Button>
                  </div>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal open={!!discovery} title="בחירת נכסים להוספה" wide onClose={() => setDiscovery(null)}>
        {discovery && (
          <div className="space-y-3">
            {discovery.warnings.map((w) => <Notice key={w} tone="warn">{w}</Notice>)}
            {discovery.declined.length > 0 && <Notice tone="warn">הרשאות שלא ניתנו: <span className="ltr">{discovery.declined.join(', ')}</span>. אפשר לחבר מחדש ולאשר אותן.</Notice>}
            {!discovery.discovered.length ? <Empty title="לא נמצאו נכסים">ייתכן שהמשתמש אינו מנהל דפים או חשבונות מודעות, או שההרשאות לא ניתנו.</Empty> : (
              <Table head={['', 'שם', 'סוג', 'Business Portfolio', 'מזהה', '']}>
                {discovery.discovered.map((a) => {
                  const k = `${a.type}:${a.metaId}`;
                  return (
                    <tr key={k}>
                      <Td><input type="checkbox" className="h-4 w-4" checked={picked.has(k)} onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(k); else n.delete(k); return n; })} /></Td>
                      <Td><div className="flex items-center gap-2">{a.pictureUrl && <img src={a.pictureUrl} className="h-7 w-7 rounded-full" alt="" />}{a.name}</div></Td>
                      <Td>{ASSET_LABEL[a.type]}</Td>
                      <Td>{a.businessName ?? '—'}</Td>
                      <Td><span className="ltr text-xs text-muted">{a.metaId}</span></Td>
                      <Td>{a.alreadyAdded && <Badge tone="info">כבר מנוהל</Badge>}</Td>
                    </tr>
                  );
                })}
              </Table>
            )}
            <div className="flex justify-end gap-2">
              <Button onClick={() => setDiscovery(null)}>סגירה</Button>
              <Button variant="primary" disabled={!picked.size} busy={busy === 'add'} onClick={() => run('add', async () => {
                const picks = [...picked].map((k) => { const [type, ...rest] = k.split(':'); return { type: type as never, metaId: rest.join(':') }; });
                const ids = await call('meta.addAssets', discovery.connectionId, picks);
                if (ids.length) await call('assets.healthBulk', ids);
                setDiscovery(null);
              }, 'הנכסים נוספו ובדיקות התקינות נשלחו לתור')}>הוספת {picked.size} נכסים</Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!disc} title={`ניתוק ${disc?.name ?? ''}`} onClose={() => setDisc(null)}>
        <p className="text-sm">הניתוק מוחק את הטוקנים המוצפנים ואת הנכסים של החיבור מהמערכת.</p>
        <div className="my-3"><Toggle checked={revoke} onChange={setRevoke} label="לבקש גם מ-Meta לבטל את ההרשאות שניתנו לאפליקציה" /></div>
        <div className="flex justify-end gap-2">
          <Button onClick={() => setDisc(null)}>ביטול</Button>
          <Button variant="danger" busy={busy === 'disc'} onClick={() => run('disc', async () => { const r = await call('meta.disconnect', disc!.id, revoke); setDisc(null); await conns.reload(); return r; }, 'החיבור נותק')}>ניתוק</Button>
        </div>
        <button className="mt-3 flex items-center gap-1 text-xs text-muted underline" onClick={() => void call('app.openExternal', 'https://www.facebook.com/settings?tab=business_tools')}><ExternalLink className="h-3 w-3" />ניהול אפליקציות מחוברות ב-Facebook</button>
      </Modal>
    </div>
  );
}
