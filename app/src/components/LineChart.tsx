import { useId, useMemo, useState } from 'react';

export type Series = { name: string; color: string; values: (number | null)[] };

/**
 * A plain SVG line chart: one y-axis, 2px lines, a legend plus a label at each
 * line's end, and a crosshair tooltip on hover. Text stays in ink colours; only
 * the marks carry the series colour. The page shows the same numbers as a table.
 *
 * Colours used by callers (validated with the dataviz palette checker, light
 * surface): this year #2F6BA8, last year #B8862E.
 */
export default function LineChart({ series, labels, tickEvery = 1, format, height = 240, title }: {
  series: Series[];
  labels: string[];           // one per x position
  tickEvery?: number;         // label every Nth x position
  format: (n: number) => string;
  height?: number;
  title: string;
}) {
  const id = useId();
  const [hover, setHover] = useState<number | null>(null);
  const W = 720, H = height, L = 64, R = 92, T = 14, B = 26;
  const n = labels.length;

  const max = useMemo(() => {
    const m = Math.max(0, ...series.flatMap((s) => s.values.filter((v): v is number => v !== null)));
    if (!m) return 1;
    const step = 10 ** Math.floor(Math.log10(m));
    return Math.ceil(m / step) * step;
  }, [series]);

  const x = (i: number) => L + (n <= 1 ? 0 : (i * (W - L - R)) / (n - 1));
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const ticks = [0, max / 4, max / 2, (3 * max) / 4, max];

  const path = (vals: (number | null)[]) => {
    let d = '', pen = false;
    vals.forEach((v, i) => {
      if (v === null) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const lastPoint = (vals: (number | null)[]) => {
    for (let i = vals.length - 1; i >= 0; i--) if (vals[i] !== null) return i;
    return -1;
  };

  return (
    <figure className="chart" aria-labelledby={`${id}-t`}>
      <figcaption className="chart-head">
        <span id={`${id}-t`} className="chart-title">{title}</span>
        {series.length > 1 && (
          <span className="chart-legend">
            {series.map((s) => (
              <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>
            ))}
          </span>
        )}
      </figcaption>
      <div className="chart-plot">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} onMouseLeave={() => setHover(null)}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="grid" />
              <text x={L - 8} y={y(t)} className="axis" textAnchor="end" dominantBaseline="middle">{format(t)}</text>
            </g>
          ))}
          {labels.map((lab, i) => (i % tickEvery === 0 ? (
            <text key={i} x={x(i)} y={H - 6} className="axis" textAnchor="middle">{lab}</text>
          ) : null))}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} className="crosshair" />}
          {series.map((s) => {
            const end = lastPoint(s.values);
            return (
              <g key={s.name}>
                <path d={path(s.values)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                {end >= 0 && (
                  <text x={x(end) + 8} y={y(s.values[end]!)} className="end-label" dominantBaseline="middle">{s.name}</text>
                )}
                {hover !== null && s.values[hover] !== null && (
                  <circle cx={x(hover)} cy={y(s.values[hover]!)} r={4.5} fill={s.color} stroke="#fff" strokeWidth={2} />
                )}
              </g>
            );
          })}
          {labels.map((_, i) => (
            <rect key={i} x={x(i) - (W - L - R) / Math.max(n - 1, 1) / 2} y={T} height={H - T - B}
              width={(W - L - R) / Math.max(n - 1, 1)} fill="transparent" onMouseEnter={() => setHover(i)} />
          ))}
        </svg>
        {hover !== null && (
          <div className="chart-tip" style={{ left: `${(x(hover) / W) * 100}%` }}>
            <strong>{labels[hover]}</strong>
            {series.map((s) => (
              <span key={s.name}><i style={{ background: s.color }} />{s.name}: {s.values[hover] === null ? '—' : format(s.values[hover]!)}</span>
            ))}
          </div>
        )}
      </div>
    </figure>
  );
}

export const THIS_YEAR = '#2F6BA8';
export const LAST_YEAR = '#B8862E';
