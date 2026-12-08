// Hosts the authenticated single-page app for every in-app route (/dashboard, /assets, …).
// More specific routes (/login, /auth, /api) take precedence; '/' is served by app/page.tsx.
import Shell from '@/spa/Shell';

export const dynamic = 'force-dynamic';

export default function AppRoute() {
  return <Shell />;
}
