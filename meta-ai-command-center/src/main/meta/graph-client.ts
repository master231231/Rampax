// Thin client for the Meta Graph API and Marketing API (same host, same versioning).
// Errors are classified so the task manager knows what to retry and what needs the user.

export type FetchLike = typeof fetch;

export type MetaErrorKind = 'token' | 'permission' | 'rate_limit' | 'transient' | 'invalid' | 'policy' | 'unknown';

export class MetaApiError extends Error {
  constructor(
    message: string,
    public kind: MetaErrorKind,
    public code: number | null,
    public subcode: number | null,
    public fbtraceId: string | null,
    public userMessage: string | null,
    public status: number,
  ) {
    super(message);
  }
  get retryable() { return this.kind === 'rate_limit' || this.kind === 'transient'; }
  /** Hebrew explanation for the UI. */
  get hebrew(): string {
    switch (this.kind) {
      case 'token': return 'ההרשאה מול Meta פגה או בוטלה. יש לחבר את החשבון מחדש.';
      case 'permission': return 'לחשבון אין את ההרשאה הנדרשת לפעולה הזו ב-Meta.';
      case 'rate_limit': return 'הגעת למגבלת הקריאות של Meta. המערכת תנסה שוב מאוחר יותר.';
      case 'transient': return 'שגיאה זמנית בשרתי Meta. המערכת תנסה שוב.';
      case 'policy': return 'Meta דחתה את הבקשה בגלל מדיניות. נדרשת בדיקה אנושית.';
      case 'invalid': return `Meta דחתה את הבקשה: ${this.userMessage ?? this.message}`;
      default: return `שגיאה מ-Meta: ${this.userMessage ?? this.message}`;
    }
  }
}

const RATE_LIMIT_CODES = new Set([4, 17, 32, 341, 613, 80000, 80001, 80002, 80003, 80004, 80005, 80006, 80008, 80009, 80014]);

export function classifyMetaError(status: number, body: unknown): MetaApiError {
  const e = (body as { error?: Record<string, unknown> })?.error ?? {};
  const code = typeof e.code === 'number' ? e.code : null;
  const subcode = typeof e.error_subcode === 'number' ? e.error_subcode : null;
  const message = String(e.message ?? `HTTP ${status}`);
  let kind: MetaErrorKind = 'unknown';
  if (code === 190 || code === 102 || (code !== null && code >= 450 && code <= 467)) kind = 'token';
  else if (code === 10 || (code !== null && code >= 200 && code <= 299)) kind = 'permission';
  else if (code !== null && RATE_LIMIT_CODES.has(code)) kind = 'rate_limit';
  else if (code === 1 || code === 2 || e.is_transient === true || status >= 500) kind = 'transient';
  else if (code === 368 || code === 1487390) kind = 'policy';
  else if (code === 100 || status === 400) kind = 'invalid';
  return new MetaApiError(
    message, kind, code, subcode,
    typeof e.fbtrace_id === 'string' ? e.fbtrace_id : null,
    typeof e.error_user_msg === 'string' ? e.error_user_msg : null,
    status,
  );
}

export interface UsageInfo {
  /** Highest usage percentage Meta reported across the usage headers (0-100). */
  maxPct: number;
  /** Seconds Meta asked us to wait, from business use case headers. */
  regainAccessSeconds: number;
  at: number;
}

export function parseUsageHeaders(headers: Headers): UsageInfo | null {
  let maxPct = 0;
  let regain = 0;
  let found = false;
  for (const name of ['x-app-usage', 'x-ad-account-usage', 'x-business-use-case-usage']) {
    const raw = headers.get(name);
    if (!raw) continue;
    found = true;
    try {
      const v = JSON.parse(raw) as unknown;
      const visit = (o: unknown) => {
        if (Array.isArray(o)) { o.forEach(visit); return; }
        if (o && typeof o === 'object') {
          for (const [k, val] of Object.entries(o)) {
            if (typeof val === 'number') {
              if (['call_count', 'total_cputime', 'total_time', 'acc_id_util_pct'].includes(k)) maxPct = Math.max(maxPct, val);
              if (k === 'estimated_time_to_regain_access' || k === 'reset_time_duration') regain = Math.max(regain, k === 'estimated_time_to_regain_access' ? val * 60 : val);
            } else visit(val);
          }
        }
      };
      visit(v);
    } catch { /* malformed header: ignore */ }
  }
  return found ? { maxPct, regainAccessSeconds: regain, at: Date.now() } : null;
}

export interface GraphRequest {
  token: string;
  params?: Record<string, string | number | boolean | object | undefined>;
  body?: Record<string, string | number | boolean | object | undefined>;
  form?: FormData;
}

export class GraphClient {
  lastUsage: UsageInfo | null = null;

  constructor(
    public version: string,
    private fetchImpl: FetchLike = fetch,
    private baseUrl = 'https://graph.facebook.com',
  ) {
    if (!/^v\d+\.\d+$/.test(version)) throw new Error(`Invalid Graph API version: ${version}`);
  }

  url(path: string) {
    return `${this.baseUrl}/${this.version}/${path.replace(/^\//, '')}`;
  }

  private static encode(obj: Record<string, unknown> | undefined, into: URLSearchParams) {
    for (const [k, v] of Object.entries(obj ?? {})) {
      if (v === undefined) continue;
      into.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    }
  }

  async get<T = unknown>(path: string, req: GraphRequest): Promise<T> {
    const qs = new URLSearchParams();
    GraphClient.encode(req.params, qs);
    qs.set('access_token', req.token);
    return this.send<T>(`${this.url(path)}?${qs}`, { method: 'GET' });
  }

  async post<T = unknown>(path: string, req: GraphRequest): Promise<T> {
    if (req.form) {
      req.form.set('access_token', req.token);
      return this.send<T>(this.url(path), { method: 'POST', body: req.form });
    }
    const body = new URLSearchParams();
    GraphClient.encode(req.body, body);
    body.set('access_token', req.token);
    return this.send<T>(this.url(path), { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  }

  async delete<T = unknown>(path: string, req: GraphRequest): Promise<T> {
    const qs = new URLSearchParams({ access_token: req.token });
    return this.send<T>(`${this.url(path)}?${qs}`, { method: 'DELETE' });
  }

  /** Follows `paging.next` until `max` items are collected. */
  async getAll<T = unknown>(path: string, req: GraphRequest, max = 500): Promise<T[]> {
    const out: T[] = [];
    let page = await this.get<{ data?: T[]; paging?: { next?: string } }>(path, { ...req, params: { limit: 100, ...req.params } });
    for (;;) {
      out.push(...(page.data ?? []));
      const next = page.paging?.next;
      if (!next || out.length >= max) break;
      if (!next.startsWith(this.baseUrl)) break; // never follow a link to another host
      page = await this.send(next, { method: 'GET' });
    }
    return out.slice(0, max);
  }

  private async send<T>(url: string, init: RequestInit): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, init);
    } catch (err) {
      throw new MetaApiError(`Network error: ${(err as Error).message}`, 'transient', null, null, null, null, 0);
    }
    const usage = parseUsageHeaders(res.headers);
    if (usage) this.lastUsage = usage;
    const text = await res.text();
    let json: unknown = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = { error: { message: text.slice(0, 200) } }; }
    if (!res.ok || (json && typeof json === 'object' && 'error' in json)) throw classifyMetaError(res.status, json);
    return json as T;
  }
}
