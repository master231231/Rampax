import { useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useNavigate } from './router';
import {
  Activity, BarChart3, Bell, Bot, Brush, CalendarDays, FileText, Film, Gauge, History, Image, LayoutDashboard, Link2,
  LogOut, MessageCircle, Moon, PenSquare, Rocket, Settings as SettingsIcon, ShieldCheck, Sun, TrendingUp, Users, Wallet, Zap,
} from 'lucide-react';
import { call, inElectron, useApi, useEvent } from './lib/api';
import { Badge } from './components/ui';
import Dashboard from './pages/Dashboard';
import Assets from './pages/Assets';
import Connect from './pages/Connect';
import PageBuilder from './pages/PageBuilder';
import Director from './pages/Director';
import Branding from './pages/Branding';
import Posts from './pages/Posts';
import Images from './pages/Images';
import Videos from './pages/Videos';
import Calendar from './pages/Calendar';
import Campaigns from './pages/Campaigns';
import Audience from './pages/Audience';
import Optimization from './pages/Optimization';
import WhatsApp from './pages/WhatsApp';
import Checks from './pages/Checks';
import Reports from './pages/Reports';
import HistoryPage from './pages/History';
import Settings from './pages/Settings';
import Automation from './pages/Automation';
import Wizard from './pages/Wizard';
import NotificationsPanel from './pages/Notifications';
import type { AutomationState } from '@/lib/types';

export const NAV = [
  { to: '/dashboard', label: 'לוח בקרה', icon: LayoutDashboard },
  { to: '/assets', label: 'חשבונות ונכסים', icon: Users },
  { to: '/connect', label: 'חיבור חשבונות', icon: Link2 },
  { to: '/page-builder', label: 'הקמת דפים', icon: Rocket },
  { to: '/director', label: 'AI Marketing Director', icon: Bot },
  { to: '/branding', label: 'מעבדת מיתוג', icon: Brush },
  { to: '/posts', label: 'יצירת פוסטים', icon: PenSquare },
  { to: '/images', label: 'יצירת תמונות', icon: Image },
  { to: '/videos', label: 'יצירת סרטונים', icon: Film },
  { to: '/calendar', label: 'לוח פרסומים', icon: CalendarDays },
  { to: '/campaigns', label: 'מנהל קמפיינים', icon: Wallet },
  { to: '/audience', label: 'צמיחת קהל', icon: TrendingUp },
  { to: '/optimization', label: 'אופטימיזציה', icon: Gauge },
  { to: '/whatsapp', label: 'WhatsApp Business', icon: MessageCircle },
  { to: '/checks', label: 'בדיקות ואימות', icon: ShieldCheck },
  { to: '/reports', label: 'דוחות', icon: BarChart3 },
  { to: '/history', label: 'היסטוריית פעילות', icon: History },
  { to: '/settings', label: 'הגדרות', icon: SettingsIcon },
] as const;

const STATE_LABEL: Record<AutomationState, { t: string; tone: 'good' | 'warn' | 'muted' }> = {
  RUNNING: { t: 'אוטומציה פעילה', tone: 'good' }, PAUSED: { t: 'אוטומציה מושהית', tone: 'warn' }, STOPPED: { t: 'אוטומציה כבויה', tone: 'muted' },
};

