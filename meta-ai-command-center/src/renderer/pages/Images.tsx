import { Link } from 'react-router-dom';
import { useApi } from '../lib/api';
import { Card, InDevelopment, Notice, PageHeader } from '../components/ui';

export default function Images() {
  const s = useApi('app.status');
  return (
    <div>
      <PageHeader title="יצירת תמונות" subtitle="תמונות לפוסטים, למודעות ולסטוריז" />
      {s.data && !s.data.imageConfigured && <div className="mb-4"><Notice tone="warn">לא הוגדר ספק יצירת תמונות. ניתן להגדיר כתובת וספק ב<Link className="underline" to="/settings">הגדרות</Link>, אך המנוע עצמו עדיין בפיתוח.</Notice></div>}
      <InDevelopment feature="מנוע יצירת תמונות" plan={[
        'חיבור לספק תמונות חיצוני דרך שכבת ספקים (המפתח נשמר ב-Secure Storage)',
        'פורמטים: 1:1, 4:5, 9:16, 1.91:1 לפי מיקום המודעה',
        'בקרת איכות: רזולוציה, חדות, קריאות טקסט, יחס טקסט לתמונה, מידות לפי פלטפורמה',
        'סימון AI ושמירת מקור/רישיון לכל קובץ בספריית המדיה',
      ]} />
      <Card title="מה אפשר לעשות כבר עכשיו" className="mt-4">
        <ul className="list-disc space-y-1 pe-5 text-sm">
          <li>להעלות תמונות משלך לפוסטים (יצירת פוסטים ← בחירת קובץ) ולמודעות (AI Marketing Director ← הוספת תמונה)</li>
          <li>לקבל רעיון ויזואלי לכל פוסט מתוכנית התוכן של ה-AI</li>
          <li>לשמור על הפלטה והפונטים שנבחרו במעבדת המיתוג</li>
        </ul>
      </Card>
    </div>
  );
}
