'use client';
// Client entry for the ported SPA. Mounts only after hydration so the History-based
// router reads the real URL without an SSR/client path mismatch.
import { useEffect, useState } from 'react';
import { RouterProvider } from './router';
import { ToastProvider } from './components/ui';
import App from './App';

export default function Shell() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  if (!mounted) return <div className="grid min-h-screen place-items-center text-[var(--muted)]">טוען…</div>;
  return (
    <RouterProvider>
      <ToastProvider>
        <App />
      </ToastProvider>
    </RouterProvider>
  );
}
