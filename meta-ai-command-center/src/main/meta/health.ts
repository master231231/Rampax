// Health checks for one asset. Anything the API cannot show is UNVERIFIABLE, never OK.
import type { AssetType, HealthCheckItem, HealthStatus } from '@shared/types';
import { GraphClient, MetaApiError } from './graph-client';
import { missingFor } from './permissions';

export interface HealthInput {
  type: AssetType;
  metaId: string;
  userToken: string | null;
  pageToken?: string | null;
  tokenExpiresAt: string | null;
  granted: string[];
  pageTasks?: string[];
}

const AD_ACCOUNT_STATUS: Record<number, { s: HealthStatus; he: string }> = {
  1: { s: 'OK', he: 'פעיל' },
  2: { s: 'ERROR', he: 'מושבת' },
  3: { s: 'ERROR', he: 'חוב פתוח' },
  7: { s: 'WARNING', he: 'בבדיקת סיכון' },
  8: { s: 'WARNING', he: 'ממתין להסדר תשלום' },
  9: { s: 'WARNING', he: 'בתקופת חסד' },
  100: { s: 'ERROR', he: 'בתהליך סגירה' },
  101: { s: 'ERROR', he: 'סגור' },
};

export function tokenExpiryStatus(expiresAt: string | null, now = Date.now()): HealthCheckItem {
  if (!expiresAt) return { key: 'token_expiry', label: 'תוקף Token', status: 'UNVERIFIABLE', detail: 'Meta לא החזירה תאריך תפוגה' };
  const ms = new Date(expiresAt).getTime() - now;
  if (ms <= 0) return { key: 'token_expiry', label: 'תוקף Token', status: 'ERROR', detail: 'פג תוקף – נדרש חיבור מחדש' };
  const days = ms / 86_400_000;
  if (days < 7) return { key: 'token_expiry', label: 'תוקף Token', status: 'WARNING', detail: `פג בעוד ${days < 1 ? 'פחות מיום' : `${Math.floor(days)} ימים`}` };
  return { key: 'token_expiry', label: 'תוקף Token', status: 'OK', detail: `בתוקף עד ${new Date(expiresAt).toLocaleDateString('he-IL')}` };
}

export function overallOf(items: HealthCheckItem[]): HealthStatus {
  if (items.some((i) => i.status === 'ERROR')) return 'ERROR';
  if (items.some((i) => i.status === 'WARNING')) return 'WARNING';
  if (items.every((i) => i.status === 'UNVERIFIABLE' || i.status === 'NOT_CHECKED')) return 'UNVERIFIABLE';
  return 'OK';
}

/** 0-100. Only verified OK checks earn points; UNVERIFIABLE counts as zero, ERROR caps the score. */
export function readinessScore(items: HealthCheckItem[]): number {
  const scored = items.filter((i) => i.status !== 'NOT_CHECKED');
  if (!scored.length) return 0;
  const pts = scored.reduce((s, i) => s + (i.status === 'OK' ? 1 : i.status === 'WARNING' ? 0.5 : 0), 0);
  const score = Math.round((pts / scored.length) * 100);
  return items.some((i) => i.status === 'ERROR') ? Math.min(score, 40) : score;
}

