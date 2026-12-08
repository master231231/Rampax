// Meta OAuth redirect target: verifies state, exchanges the code, saves the connection.
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { requireUser } from '@/lib/server/auth';
import { exchangeCode, verifySignedState } from '@/lib/meta/oauth';
import { META, META_REDIRECT_URI, APP_URL } from '@/lib/server/env';
import { saveConnection } from '@/lib/server/connections';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const back = (q: string) => NextResponse.redirect(`${APP_URL}/connect?${q}`);
  let ctx;
  try { ctx = await requireUser(); } catch { return NextResponse.redirect(`${APP_URL}/login`); }

  const url = new URL(req.url);
  const err = url.searchParams.get('error_description') || url.searchParams.get('error');
  if (err) return back(`error=${encodeURIComponent(err)}`);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state') ?? undefined;
  if (!code) return back(`error=${encodeURIComponent('לא התקבל קוד הרשאה')}`);

  const store = await cookies();
  const cookieState = store.get('meta_oauth_state')?.value;
  store.delete('meta_oauth_state');
  if (!state || state !== cookieState || !verifySignedState(state, META.appSecret)) return back(`error=${encodeURIComponent('אימות מצב (state) נכשל – נסה שוב')}`);

  try {
    const token = await exchangeCode(fetch, { version: META.graphVersion, appId: META.appId, appSecret: META.appSecret, redirectUri: META_REDIRECT_URI, code });
    const r = await saveConnection(ctx.ownerId, token.accessToken, token.expiresIn, token.longLived);
    return back(`connected=1&connection=${r.connectionId}`);
  } catch (e) {
    console.error('meta callback failed', e);
    return back(`error=${encodeURIComponent((e as Error).message || 'החיבור ל-Meta נכשל')}`);
  }
}
