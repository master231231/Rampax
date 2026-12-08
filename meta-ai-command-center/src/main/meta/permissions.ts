// Catalog of the Meta permissions the app may request, with what each one unlocks.
// Only official permission names are listed; Advanced Access for most of them requires Meta App Review.
import type { AssetType } from '@shared/types';

export interface PermissionInfo {
  name: string;
  label: string;
  purpose: string;
  /** Requested by default when connecting. */
  default: boolean;
}

export const PERMISSIONS: PermissionInfo[] = [
  { name: 'public_profile', label: 'פרופיל ציבורי', purpose: 'זיהוי שם ומזהה המשתמש שהתחבר', default: true },
  { name: 'pages_show_list', label: 'רשימת דפים', purpose: 'הצגת הדפים שהמשתמש מנהל', default: true },
  { name: 'pages_read_engagement', label: 'קריאת דפים', purpose: 'קריאת פרטי דף, פוסטים ומעורבות', default: true },
  { name: 'pages_manage_posts', label: 'פרסום בדפים', purpose: 'יצירה, תזמון ומחיקת פוסטים בדף', default: true },
  { name: 'pages_manage_metadata', label: 'ניהול פרטי דף', purpose: 'עדכון פרטי הדף והרשמה ל-Webhooks', default: true },
  { name: 'read_insights', label: 'תובנות דף', purpose: 'קריאת נתוני ביצועים של הדף', default: true },
  { name: 'business_management', label: 'ניהול עסקי', purpose: 'קריאת Business Portfolios והנכסים שלהם', default: true },
  { name: 'ads_management', label: 'ניהול מודעות', purpose: 'יצירה ועריכה של קמפיינים, קבוצות מודעות ומודעות', default: true },
  { name: 'ads_read', label: 'קריאת מודעות', purpose: 'קריאת קמפיינים ונתוני ביצועים', default: true },
  { name: 'instagram_basic', label: 'Instagram בסיסי', purpose: 'קריאת חשבון Instagram עסקי המחובר לדף', default: true },
  { name: 'instagram_content_publish', label: 'פרסום ב-Instagram', purpose: 'פרסום תמונות וסרטונים לחשבון Instagram עסקי', default: true },
  { name: 'leads_retrieval', label: 'קבלת לידים', purpose: 'קריאת לידים מטופסי מודעות', default: false },
  { name: 'whatsapp_business_management', label: 'ניהול WhatsApp Business', purpose: 'קריאת חשבונות WhatsApp Business ומספרי טלפון', default: false },
  { name: 'whatsapp_business_messaging', label: 'הודעות WhatsApp', purpose: 'שליחת הודעות דרך WhatsApp Cloud API', default: false },
];

export const DEFAULT_SCOPES = PERMISSIONS.filter((p) => p.default).map((p) => p.name);

/** Permissions an asset type needs to be fully usable in the app. */
export const REQUIRED_BY_TYPE: Record<AssetType, string[]> = {
  facebook_user: ['public_profile'],
  business_portfolio: ['business_management'],
  facebook_page: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'],
  ad_account: ['ads_management', 'ads_read'],
  instagram_account: ['instagram_basic', 'instagram_content_publish'],
  whatsapp_account: ['whatsapp_business_management'],
};

export function missingFor(type: AssetType, granted: string[]): string[] {
  const g = new Set(granted);
  return REQUIRED_BY_TYPE[type].filter((p) => !g.has(p));
}
