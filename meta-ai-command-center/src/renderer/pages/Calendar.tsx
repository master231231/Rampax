import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useApi } from '../lib/api';
import { CONTENT_LABEL, tone } from '../lib/format';
import { Badge, Button, Card, PageHeader, Spinner } from '../components/ui';

const DAYS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
const key = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

export default function Calendar() {
  const list = useApi('content.list');
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const byDay = useMemo(() => {
    const m = new Map<string, NonNullable<typeof list.data>>();
    for (const c of list.data ?? []) {
      const at = c.publishedAt ?? c.scheduledAt; if (!at) continue;
      const k = key(new Date(at)); m.set(k, [...(m.get(k) ?? []), c]);
    }
    return m;
  }, [list.data]);
  const cells: Array<Date | null> = [];
  for (let i = 0; i < month.getDay(); i++) cells.push(null);
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  for (let d = 1; d <= days; d++) cells.push(new Date(month.getFullYear(), month.getMonth(), d));
  const unscheduled = (list.data ?? []).filter((c) => !c.scheduledAt && !c.publishedAt);

  return (
    <div>
      <PageHeader title="לוח פרסומים" subtitle="פוסטים מתוזמנים ומפורסמים לפי תאריך"
        actions={<>
          <Button variant="ghost" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronRight className="h-4 w-4" /></Button>
          <span className="min-w-32 text-center font-semibold">{month.toLocaleDateString('he-IL', { month: 'long', year: 'numeric' })}</span>
          <Button variant="ghost" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronLeft className="h-4 w-4" /></Button>
        </>} />
      {list.loading ? <Spinner /> : (
        <div className="grid grid-cols-7 gap-1">
          {DAYS.map((d) => <div key={d} className="p-2 text-center text-xs text-muted">{d}</div>)}
          {cells.map((d, i) => (
            <div key={i} className={`min-h-28 rounded-lg border border-line p-1.5 ${d ? 'bg-surface' : 'bg-transparent border-transparent'} ${d && key(d) === key(new Date()) ? 'ring-1 ring-accent' : ''}`}>
              {d && <>
                <div className="text-xs text-muted">{d.getDate()}</div>
                <div className="mt-1 space-y-1">
                  {(byDay.get(key(d)) ?? []).map((c) => (
                    <div key={c.id} className="rounded bg-surface-2 p-1 text-[11px] leading-tight" title={c.body}>
                      <div className="truncate font-medium">{new Date(c.publishedAt ?? c.scheduledAt!).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })} {c.title}</div>
                      <Badge tone={tone.content(c.status)}>{CONTENT_LABEL[c.status]}</Badge>
                    </div>
                  ))}
                </div>
              </>}
            </div>
          ))}
        </div>
      )}
      <Card title={`טיוטות שלא תוזמנו (${unscheduled.length})`} className="mt-4">
        {unscheduled.length === 0 ? <p className="text-sm text-muted">אין.</p> : <ul className="space-y-1 text-sm">{unscheduled.slice(0, 40).map((c) => <li key={c.id}>{c.title} <span className="text-muted">· {c.assetName ?? 'ללא נכס'}</span></li>)}</ul>}
        <p className="mt-2 text-xs text-muted">התזמון מתבצע במסך יצירת פוסטים.</p>
      </Card>
    </div>
  );
}
