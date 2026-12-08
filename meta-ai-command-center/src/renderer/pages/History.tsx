import { useState } from 'react';
import { useApi } from '../lib/api';
import { dateTime } from '../lib/format';
import { Badge, Input, PageHeader, Spinner, Table, Td } from '../components/ui';

export default function HistoryPage() {
  const [q, setQ] = useState('');
  const list = useApi('audit.list', q);
  return (
    <div>
      <PageHeader title="היסטוריית פעילות" subtitle="כל פעולה – של משתמש או של האוטומציה – נרשמת. טוקנים וסודות מוסתרים ביומן." />
      <Input className="mb-3 max-w-sm" placeholder="חיפוש פעולה / יעד" value={q} onChange={(e) => setQ(e.target.value)} />
      {list.loading && !list.data ? <Spinner /> : (
        <Table head={['זמן', 'מבצע', 'פעולה', 'יעד', 'תוצאה', 'פרטים']} empty={!list.data?.length}>
          {list.data?.map((a) => (
            <tr key={a.id}>
              <Td className="whitespace-nowrap">{dateTime(a.at)}</Td>
              <Td><Badge tone={a.actor === 'automation' ? 'accent' : 'muted'}>{a.actor === 'automation' ? 'אוטומציה' : a.actor === 'user' ? 'משתמש' : a.actor}</Badge></Td>
              <Td className="ltr">{a.action}</Td>
              <Td className="ltr text-xs">{a.target ?? ''}</Td>
              <Td><Badge tone={a.outcome === 'success' ? 'good' : a.outcome === 'failure' ? 'bad' : 'info'}>{a.outcome === 'success' ? 'הצליח' : a.outcome === 'failure' ? 'נכשל' : 'מידע'}</Badge></Td>
              <Td>{a.details ? <details><summary className="cursor-pointer text-xs text-muted">הצג</summary><pre className="ltr max-w-md whitespace-pre-wrap text-xs">{JSON.stringify(a.details, null, 2)}</pre></details> : null}</Td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}
