import { openDatabase } from '../src/main/db/client';
import { runMigrations } from '../src/main/db/migrate';

export function testDb() {
  const d = openDatabase(':memory:');
  runMigrations(d.raw, 'drizzle');
  return d;
}

/** Builds a fetch stub that answers by matching "METHOD path" prefixes (path without host/version). */
export function stubFetch(routes: Record<string, (url: URL, init?: RequestInit) => unknown | Promise<unknown>>) {
  const calls: Array<{ method: string; url: URL; body?: string }> = [];
  const impl = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    calls.push({ method, url, body: init?.body ? String(init.body) : undefined });
    const path = url.pathname.replace(/^\/v\d+\.\d+\//, '');
    for (const [key, fn] of Object.entries(routes)) {
      const [m, p] = key.split(' ');
      if (m === method && (path === p || (p.endsWith('*') && path.startsWith(p.slice(0, -1))))) {
        const out = await fn(url, init);
        if (out instanceof Response) return out;
        return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
      }
    }
    return new Response(JSON.stringify({ error: { message: `no route ${method} ${path}`, code: 100 } }), { status: 400 });
  };
  return { fetch: impl as typeof fetch, calls };
}
