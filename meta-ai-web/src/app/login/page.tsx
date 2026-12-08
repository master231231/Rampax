'use client';
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase-browser';

function LoginInner() {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get('next') || '/dashboard';
  const [mode, setMode] = useState<'login' | 'signup'>(params.get('mode') === 'signup' ? 'signup' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(params.get('error'));
  const [info, setInfo] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null); setInfo(null);
    const sb = supabaseBrowser();
    try {
      if (mode === 'signup') {
        const { error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}` } });
        if (error) throw error;
        setInfo('נשלח אליך מייל לאישור ההרשמה. לאחר האישור תוכל להתחבר.');
      } else {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
        router.push(next.startsWith('/') ? next : `/${next}`);
        router.refresh();
      }
    } catch (err) {
      setMsg((err as Error).message || 'הפעולה נכשלה');
    } finally { setBusy(false); }
  }

  const field = 'w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-[var(--text)] outline-none focus:border-[var(--accent)]';
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-6 p-8">
      <div className="text-center">
        <p className="text-sm tracking-widest text-[var(--accent)]">META AI</p>
        <h1 className="text-3xl font-bold">COMMAND CENTER</h1>
        <p className="mt-2 text-sm text-[var(--muted)]">{mode === 'signup' ? 'יצירת חשבון חדש' : 'כניסה לחשבון'}</p>
      </div>
      <form onSubmit={submit} className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
        <label className="text-sm">אימייל
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={field} dir="ltr" autoComplete="email" />
        </label>
        <label className="text-sm">סיסמה
          <input type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} className={field} dir="ltr" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} />
        </label>
        {msg && <div className="rounded-lg border border-[var(--bad)]/40 bg-[var(--bad)]/10 px-3 py-2 text-sm text-[var(--bad)]">{msg}</div>}
        {info && <div className="rounded-lg border border-[var(--good)]/40 bg-[var(--good)]/10 px-3 py-2 text-sm text-[var(--good)]">{info}</div>}
        <button type="submit" disabled={busy} className="mt-1 rounded-lg bg-[var(--accent)] px-4 py-2.5 font-semibold text-white disabled:opacity-60">
          {busy ? '…' : mode === 'signup' ? 'הרשמה' : 'כניסה'}
        </button>
        <button type="button" onClick={() => { setMode(mode === 'signup' ? 'login' : 'signup'); setMsg(null); setInfo(null); }} className="text-sm text-[var(--muted)] hover:text-[var(--accent)]">
          {mode === 'signup' ? 'כבר יש לך חשבון? התחברות' : 'אין לך חשבון? הרשמה'}
        </button>
      </form>
    </main>
  );
}

export default function LoginPage() {
  return <Suspense fallback={null}><LoginInner /></Suspense>;
}
