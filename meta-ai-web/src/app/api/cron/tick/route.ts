// Vercel Cron entry point: claims and runs due jobs for every owner. Guarded by CRON_SECRET.
import { NextResponse } from 'next/server';
import { runDueJobs } from '@/lib/server/tasks';
import { HANDLERS, automationGate } from '@/lib/server/runner';
import { CRON_SECRET } from '@/lib/server/env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function authorized(req: Request) {
  if (!CRON_SECRET) return false;
  const h = req.headers.get('authorization');
  if (h === `Bearer ${CRON_SECRET}`) return true;
  const url = new URL(req.url);
  return url.searchParams.get('secret') === CRON_SECRET;
}

async function run(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const r = await runDueJobs(HANDLERS, { limit: 25, gate: automationGate });
  return NextResponse.json({ ok: true, ...r });
}

export const GET = run;
export const POST = run;
