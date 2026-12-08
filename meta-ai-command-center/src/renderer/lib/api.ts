// Typed access to the main process. Only the whitelisted channels in @shared/api exist.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Api, ApiChannel, ApiEvent, BridgeApi } from '@shared/api';

declare global {
  interface Window { api?: BridgeApi }
}

export const inElectron = () => typeof window !== 'undefined' && !!window.api;

export function call<K extends ApiChannel>(channel: K, ...args: Parameters<Api[K]>): ReturnType<Api[K]> {
  if (!window.api) return Promise.reject(new Error('הממשק פועל מחוץ לתוכנת שולחן העבודה – אין חיבור לשירותי המערכת')) as ReturnType<Api[K]>;
  return window.api.invoke(channel, ...args);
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

export function useEvent(event: ApiEvent, cb: (payload: unknown) => void) {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => (window.api ? window.api.on(event, (p) => ref.current(p)) : undefined), [event]);
}
