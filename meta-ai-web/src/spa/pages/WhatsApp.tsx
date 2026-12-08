import { ExternalLink } from 'lucide-react';
import { call } from '../lib/api';
import { useAssets } from '../components/AssetPicker';
import { Badge, Card, Empty, InDevelopment, Notice, PageHeader, Table, Td } from '../components/ui';
import { HEALTH_LABEL, tone } from '../lib/format';

export default function WhatsApp() {
  const { list, loading } = useAssets(['whatsapp_account']);
  return (
    <div>
      <PageHeader title="WhatsApp Business" subtitle="חשבונות WhatsApp Business ומודעות Click-to-WhatsApp" />
      <Card title="חשבונות מחוברים">
        {loading ? null : list.length === 0 ? <Empty title="לא נמצאו חשבונות WhatsApp Business">יש לחבר חשבון עם ההרשאה whatsapp_business_management ולוודא שהחשבון משויך ל-Business Portfolio.</Empty> : (
          <Table head={['שם', 'מזהה', 'Business', 'בריאות']}>
            {list.map((a) => <tr key={a.id}><Td>{a.name}</Td><Td className="ltr">{a.metaId}</Td><Td>{a.businessName ?? '—'}</Td><Td><Badge tone={tone.health(a.healthStatus)}>{HEALTH_LABEL[a.healthStatus]}</Badge></Td></tr>)}
          </Table>
        )}
      </Card>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="מה עובד כבר">
          <ul className="list-disc space-y-1 pe-5 text-sm">
            <li>גילוי חשבונות WhatsApp Business ומספרי הטלפון שלהם</li>
            <li>קמפיינים עם יעד שיחה ב-WhatsApp (דרך AI Marketing Director) – נוצרים מושהים</li>
            <li>ספירת שיחות שהתחילו ממודעות (מדד Meta) ועלות לשיחה</li>
            <li>רישום ידני של לידים ואיכותם (צמיחת קהל)</li>
          </ul>
        </Card>
        <InDevelopment feature="תיבת הודעות ותבניות" plan={[
          'קבלת הודעות דורשת Webhook ציבורי – כלומר שרת. האפליקציה לא תטען שזה עובד בלי שרת',
          'ניהול תבניות הודעה (אישור Meta לכל תבנית)',
          'שליחה רק ללקוחות שפנו או נתנו הסכמה – בהתאם למדיניות WhatsApp',
        ]} />
      </div>
      <div className="mt-4"><Notice tone="info">אימות מספר טלפון, שם תצוגה ואמצעי תשלום ל-WhatsApp מתבצעים ידנית ב-<button className="inline-flex items-center gap-1 underline" onClick={() => void call('app.openExternal', 'https://business.facebook.com/wa/manage/home/')}>WhatsApp Manager <ExternalLink className="h-3 w-3" /></button></Notice></div>
    </div>
  );
}
