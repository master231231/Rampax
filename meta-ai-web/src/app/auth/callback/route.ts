// Supabase auth redirect: exchanges the email/OAuth code for a session, then lands on the app.
import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase-server';
import { APP_URL } from '@/lib/server/env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const next = url.searchParams.get('next') || '/dashboard';
  if (code) {
    const sb = await supabaseServer();
    const { error } = await sb.auth.exchangeCodeForSession(code);
    if (error) return NextResponse.redirect(`${APP_URL}/login?error=${encodeURIComponent(error.message)}`);
  }
  return NextResponse.redirect(`${APP_URL}${next.startsWith('/') ? next : `/${next}`}`);
}
