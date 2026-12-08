// Typed access to the server over a single /api/rpc endpoint. Mirrors the desktop bridge API
// so the ported pages are unchanged: call(channel, ...args) returns the same shapes.
'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Api, ApiChannel, ApiEvent } from '@/lib/api-types';

/** Running inside the real app (web): always true, so the "view only" badge is hidden. */
export const inElectron = () => true;

async function rpc(channel: string, args: unknown[]): Promise<unknown> {
  const res = await fetch('/api/rpc', {
    method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin',
    body: JSON.stringify({ channel, args }),
  });
  if (res.status === 401) { if (typeof window !== 'undefined') window.location.href = '/login'; throw new Error('נדרשת התחברות מחדש'); }
  const json = await res.json().catch(() => ({ error: 'תשובת שרת לא תקינה' }));
  if (!res.ok) throw new Error((json as { error?: string }).error || `שגיאת שרת (${res.status})`);
  return (json as { data?: unknown }).data ?? null;
}

export function call<K extends ApiChannel>(channel: K, ...args: Parameters<Api[K]>): ReturnType<Api[K]> {
  // Client-only channels never reach the server.
  if (channel === 'app.openExternal') {
    const url = String(args[0] ?? '');
    if (typeof window !== 'undefined' && /^https:\/\//i.test(url)) window.open(url, '_blank', 'noopener,noreferrer');
    return Promise.resolve(undefined) as ReturnType<Api[K]>;
  }
  if (channel === 'app.pickImage') {
    // The web app takes public image URLs instead of local files.
    return Promise.resolve(null) as ReturnType<Api[K]>;
  }
  return rpc(channel, args) as ReturnType<Api[K]>;
}

type Awaited2<T> = T extends Promise<infer U> ? U : T;

/** Loads data from a channel; `reload()` refetches. */
export function useApi<K extends ApiChannel>(channel: K, ...args: Parameters<Api[K]>) {
  const [data, setData] = useState<Awaited2<ReturnType<Api[K]>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const key = JSON.stringify(args);
  const argsRef = useRef(args);
  argsRef.current = args;
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData((await call(channel, ...argsRef.current)) as Awaited2<ReturnType<Api[K]>>);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, key]);
  useEffect(() => { void reload(); }, [reload]);
  return { data, error, loading, reload, setData };
}

/** The desktop pushed events over IPC; the web polls periodically to refresh the same UI. */
export function useEvent(_event: ApiEvent, cb: (payload: unknown) => void) {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    const t = setInterval(() => ref.current(null), 20_000);
    return () => clearInterval(t);
  }, []);
}