export default function App() {
  const settings = useApi('settings.get');
  const automation = useApi('automation.state');
  const notifs = useApi('notifications.list');
  const [showNotifs, setShowNotifs] = useState(false);
  const navigate = useNavigate();
  useEvent('notification:new', () => void notifs.reload());
  useEvent('task:update', () => void automation.reload());

  const theme = settings.data?.theme ?? 'dark';
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => {
    if (settings.data && !settings.data.setupCompleted) navigate('/wizard');
  }, [settings.data, navigate]);

  const unread = (notifs.data ?? []).filter((n) => !n.read).length;
  const st = STATE_LABEL[automation.data ?? 'STOPPED'];

  return (
    <div className="flex h-full">
      <aside className="flex w-64 shrink-0 flex-col border-e border-line bg-surface">
        <div className="border-b border-line px-4 py-4">
          <div className="text-xs font-semibold tracking-widest text-accent">META AI</div>
          <div className="text-lg font-bold leading-tight">COMMAND CENTER</div>
        </div>
        <nav className="flex-1 overflow-y-auto p-2">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} className={({ isActive }) => `mb-0.5 flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition ${isActive ? 'bg-accent/15 font-semibold text-accent' : 'text-ink hover:bg-surface-2'}`}>
              <Icon className="h-4 w-4 shrink-0" />{label}
            </NavLink>
          ))}
        </nav>
        <NavLink to="/automation" className="m-3 flex items-center justify-center gap-2 rounded-lg bg-accent px-3 py-2.5 text-sm font-bold text-white hover:opacity-90">
          <Zap className="h-4 w-4" /> START FULL AUTOMATION
        </NavLink>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-line bg-surface px-5">
          <div className="flex items-center gap-3 text-sm">
            <Badge tone={st.tone}><Activity className="h-3 w-3" />{st.t}</Badge>
            {settings.data && <Badge tone="muted">מצב: {settings.data.automationMode === 'MANUAL' ? 'ידני' : settings.data.automationMode === 'ASSISTED' ? 'מסייע' : 'טייס אוטומטי'}</Badge>}
            {!inElectron() && <Badge tone="bad">תצוגה בלבד – לא בתוך התוכנה</Badge>}
          </div>
          <div className="flex items-center gap-2">
            <button aria-label="החלפת ערכת צבעים" className="rounded-lg p-2 hover:bg-surface-2"
              onClick={async () => { const t = theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = t; settings.setData(await call('settings.update', { theme: t })); }}>
              {theme === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
            </button>
            <button aria-label="התראות" className="relative rounded-lg p-2 hover:bg-surface-2" onClick={() => setShowNotifs((v) => !v)}>
              <Bell className="h-5 w-5" />
              {unread > 0 && <span className="absolute -top-0.5 -start-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-bad px-1 text-[10px] font-bold text-white">{unread}</span>}
            </button>
            <NavLink to="/reports" className="rounded-lg p-2 hover:bg-surface-2" aria-label="דוחות"><FileText className="h-5 w-5" /></NavLink>
            <a href="/auth/signout" className="rounded-lg p-2 hover:bg-surface-2" aria-label="יציאה" title="יציאה"><LogOut className="h-5 w-5" /></a>
          </div>
        </header>
        {showNotifs && <NotificationsPanel items={notifs.data ?? []} onClose={() => setShowNotifs(false)} onChange={() => void notifs.reload()} />}
        <main className="min-h-0 flex-1 overflow-y-auto p-6">
          <Routes>
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/assets" element={<Assets />} />
            <Route path="/connect" element={<Connect />} />
            <Route path="/page-builder" element={<PageBuilder />} />
            <Route path="/director" element={<Director />} />
            <Route path="/branding" element={<Branding />} />
            <Route path="/posts" element={<Posts />} />
            <Route path="/images" element={<Images />} />
            <Route path="/videos" element={<Videos />} />
            <Route path="/calendar" element={<Calendar />} />
            <Route path="/campaigns" element={<Campaigns />} />
            <Route path="/audience" element={<Audience />} />
            <Route path="/optimization" element={<Optimization />} />
            <Route path="/whatsapp" element={<WhatsApp />} />
            <Route path="/checks" element={<Checks />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/settings" element={<Settings onSaved={(s) => settings.setData(s)} />} />
            <Route path="/automation" element={<Automation onState={() => void automation.reload()} />} />
            <Route path="/wizard" element={<Wizard onDone={(s) => { settings.setData(s); navigate('/dashboard'); }} />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
