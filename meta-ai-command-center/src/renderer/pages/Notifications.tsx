import { CheckCheck, X } from 'lucide-react';
import type { NotificationDto } from '@shared/types';
import { call } from '../lib/api';
import { dateTime } from '../lib/format';

const SEV: Record<string, string> = { info: 'border-info/40', success: 'border-good/40', warning: 'border-warn/40', error: 'border-bad/50' };

export default function NotificationsPanel({ items, onClose, onChange }: { items: NotificationDto[]; onClose: () => void; onChange: () => void }) {
  return (
    <div className="fixed left-4 top-14 z-40 flex max-h-[75vh] w-96 flex-col rounded-xl border border-line bg-surface shadow-2xl fade-in">
      <div className="flex items-center justify-between border-b border-line p-3">
        <b>התראות</b>
        <div className="flex gap-1">
          <button className="rounded p-1 hover:bg-surface-2" title="סימון הכל כנקרא" onClick={async () => { await call('notifications.markRead'); onChange(); }}><CheckCheck className="h-4 w-4" /></button>
          <button className="rounded p-1 hover:bg-surface-2" aria-label="סגירה" onClick={onClose}><X className="h-4 w-4" /></button>
        </div>
      </div>
      <div className="overflow-auto p-2">
        {items.length === 0 ? <p className="p-4 text-center text-sm text-muted">אין התראות</p> : items.map((n) => (
          <button key={n.id} className={`mb-2 block w-full rounded-lg border-s-4 bg-surface-2 p-2 text-start text-sm ${SEV[n.severity]} ${n.read ? 'opacity-60' : ''}`}
            onClick={async () => { if (!n.read) { await call('notifications.markRead', n.id); onChange(); } }}>
            <div className="font-medium">{n.title}</div>
            <div className="text-xs text-muted">{n.body}</div>
            <div className="mt-1 text-[10px] text-muted">{dateTime(n.createdAt)}</div>
          </button>
        ))}
      </div>
    </div>
  );
}
