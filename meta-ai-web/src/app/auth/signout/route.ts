import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase-server';
import { APP_URL } from '@/lib/server/env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handler() {
  const sb = await supabaseServer();
  await sb.auth.signOut();
  return NextResponse.redirect(`${APP_URL}/login`);
}
export const GET = handler;
export const POST = handler;
