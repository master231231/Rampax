import { Card, InDevelopment, PageHeader } from '../components/ui';

export default function Videos() {
  return (
    <div>
      <PageHeader title="יצירת סרטונים" subtitle="Reels, סטוריז וסרטוני מודעה" />
      <InDevelopment feature="מנוע יצירת סרטונים" plan={[
        'תסריט וסטוריבורד מה-AI על בסיס המיתוג והקמפיין',
        'חיבור לספק וידאו חיצוני; כתוביות בעברית/ספרדית/אנגלית',
        'מוזיקה רק מספריות ברישיון מתועד – בלי זכויות אין שימוש',
        'העלאה ל-Meta דרך Graph API (resumable upload) ובדיקת עיבוד',
      ]} />
      <Card title="מגבלות שיישמרו גם אחרי הפיתוח" className="mt-4">
        <ul className="list-disc space-y-1 pe-5 text-sm text-muted">
          <li>אין שימוש בדמויות של אנשים אמיתיים בלי אישור</li><li>אין "לפני/אחרי" בתחומים שהמדיניות אוסרת</li><li>כל סרטון עובר בדיקת מדיניות לפני העלאה</li>
        </ul>
      </Card>
    </div>
  );
}
