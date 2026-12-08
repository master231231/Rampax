import Link from 'next/link';
import { currentUser } from '@/lib/supabase-server';
import { redirect } from 'next/navigation';

export default async function Home() {
  const user = await currentUser();
  if (user) redirect('/dashboard');
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col items-center justify-center gap-6 p-8 text-center">
      <div>
        <p className="text-sm tracking-widest text-[var(--accent)]">META AI</p>
        <h1 className="text-4xl font-bold">COMMAND CENTER</h1>
      </div>
      <p className="text-[var(--muted)]">
        מחלקת שיווק, קריאייטיב ופרסום אוטונומית לנכסי Meta – דרך ממשקים רשמיים בלבד.
        התחברות מאובטחת, קמפיינים נוצרים מושהים, וכל פעולה נרשמת.
      </p>
      <div className="flex gap-3">
        <Link href="/login" className="rounded-lg bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--accent-ink)]">כניסה</Link>
        <Link href="/login?mode=signup" className="rounded-lg border border-[var(--border)] px-5 py-2.5 font-semibold">הרשמה</Link>
      </div>
    </main>
  );
}
