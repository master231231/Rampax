import { useState } from 'react';
import { CheckCircle2, ExternalLink, Hand, Lock, Plug } from 'lucide-react';
import { call, useApi } from '../lib/api';
import { AssetPicker } from '../components/AssetPicker';
import { Badge, Button, Card, Field, Input, Notice, PageHeader, Textarea, useAction } from '../components/ui';

export default function PageBuilder() {
  const caps = useApi('meta.capabilities');
  const [pageId, setPageId] = useState<number | null>(null);
  const [info, setInfo] = useState({ about: '', website: '', phone: '' });
  const { busy, run } = useAction();
  const steps = ['discover_assets', 'check_permissions', 'create_page', 'create_business_portfolio', 'connect_page_to_portfolio', 'connect_ad_account', 'update_page_info', 'page_profile_cover', 'publish_post'];

  return (
    <div>
      <PageHeader title="הקמת דפים" subtitle="הקמה והשלמה של תשתית עסקית – רק דרך פעולות ש-Meta מאפשרת, וכל השאר כהוראות ידניות ברורות" />
      <Notice tone="info">המערכת לא יוצרת משתמשי Facebook, לא עוקפת מגבלות יצירת חשבונות ולא ממציאה פרטי עסק. כשחסר מידע אמיתי – היא מבקשת אותו ממך.</Notice>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="תהליך ההקמה">
          <ol className="space-y-2">
            {steps.map((k, i) => {
              const c = caps.data?.find((x) => x.key === k);
              if (!c) return null;
              const Icon = c.mode === 'api' ? Plug : c.mode === 'manual' ? Hand : Lock;
              return (
                <li key={k} className="flex items-start gap-3 rounded-lg border border-line p-3">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-surface-2 text-xs">{i + 1}</span>
                  <div className="flex-1">
                    <div className="flex items-center gap-2 font-medium">{c.label}
                      <Badge tone={c.mode === 'api' ? 'good' : c.mode === 'manual' ? 'warn' : 'bad'}><Icon className="h-3 w-3" />{c.mode === 'api' ? 'אוטומטי (API)' : c.mode === 'manual' ? 'פעולה ידנית נדרשת' : 'דורש גישה מיוחדת מ-Meta'}</Badge></div>
                    <div className="mt-1 text-xs text-muted">{c.note}</div>
                    {c.manualUrl && <button className="mt-1 flex items-center gap-1 text-xs text-accent underline" onClick={() => void call('app.openExternal', c.manualUrl!)}><ExternalLink className="h-3 w-3" />פתיחה ב-Meta</button>}
                  </div>
                </li>
              );
            })}
          </ol>
        </Card>
        <div className="space-y-4">
          <Card title="השלמת מידע עסקי בדף (API)">
            <div className="space-y-3">
              <Field label="דף"><AssetPicker value={pageId} onChange={(id) => setPageId(id)} types={['facebook_page']} /></Field>
              <Field label="אודות (עד 255 תווים)" hint="מידע אמיתי בלבד"><Textarea maxLength={255} value={info.about} onChange={(e) => setInfo({ ...info, about: e.target.value })} /></Field>
              <div className="grid gap-3 md:grid-cols-2">
                <Field label="אתר"><Input className="ltr" placeholder="https://" value={info.website} onChange={(e) => setInfo({ ...info, website: e.target.value })} /></Field>
                <Field label="טלפון"><Input className="ltr" value={info.phone} onChange={(e) => setInfo({ ...info, phone: e.target.value })} /></Field>
              </div>
              <Button variant="primary" disabled={!pageId || (!info.about && !info.website && !info.phone)} busy={busy === 'save'}
                onClick={() => run('save', () => call('meta.updatePageInfo', pageId!, Object.fromEntries(Object.entries(info).filter(([, v]) => v)) as never), 'פרטי הדף עודכנו ב-Meta')}>
                <CheckCircle2 className="h-4 w-4" />עדכון הדף ב-Meta
              </Button>
            </div>
          </Card>
          <Card title="המשך">
            <ul className="list-disc space-y-1 pe-5 text-sm text-muted">
              <li>עיצוב וזהות: מעבדת מיתוג</li><li>30 פוסטים ראשונים: יצירת פוסטים ← תוכנית תוכן AI</li><li>בדיקת מוכנות: בדיקות ואימות</li>
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
