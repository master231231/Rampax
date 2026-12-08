import { RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApi } from '../lib/api';
import { money } from '../lib/format';
import { Badge, Button, Card, Empty, ErrorBox, Notice, PageHeader, Spinner } from '../components/ui';

const ACTION: Record<string, string> = { pause: 'השהיה', increase_budget: 'הגדלת תקציב', decrease_budget: 'הקטנת תקציב', hold: 'ללא שינוי', new_creative: 'קריאייטיב חדש', review_audience: 'בדיקת קהל ומסר', duplicate_to_new_audience: 'בחינת קהל חדש' };

export default function Optimization() {
  const recs = useApi('optimizer.preview');
  const settings = useApi('settings.get');
  return (
    <div>
      <PageHeader title="אופטימיזציה" subtitle="המלצות מבוססות נתוני Meta שסונכרנו – עם הסבר והראיות לכל החלטה"
        actions={<Button onClick={() => void recs.reload()}><RefreshCw className="h-4 w-4" />חישוב מחדש</Button>} />
      <Notice tone="info">
        המלצות לא מופעלות מהמסך הזה. במצב <b>{settings.data?.automationMode ?? '…'}</b> האוטומציה {settings.data?.automationMode === 'AUTOPILOT' ? 'מבצעת שינויים בגבולות הכללים, ושינוי שמגדיל הוצאה עובר אישור לפי ההגדרות' : 'יוצרת משימות שממתינות לאישורך'} – <Link to="/automation" className="underline">מסך האוטומציה</Link>. שינויים לא נעשים בזמן שלב הלמידה ולא יותר מפעם ב-{settings.data?.guardrails.minHoursBetweenChanges ?? '…'} שעות.
      </Notice>
      <div className="mt-4"><ErrorBox error={recs.error} /></div>
      {recs.loading ? <Spinner /> : !recs.data?.length ? <div className="mt-4"><Empty title="אין המלצות">סנכרן ביצועים במנהל הקמפיינים. בלי נתונים אמיתיים אין המלצות.</Empty></div> : (
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          {recs.data.map((r) => (
            <Card key={r.objectId + r.action} title={<span className="flex items-center gap-2">{r.objectName}<Badge tone={r.action === 'pause' ? 'bad' : r.action === 'increase_budget' ? 'good' : 'info'}>{ACTION[r.action] ?? r.action}</Badge></span>}>
              <p className="text-sm">{r.reason}</p>
              {r.newBudget != null && <p className="mt-1 text-sm">תקציב חדש מוצע: <b>{money(r.newBudget, settings.data?.guardrails.currency)}</b></p>}
              {r.spendsMoreMoney && <p className="mt-1 text-xs text-warn">מגדיל הוצאה – דורש אישור לפי כללי התקציב</p>}
              <details className="mt-2 text-xs text-muted"><summary>ראיות</summary><pre className="ltr mt-1 whitespace-pre-wrap">{JSON.stringify(r.evidence, null, 2)}</pre></details>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
