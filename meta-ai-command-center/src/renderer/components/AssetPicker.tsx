import type { AssetDto, AssetType } from '@shared/types';
import { useApi } from '../lib/api';
import { ASSET_LABEL } from '../lib/format';
import { Select } from './ui';

export function useAssets(types?: AssetType[]) {
  const r = useApi('assets.list');
  const list = (r.data ?? []).filter((a) => !types || types.includes(a.type));
  return { ...r, list };
}

export function AssetPicker({ value, onChange, types, allowEmpty, emptyLabel = 'בחר נכס' }: {
  value: number | null; onChange: (id: number | null, asset: AssetDto | null) => void; types?: AssetType[]; allowEmpty?: boolean; emptyLabel?: string;
}) {
  const { list, loading } = useAssets(types);
  return (
    <Select value={value ?? ''} onChange={(e) => { const id = e.target.value ? Number(e.target.value) : null; onChange(id, list.find((a) => a.id === id) ?? null); }}>
      <option value="" disabled={!allowEmpty}>{loading ? 'טוען…' : list.length ? emptyLabel : 'אין נכסים מחוברים מהסוג הזה'}</option>
      {list.map((a) => <option key={a.id} value={a.id}>{a.name} · {ASSET_LABEL[a.type]}</option>)}
    </Select>
  );
}
