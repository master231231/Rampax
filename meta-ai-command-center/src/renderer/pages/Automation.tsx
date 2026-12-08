import { useCallback, useState } from 'react';
import { CheckCircle2, Pause, Play, RotateCcw, Square, XCircle, Zap } from 'lucide-react';
import type { TaskDto, TaskStatus } from '@shared/types';
import { call, useApi, useEvent } from '../lib/api';
import { TASK_LABEL, dateTime, tone } from '../lib/format';
import { Badge, Button, Card, Modal, Notice, PageHeader, Stat, Table, Td, useAction } from '../components/ui';
import { MODE_INFO } from './Settings';

const FILTERS: Array<[string, TaskStatus[] | undefined]> = [['הכל', undefined], ['פעילות', ['PENDING', 'RUNNING', 'RETRYING', 'WAITING_FOR_META']], ['ממתינות לאישור', ['WAITING_FOR_USER']], ['נכשלו', ['FAILED']], ['הושלמו', ['COMPLETED']]];

export default function Automation({ onState }: { onState: () => void }) {
  const state = useApi('automation.state');
  const settings = useApi('settings.get');
  const counts = useApi('tasks.counts');
  const [filter, setFilter] = useState(0);
  const tasks = useApi('tasks.list', FILTERS[filter][1]);
  const [logs, setLogs] = useState<{ task: TaskDto; lines: Array<{ at: string; level: string; message: string }> } | null>(null);
  const { busy, run } = useAction();
  const refresh = useCallback(() => { void tasks.reload(); void counts.reload(); }, [tasks, counts]);
  useEvent('task:update', refresh);

  const act = (k: 'automation.start' | 'automation.pause' | 'automation.resume' | 'automation.stop', msg: string) =>
    run(k, async () => { await call(k); await state.reload(); onState(); refresh(); }, msg);
  const st = state.data;

  return (
    <div>
      <PageHeader title="START FULL AUTOMATION" subtitle="הפעלה, השהיה ועצירה של כל האוטומציה – בכל רגע" />
      <Card>
        <div className="flex flex-wrap items-center gap-3">
          <Zap className="h-8 w-8 text-accent" />
          <div className="flex-1">
            <div className="text-lg font-semibold">מצב: <Badge tone={st === 'RUNNING' ? 'good' : st === 'PAUSED' ? 'warn' : 'muted'}>{st === 'RUNNING' ? 'פועל' : st === 'PAUSED' ? 'מושהה' : 'עצור'}</Badge></div>
            <div className="text-sm text-muted">{settings.data && <>{settings.data.automationMode}: {MODE_INFO[settings.data.automationMode]}</>}</div>
          </div>
          {st === 'STOPPED' && <Button variant="primary" busy={busy === 'automation.start'} onClick={() => act('automation.start', 'האוטומציה הופעלה')}><Play className="h-4 w-4" />START</Button>}
          {st === 'RUNNING' && <Button busy={busy === 'automation.pause'} onClick={() => act('automation.pause', 'האוטומציה הושהתה')}><Pause className="h-4 w-4" />PAUSE</Button>}
          {st === 'PAUSED' && <Button variant="primary" busy={busy === 'automation.resume'} onClick={() => act('automation.resume', 'האוטומציה חודשה')}><Play className="h-4 w-4" />RESUME</Button>}
          {st !== 'STOPPED' && <Button variant="danger" busy={busy === 'automation.stop'} onClick={() => act('automation.stop', 'האוטומציה נעצרה')}><Square className="h-4 w-4" />STOP</Button>}
        </div>
        <div className="mt-3"><Notice tone="info">האוטומציה מריצה: בדיקת טוקנים, בדיקות בריאות, משיכת ביצועים, אופטימיזציה לפי כללי התקציב וגיבוי. PAUSE/STOP עוצרים רק משימות של האוטומציה – פעולות שהפעלת ידנית ממשיכות. שום פעולה לא עוקפת החלטות של Meta.</Notice></div>
      </Card>
      <div className="my-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="בביצוע" value={(counts.data?.RUNNING ?? 0) + (counts.data?.RETRYING ?? 0)} />
        <Stat label="ממתינות" value={(counts.data?.PENDING ?? 0) + (counts.data?.WAITING_FOR_META ?? 0)} />
        <Stat label="ממתינות לאישורך" value={counts.data?.WAITING_FOR_USER ?? 0} />
        <Stat label="נכשלו" value={counts.data?.FAILED ?? 0} />
      </div>
      <div className="mb-3 flex flex-wrap gap-2">{FILTERS.map(([l], i) => <Button key={l} variant={i === filter ? 'primary' : 'ghost'} onClick={() => setFilter(i)}>{l}</Button>)}</div>
      <Table head={['#', 'משימה', 'סטטוס', 'התקדמות', 'ניסיונות', 'זמן', '']} empty={!tasks.data?.length}>
        {tasks.data?.map((t) => (
          <tr key={t.id}>
            <Td>{t.id}</Td>
            <Td><button className="text-start hover:underline" onClick={async () => setLogs({ task: t, lines: await call('tasks.logs', t.id) })}>{t.label}</button>{t.error && <div className="max-w-md text-xs text-bad">{t.error}</div>}</Td>
            <Td><Badge tone={tone.task(t.status)}>{TASK_LABEL[t.status]}</Badge></Td>
            <Td><div className="h-1.5 w-24 rounded bg-surface-2"><div className="h-1.5 rounded bg-accent" style={{ width: `${t.progress}%` }} /></div></Td>
            <Td>{t.attempts}/{t.maxAttempts}</Td>
            <Td className="whitespace-nowrap text-xs">{dateTime(t.finishedAt ?? t.startedAt ?? t.runAt)}</Td>
            <Td className="whitespace-nowrap">
              {t.status === 'WAITING_FOR_USER' && <Button variant="primary" busy={busy === 'ap' + t.id} onClick={() => run('ap' + t.id, async () => { await call('tasks.approve', t.id); refresh(); }, 'אושר')}><CheckCircle2 className="h-4 w-4" />אישור</Button>}
              {t.status === 'FAILED' && <Button variant="ghost" onClick={() => run('rt' + t.id, async () => { await call('tasks.retry', t.id); refresh(); }, 'נשלח לניסיון חוזר')}><RotateCcw className="h-4 w-4" /></Button>}
              {!['COMPLETED', 'CANCELLED', 'FAILED'].includes(t.status) && <Button variant="ghost" title="ביטול" onClick={() => run('c' + t.id, async () => { await call('tasks.cancel', t.id); refresh(); }, 'בוטל')}><XCircle className="h-4 w-4" /></Button>}
            </Td>
          </tr>
        ))}
      </Table>
      <Modal open={!!logs} title={`יומן משימה #${logs?.task.id ?? ''}`} onClose={() => setLogs(null)} wide>
        {logs && <>
          {logs.task.requiredPermissions.length > 0 && <p className="mb-2 text-sm">הרשאות נדרשות: <span className="ltr">{logs.task.requiredPermissions.join(', ')}</span></p>}
          <div className="ltr space-y-1 font-mono text-xs">{logs.lines.map((l, i) => <div key={i} className={l.level === 'error' ? 'text-bad' : l.level === 'warn' ? 'text-warn' : ''}>{dateTime(l.at)} [{l.level}] {l.message}</div>)}</div>
          {logs.task.result != null && <pre className="ltr mt-3 whitespace-pre-wrap rounded bg-surface-2 p-2 text-xs">{JSON.stringify(logs.task.result, null, 2)}</pre>}
        </>}
      </Modal>
    </div>
  );
}
