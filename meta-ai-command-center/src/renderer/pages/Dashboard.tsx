import { Link } from 'react-router-dom';
import { AlertTriangle, Link2 } from 'lucide-react';
import { useApi } from '../lib/api';
import { money, num } from '../lib/format';
import { Button, Card, DemoBanner, Empty, ErrorBox, PageHeader, Spinner, Stat } from '../components/ui';
import { Bars, LineSeries } from '../components/charts';

export default function Dashboard() {
  const { data, error, loading, reload } = useApi('dashboard.stats');
  const status = useApi('app.status');
  if (loading && !data) return <Spinner />;
  if (!data) return <ErrorBox error={error} />;
  const c = data.currency;
  const noData = !data.isDemo && data.daily.length === 0;

  return (
    <div>
      <PageHeader title="לוח בקרה" subtitle="תמונת מצב של כל הנכסים, הפרסומים והמשימות" actions={<Button onClick={() => void reload()}>רענון</Button>} />
      {data.isDemo && <DemoBanner />}
      {status.data && !status.data.encryptionAvailable && (
        <div className="mb-4"><ErrorBox error="הצפנה מאובטחת של מערכת ההפעלה אינה זמינה – לא ניתן לשמור טוקנים. ב-Linux יש להתקין gnome-keyring או kwallet." /></div>
      )}
      {data.connectedAssets === 0 && (
        <Card className="mb-4">
          <div className="flex items-center justify-between gap-4">
            <div><div className="font-semibold">עוד לא חוברו נכסים של Meta</div><div className="text-sm text-muted">חבר חשבון כדי שהמערכת תזהה דפים, חשבונות מודעות ו-Instagram.</div></div>
            <Link to="/connect"><Button variant="primary"><Link2 className="h-4 w-4" />חיבור חשבון Meta</Button></Link>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Stat label="נכסים מחוברים" value={num(data.connectedAssets)} hint="יעד ניהול: עד 50" />
        <Stat label="דפים עסקיים" value={num(data.pages)} hint={`${data.pagesReady} מוכנים · ${data.pagesInSetup} בהכנה`} />
        <Stat label="חשבונות מודעות" value={num(data.adAccounts)} />
        <Stat label="קמפיינים" value={num(data.campaigns)} />
        <Stat label="מודעות פעילות" value={num(data.activeAds)} />
        <Stat label="משימות פעילות" value={num(data.activeTasks)} />
        <Stat label="בעיות פתוחות" value={num(data.openIssues)} icon={data.openIssues ? <AlertTriangle className="h-4 w-4 text-warn" /> : undefined} />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="הוצאות פרסום (30 יום)" value={money(data.spend, c)} />
        <Stat label="הודעות" value={num(data.messages)} />
        <Stat label="עלות ממוצעת להודעה" value={money(data.avgCostPerMessage, c)} />
        <Stat label="פניות (לידים)" value={num(data.leads)} />
      </div>

      {noData ? (
        <div className="mt-4"><Empty title="אין עדיין נתוני ביצועים">הנתונים נמשכים מ-Meta Marketing API אחרי חיבור חשבון מודעות (מנהל קמפיינים ← "עדכון נתונים"), או אוטומטית כשהאוטומציה פעילה.</Empty></div>
      ) : (
        <div className="mt-4 grid gap-4 xl:grid-cols-2">
          <Card title="הוצאות לפי יום"><LineSeries data={data.daily} x="date" series={[{ key: 'spend', label: 'הוצאה' }]} format={(v) => money(v, c)} /></Card>
          <Card title="פניות והודעות לפי יום"><LineSeries data={data.daily} x="date" series={[{ key: 'messages', label: 'הודעות', slot: 1 }, { key: 'leads', label: 'לידים', slot: 2 }]} /></Card>
          <Card title="עלות לפנייה"><LineSeries data={data.daily} x="date" series={[{ key: 'costPerLead', label: 'עלות לפנייה' }]} format={(v) => money(v, c)} /></Card>
          <Card title="ביצועים לפי קמפיין (תוצאות)"><Bars data={data.byCampaign} x="name" layout="vertical" series={[{ key: 'results', label: 'תוצאות' }]} /></Card>
          <Card title="הוצאה לפי חשבון"><Bars data={data.byAccount} x="name" layout="vertical" series={[{ key: 'spend', label: 'הוצאה' }]} format={(v) => money(v, c)} /></Card>
          <Card title="התקדמות הקמת דפים">
            <div className="space-y-2 text-sm">
              <div className="flex justify-between"><span>מוכנים לפרסום (ציון מוכנות ≥ 70)</span><b>{data.pagesReady}</b></div>
              <div className="h-2 overflow-hidden rounded bg-surface-2"><div className="h-full bg-[var(--series-1)]" style={{ width: `${data.pages ? (data.pagesReady / data.pages) * 100 : 0}%` }} /></div>
              <div className="flex justify-between text-muted"><span>בתהליך הכנה</span><span>{data.pagesInSetup}</span></div>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
