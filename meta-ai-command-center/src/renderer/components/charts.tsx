// Chart wrappers. One axis per chart, thin marks, recessive grid, colors from CSS tokens.
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

const axis = { stroke: 'var(--muted)', fontSize: 11, tickLine: false, axisLine: false } as const;
const tooltipStyle = { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', fontSize: 12 };

export function LineSeries({ data, x, series, height = 220, format }: {
  data: Array<Record<string, unknown>>; x: string; series: Array<{ key: string; label: string; slot?: 1 | 2 | 3 }>; height?: number; format?: (v: number) => string;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
        <CartesianGrid stroke="var(--grid)" vertical={false} />
        <XAxis dataKey={x} {...axis} reversed minTickGap={24} />
        <YAxis {...axis} orientation="right" width={48} tickFormatter={format} />
        <Tooltip contentStyle={tooltipStyle} formatter={(v) => (format ? format(Number(v)) : String(v))} cursor={{ stroke: 'var(--muted)', strokeDasharray: '3 3' }} />
        {series.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} />}
        {series.map((s) => <Line key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={`var(--series-${s.slot ?? 1})`} strokeWidth={2} dot={false} activeDot={{ r: 4 }} connectNulls />)}
      </LineChart>
    </ResponsiveContainer>
  );
}

export function Bars({ data, x, series, height = 220, format, layout = 'horizontal' }: {
  data: Array<Record<string, unknown>>; x: string; series: Array<{ key: string; label: string; slot?: 1 | 2 | 3 }>; height?: number; format?: (v: number) => string; layout?: 'horizontal' | 'vertical';
}) {
  const vertical = layout === 'vertical';
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} layout={layout} margin={{ top: 8, right: 8, bottom: 0, left: 8 }} barGap={2}>
        <CartesianGrid stroke="var(--grid)" vertical={vertical} horizontal={!vertical} />
        {vertical
          ? <><XAxis type="number" {...axis} reversed tickFormatter={format} /><YAxis type="category" dataKey={x} {...axis} orientation="right" width={140} /></>
          : <><XAxis dataKey={x} {...axis} reversed /><YAxis {...axis} orientation="right" width={48} tickFormatter={format} /></>}
        <Tooltip contentStyle={tooltipStyle} formatter={(v) => (format ? format(Number(v)) : String(v))} cursor={{ fill: 'var(--surface-2)' }} />
        {series.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} />}
        {series.map((s) => <Bar key={s.key} dataKey={s.key} name={s.label} fill={`var(--series-${s.slot ?? 1})`} radius={vertical ? [4, 0, 0, 4] : [4, 4, 0, 0]} maxBarSize={28} />)}
      </BarChart>
    </ResponsiveContainer>
  );
}