export async function runHealthChecks(graph: GraphClient, i: HealthInput): Promise<HealthCheckItem[]> {
  const items: HealthCheckItem[] = [];
  const push = (key: string, label: string, status: HealthStatus, detail: string) => items.push({ key, label, status, detail });

  if (!i.userToken) {
    push('connection', 'חיבור', 'ERROR', 'אין Token שמור לחיבור זה');
    return items;
  }
  try {
    await graph.get('me', { token: i.userToken, params: { fields: 'id' } });
    push('connection', 'חיבור', 'OK', 'Meta אישרה את החיבור');
  } catch (err) {
    push('connection', 'חיבור', 'ERROR', err instanceof MetaApiError ? err.hebrew : (err as Error).message);
    return items;
  }
  items.push(tokenExpiryStatus(i.tokenExpiresAt));

  const missing = missingFor(i.type, i.granted);
  push('permissions', 'הרשאות', missing.length ? 'WARNING' : 'OK', missing.length ? `חסרות: ${missing.join(', ')}` : 'כל ההרשאות הנדרשות קיימות');

  const safe = async (key: string, label: string, fn: () => Promise<void>) => {
    try { await fn(); } catch (err) {
      const e = err as MetaApiError;
      push(key, label, e.kind === 'permission' ? 'UNVERIFIABLE' : 'ERROR', e.hebrew ?? e.message);
    }
  };

  if (i.type === 'facebook_page') {
    await safe('visibility', 'נראות הדף', async () => {
      const p = await graph.get<{ is_published?: boolean }>(i.metaId, { token: i.pageToken ?? i.userToken!, params: { fields: 'is_published' } });
      if (p.is_published === undefined) push('visibility', 'נראות הדף', 'UNVERIFIABLE', 'Meta לא החזירה את השדה');
      else push('visibility', 'נראות הדף', p.is_published ? 'OK' : 'WARNING', p.is_published ? 'הדף מפורסם' : 'הדף אינו מפורסם');
    });
    const canPost = (i.pageTasks ?? []).includes('CREATE_CONTENT');
    push('publishing', 'יכולת פרסום', i.pageToken && canPost ? 'OK' : 'WARNING',
      i.pageToken && canPost ? 'יש Page Token והרשאת CREATE_CONTENT' : 'אין למשתמש הרשאת יצירת תוכן בדף, או שחסר Page Token');
  }

  if (i.type === 'ad_account') {
    await safe('ad_account', 'חשבון מודעות', async () => {
      const a = await graph.get<{ account_status?: number; disable_reason?: number; funding_source?: string }>(i.metaId, {
        token: i.userToken!, params: { fields: 'account_status,disable_reason,funding_source' },
      });
      const st = AD_ACCOUNT_STATUS[a.account_status ?? -1];
      push('ad_account', 'חשבון מודעות', st?.s ?? 'UNVERIFIABLE', st ? `סטטוס: ${st.he}${a.disable_reason ? ` (סיבת השבתה ${a.disable_reason})` : ''}` : 'סטטוס לא מוכר');
      push('payment', 'אמצעי תשלום', a.funding_source ? 'OK' : 'UNVERIFIABLE', a.funding_source ? 'קיים אמצעי תשלום' : 'Meta לא החזירה מידע על אמצעי תשלום');
    });
  }

  if (i.type === 'business_portfolio') {
    await safe('verification', 'אימות עסק', async () => {
      const b = await graph.get<{ verification_status?: string }>(i.metaId, { token: i.userToken!, params: { fields: 'verification_status' } });
      const v = b.verification_status;
      if (!v) push('verification', 'אימות עסק', 'UNVERIFIABLE', 'Meta לא החזירה סטטוס אימות');
      else push('verification', 'אימות עסק', v === 'verified' ? 'OK' : v === 'pending_submission' || v === 'pending' ? 'WARNING' : 'WARNING', `סטטוס: ${v}`);
    });
  }

  if (i.type === 'whatsapp_account') {
    await safe('waba', 'חשבון WhatsApp', async () => {
      const w = await graph.get<{ account_review_status?: string }>(i.metaId, { token: i.userToken!, params: { fields: 'account_review_status' } });
      const s = w.account_review_status;
      push('waba', 'חשבון WhatsApp', s === 'APPROVED' ? 'OK' : s ? 'WARNING' : 'UNVERIFIABLE', s ? `סטטוס בדיקה: ${s}` : 'אין מידע');
    });
  }

  push('security', 'אבטחה (אימות דו-שלבי)', 'UNVERIFIABLE', 'Meta אינה חושפת מצב אימות דו-שלבי דרך API');
  push('limits', 'מגבלות חשבון', 'UNVERIFIABLE', 'מגבלות הוצאה ופרסום מוצגות רק ב-Meta Business Suite');
  return items;
}
