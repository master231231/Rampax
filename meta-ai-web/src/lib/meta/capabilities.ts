// What the app can do through official APIs, and what must stay a manual step for the user.
// Shown in the Page Builder and Verification screens so nothing is presented as automatic when it is not.

export type CapabilityMode = 'api' | 'manual' | 'restricted';

export interface Capability {
  key: string;
  label: string;
  mode: CapabilityMode;
  note: string;
  manualUrl?: string;
}

export const CAPABILITIES: Capability[] = [
  { key: 'discover_assets', label: 'זיהוי נכסים קיימים', mode: 'api', note: 'דרך /me/accounts, /me/businesses, /me/adaccounts' },
  { key: 'check_permissions', label: 'בדיקת הרשאות', mode: 'api', note: 'דרך /me/permissions' },
  {
    key: 'create_page', label: 'יצירת דף עסקי חדש', mode: 'manual',
    note: 'Meta אינה מאפשרת יצירת דפים דרך API לאפליקציות רגילות. יש ליצור את הדף ידנית ואז לרענן את הנכסים.',
    manualUrl: 'https://www.facebook.com/pages/create',
  },
  {
    key: 'create_business_portfolio', label: 'יצירת Business Portfolio', mode: 'restricted',
    note: 'יצירה דרך API זמינה רק לאפליקציות עם גישה מיוחדת מ-Meta. ללא גישה זו – יצירה ידנית.',
    manualUrl: 'https://business.facebook.com/overview',
  },
  {
    key: 'connect_page_to_portfolio', label: 'חיבור דף ל-Business Portfolio', mode: 'manual',
    note: 'מתבצע בהגדרות העסק ב-Meta Business Suite.', manualUrl: 'https://business.facebook.com/settings/pages',
  },
  {
    key: 'connect_ad_account', label: 'חיבור חשבון מודעות', mode: 'manual',
    note: 'יצירה ושיוך של חשבון מודעות מתבצעים בהגדרות העסק.', manualUrl: 'https://business.facebook.com/settings/ad-accounts',
  },
  { key: 'update_page_info', label: 'השלמת פרטי עסק בדף (אודות, אתר, טלפון)', mode: 'api', note: 'דרך POST /{page-id} עם pages_manage_metadata' },
  {
    key: 'page_profile_cover', label: 'החלפת תמונת פרופיל וקאבר', mode: 'manual',
    note: 'המערכת מייצרת את הקבצים; ההעלאה לדף נעשית ידנית בהגדרות הדף.',
  },
  { key: 'publish_post', label: 'פרסום ותזמון פוסטים בדף', mode: 'api', note: 'דרך /{page-id}/feed ו-/{page-id}/photos עם pages_manage_posts' },
  { key: 'publish_instagram', label: 'פרסום ב-Instagram', mode: 'api', note: 'דורש קישור HTTPS ציבורי לתמונה ו-instagram_content_publish' },
  { key: 'ads', label: 'קמפיינים, קבוצות מודעות ומודעות', mode: 'api', note: 'Marketing API עם ads_management' },
  { key: 'payment_method', label: 'אמצעי תשלום', mode: 'manual', note: 'הוספה ועדכון של אמצעי תשלום רק בממשק Meta.', manualUrl: 'https://business.facebook.com/billing_hub' },
  {
    key: 'business_verification', label: 'אימות עסק', mode: 'manual',
    note: 'העלאת מסמכים, קוד SMS ואימות דו-שלבי מתבצעים רק מול Meta. המערכת מציגה סטטוס והוראות.',
    manualUrl: 'https://business.facebook.com/settings/security',
  },
  { key: 'two_factor', label: 'אימות דו-שלבי', mode: 'manual', note: 'לא ניתן לבדיקה דרך API.', manualUrl: 'https://accountscenter.facebook.com/password_and_security' },
  { key: 'appeal_rejection', label: 'ערעור על דחיית מודעה', mode: 'manual', note: 'ערעור מתבצע ב-Account Quality. המערכת אינה עוקפת החלטות Meta.', manualUrl: 'https://www.facebook.com/accountquality' },
  { key: 'whatsapp_read', label: 'נתוני WhatsApp Business', mode: 'api', note: 'קריאת חשבונות ומספרים עם whatsapp_business_management' },
];
