import { NextResponse } from 'next/server';
import { dispatch, ValidationError } from '@/lib/server/rpc';
import { requireUser, Unauthorized } from '@/lib/server/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  let ctx;
  try { ctx = await requireUser(); } catch { return NextResponse.json({ error: 'לא מחובר' }, { status: 401 }); }
  let body: { channel?: string; args?: unknown[] };
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'גוף הבקשה אינו JSON תקין' }, { status: 400 }); }
  const channel = body?.channel;
  const args = Array.isArray(body?.args) ? body!.args! : [];
  if (typeof channel !== 'string') return NextResponse.json({ error: 'חסר שם ערוץ' }, { status: 400 });
  try {
    const data = await dispatch(ctx, channel, args);
    return NextResponse.json({ data: data ?? null });
  } catch (e) {
    if (e instanceof ValidationError) return NextResponse.json({ error: (e as Error).message }, { status: 400 });
    if (e instanceof Unauthorized) return NextResponse.json({ error: (e as Error).message }, { status: 401 });
    console.error(`rpc ${channel} failed`, e);
    return NextResponse.json({ error: (e as Error).message || 'שגיאת שרת' }, { status: 500 });
  }
}
