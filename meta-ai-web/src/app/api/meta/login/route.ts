// Starts the Meta OAuth redirect (confidential web client). Sets a signed, httpOnly state cookie.
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { requireUser } from '@/lib/server/auth';
import { buildAuthUrl, createState, signState } from '@/lib/meta/oauth';
import { META, META_REDIRECT_URI, APP_URL } from '@/lib/server/env';
import { getSettings } from '@/lib/server/settings';
import { PERMISSIONS } from '@/lib/meta/permissions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  let ctx;
  try { ctx = await requireUser(); } catch { return NextResponse.redirect(`${APP_URL}/login`); }
  if (!META.appId || !META.appSecret) return NextResponse.redirect(`${APP_URL}/connect?error=${encodeURIComponent('האפליקציה של Meta לא הוגדרה בשרת')}`);

  const url = new URL(req.url);
  const extra = (url.searchParams.get('scopes') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const defaults = PERMISSIONS.filter((p) => p.default).map((p) => p.name);
  const allowed = new Set(PERMISSIONS.map((p) => p.name));
  const scopes = Array.from(new Set([...defaults, ...extra.filter((x) => allowed.has(x))]));

  const settings = await getSettings(ctx.ownerId).catch(() => null);
  const configId = settings?.meta?.loginConfigId || META.loginConfigId || undefined;

  const state = createState();
  const signed = signState(state, META.appSecret);
  const authUrl = buildAuthUrl({ appId: META.appId, version: META.graphVersion, redirectUri: META_REDIRECT_URI, signedState: signed, scopes, configId });

  const store = await cookies();
  store.set('meta_oauth_state', signed, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 600 });
  return NextResponse.redirect(authUrl);
}
