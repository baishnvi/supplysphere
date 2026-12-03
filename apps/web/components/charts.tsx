'use client';

import { cn, formatNumber } from '@/lib/format';

export interface BarDatum {
  label: string;
  value: number;
  hint?: string;
  tone?: 'brand' | 'amber' | 'rose' | 'emerald';
}

const barTones = {
  brand: 'bg-brand-500',
  amber: 'bg-amber-500',
  rose: 'bg-rose-500',
  emerald: 'bg-emerald-500',
};

export function BarChart({ data, height = 180, valueFormatter = formatNumber }: { data: BarDatum[]; height?: number; valueFormatter?: (value: number) => string }) {
  const max = Math.max(...data.map((row) => row.value), 1);
  if (!data.length) return <p className="px-4 py-8 text-center text-sm text-ink-400">No data</p>;
  return (
    <div className="px-4 pb-3 pt-5">
      <div className="flex items-end gap-2" style={{ height }}>
        {data.map((row) => {
          const heightPercent = Math.max((row.value / max) * 100, row.value > 0 ? 3 : 1);
          return (
            <div key={`${row.label}-${row.hint ?? ''}`} className="group flex min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
              <span className="text-[10px] font-medium text-ink-500 opacity-0 transition group-hover:opacity-100">
                {valueFormatter(row.value)}
              </span>
              <div
                className={cn('w-full max-w-12 rounded-t-md transition group-hover:brightness-95', barTones[row.tone ?? 'brand'])}
                style={{ height: `${heightPercent}%` }}
                title={`${row.label}: ${valueFormatter(row.value)}${row.hint ? ` — ${row.hint}` : ''}`}
              />
              <span className="max-w-full truncate text-[10px] text-ink-400">{row.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface LineSeries {
  name: string;
  color: string;
  points: number[];
}

export function LineChart({
  labels,
  series,
  height = 200,
  valueFormatter = formatNumber,
}: {
  labels: string[];
  series: LineSeries[];
  height?: number;
  valueFormatter?: (value: number) => string;
}) {
  const all = series.flatMap((entry) => entry.points);
  const max = Math.max(...all, 1);
  const width = 640;
  const padding = { top: 12, right: 12, bottom: 26, left: 32 };
  const innerWidth = width - padding.left - padding.right;
  const innerHeight = height - padding.top - padding.bottom;
  const step = labels.length > 1 ? innerWidth / (labels.length - 1) : 0;
  const x = (index: number) => padding.left + index * step;
  const y = (value: number) => padding.top + innerHeight - (value / max) * innerHeight;
  if (!labels.length) return <p className="px-4 py-8 text-center text-sm text-ink-400">No data</p>;
  return (
    <div className="px-4 pb-3">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" aria-label="Trend chart">
        {[0, 0.25, 0.5, 0.75, 1].map((ratio) => (
          <g key={ratio}>
            <line
              x1={padding.left}
              x2={width - padding.right}
              y1={padding.top + innerHeight * ratio}
              y2={padding.top + innerHeight * ratio}
              stroke="#e7edf4"
              strokeWidth={1}
            />
            <text x={4} y={padding.top + innerHeight * ratio + 3} fontSize={9} fill="#8aa3c2">
              {valueFormatter(max * (1 - ratio))}
            </text>
          </g>
        ))}
        {series.map((entry) => (
          <g key={entry.name}>
            <polyline
              fill="none"
              stroke={entry.color}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              points={entry.points.map((value, index) => `${x(index)},${y(value)}`).join(' ')}
            />
            {entry.points.map((value, index) => (
              <circle key={`${entry.name}-${index}`} cx={x(index)} cy={y(value)} r={2.6} fill={entry.color}>
                <title>{`${entry.name} ${labels[index]}: ${valueFormatter(value)}`}</title>
              </circle>
            ))}
          </g>
        ))}
        {labels.map((label, index) => (
          <text key={label} x={x(index)} y={height - 8} textAnchor="middle" fontSize={9} fill="#6685a8">
            {label}
          </text>
        ))}
      </svg>
      <div className="mt-1 flex flex-wrap justify-center gap-4">
        {series.map((entry) => (
          <span key={entry.name} className="inline-flex items-center gap-1.5 text-[11px] text-ink-500">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: entry.color }} />
            {entry.name}
          </span>
        ))}
      </div>
    </div>
  );
}

export function ProgressBar({
  value,
  max = 100,
  tone = 'brand',
  label,
}: {
  value: number;
  max?: number;
  tone?: 'brand' | 'amber' | 'rose' | 'emerald';
  label?: string;
}) {
  const percent = Math.min(Math.max((value / (max || 1)) * 100, 0), 100);
  return (
    <div>
      {label ? (
        <div className="mb-1 flex justify-between text-[11px] text-ink-500">
          <span>{label}</span>
          <span>{formatNumber(value)}</span>
        </div>
      ) : null}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink-100" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
        <div className={cn('h-full rounded-full', barTones[tone])} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

export function Donut({ segments, total, label }: { segments: Array<{ label: string; value: number; color: string }>; total?: number; label?: string }) {
  const sum = total ?? segments.reduce((acc, segment) => acc + segment.value, 0);
  let offset = 25;
  const radius = 38;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className="flex flex-wrap items-center gap-5 px-4 py-4">
      <svg viewBox="0 0 100 100" className="h-28 w-28 -rotate-90" role="img" aria-label={label ?? 'Distribution'}>
        <circle cx="50" cy="50" r={radius} fill="none" stroke="#eaeff6" strokeWidth="12" />
        {segments.map((segment) => {
          const fraction = sum > 0 ? segment.value / sum : 0;
          const dash = fraction * circumference;
          const element = (
            <circle
              key={segment.label}
              cx="50"
              cy="50"
              r={radius}
              fill="none"
              stroke={segment.color}
              strokeWidth="12"
              strokeDasharray={`${dash} ${circumference - dash}`}
              strokeDashoffset={offset}
              strokeLinecap="butt"
            />
          );
          offset -= dash;
          return element;
        })}
      </svg>
      <ul className="space-y-1.5 text-xs">
        {segments.map((segment) => (
          <li key={segment.label} className="flex items-center gap-2 text-ink-600">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: segment.color }} />
            <span className="min-w-24">{segment.label}</span>
            <span className="font-medium text-ink-900">{formatNumber(segment.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
