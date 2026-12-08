import type { AssetType, ContentStatus, HealthStatus, TaskStatus } from '@shared/types';

export const ASSET_LABEL: Record<AssetType, string> = {
  facebook_user: 'משתמש Facebook',
  business_portfolio: 'Business Portfolio',
  facebook_page: 'דף פייסבוק',
  ad_account: 'חשבון מודעות',
  instagram_account: 'Instagram עסקי',
  whatsapp_account: 'WhatsApp Business',
};

export const HEALTH_LABEL: Record<HealthStatus, string> = { OK: 'תקין', WARNING: 'אזהרה', ERROR: 'שגיאה', UNVERIFIABLE: 'לא ניתן לאימות', NOT_CHECKED: 'לא נבדק' };
export const TASK_LABEL: Record<TaskStatus, string> = {
  PENDING: 'ממתין', RUNNING: 'בביצוע', COMPLETED: 'הושלם', FAILED: 'נכשל', RETRYING: 'ניסיון חוזר',
  WAITING_FOR_USER: 'ממתין לאישור', WAITING_FOR_META: 'ממתין ל-Meta', CANCELLED: 'בוטל',
};
export const CONTENT_LABEL: Record<ContentStatus, string> = { DRAFT: 'טיוטה', READY: 'מוכן', SCHEDULED: 'מתוזמן', PUBLISHED: 'פורסם', FAILED: 'נכשל', NEEDS_REVIEW: 'דורש בדיקה' };
export const CONTENT_TYPE_LABEL: Record<string, string> = {
  brand: 'תדמיתי', professional: 'מקצועי', educational: 'חינוכי', informative: 'אינפורמטיבי', product: 'מוצרי', service: 'שירותי', community: 'קהילתי', promotion: 'מבצע',
};
export const OBJECTIVE_LABEL: Record<string, string> = {
  OUTCOME_ENGAGEMENT: 'מעורבות / הודעות', OUTCOME_LEADS: 'לידים', OUTCOME_TRAFFIC: 'תנועה', OUTCOME_SALES: 'מכירות', OUTCOME_AWARENESS: 'מודעות', OUTCOME_APP_PROMOTION: 'אפליקציה',
};

export const tone = {
  health: (s: HealthStatus) => (s === 'OK' ? 'good' : s === 'WARNING' ? 'warn' : s === 'ERROR' ? 'bad' : 'muted'),
  task: (s: TaskStatus) => (s === 'COMPLETED' ? 'good' : s === 'FAILED' ? 'bad' : s === 'WAITING_FOR_USER' ? 'warn' : s === 'CANCELLED' ? 'muted' : 'info'),
  content: (s: ContentStatus) => (s === 'PUBLISHED' ? 'good' : s === 'FAILED' ? 'bad' : s === 'NEEDS_REVIEW' ? 'warn' : s === 'SCHEDULED' ? 'info' : 'muted'),
} as const;

export function money(n: number | null | undefined, currency = 'USD') {
  if (n == null || Number.isNaN(n)) return '—';
  try { return new Intl.NumberFormat('he-IL', { style: 'currency', currency, maximumFractionDigits: n < 10 ? 2 : 0 }).format(n); } catch { return n.toFixed(2); }
}
export const num = (n: number | null | undefined) => (n == null ? '—' : new Intl.NumberFormat('he-IL').format(Math.round(n)));
export const pct = (n: number | null | undefined) => (n == null ? '—' : `${(n * 100).toFixed(2)}%`);
export const dateTime = (s: string | null | undefined) => (s ? new Date(s).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) : '—');
export const date = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString('he-IL') : '—');
