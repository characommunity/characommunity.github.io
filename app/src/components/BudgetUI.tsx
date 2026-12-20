import { money } from '../lib/offerings';

/** Whole dollars for big figures; cents stay in tables. */
export const dollars = (n: number) => money(n).replace(/\.\d\d$/, '');

/**
 * How far through `year` today is, 0–1. A past year is 1, a future one 0. The
 * meters draw this as a tick, so "62% spent" reads against "70% of the year gone".
 */
export function yearElapsed(year: number, today = new Date()) {
  const start = new Date(year, 0, 1).getTime(), end = new Date(year + 1, 0, 1).getTime();
  return Math.min(1, Math.max(0, (today.getTime() - start) / (end - start)));
}

export type Tone = 'none' | 'ok' | 'near' | 'over';

/** ok under 85%, near up to 100%, over past it; none when there is no budget. */
export function toneOf(spent: number, budget: number): Tone {
  if (!budget) return 'none';
  const r = spent / budget;
  return r > 1 ? 'over' : r >= 0.85 ? 'near' : 'ok';
}

export const pctText = (spent: number, budget: number) => (budget ? `${Math.round((spent / budget) * 100)}%` : '—');

/** Spent against budget as a bar, with an optional pace tick. */
export function Meter({ spent, budget, pace, size = 'md', label }: {
  spent: number; budget: number; pace?: number; size?: 'sm' | 'md' | 'lg'; label?: string;
}) {
  const tone = toneOf(spent, budget);
  const fill = budget ? Math.min(1, spent / budget) : spent ? 1 : 0;
  return (
    <div className={`meter ${size} ${tone}`} role="meter" aria-valuemin={0} aria-valuemax={budget || 1}
      aria-valuenow={spent} aria-label={label ?? `${money(spent)} of ${money(budget)}`}>
      <i style={{ width: `${fill * 100}%` }} />
      {pace !== undefined && pace > 0 && pace < 1 && budget > 0 && (
        <b style={{ left: `${pace * 100}%` }} title={`${Math.round(pace * 100)}% of the year has passed`} />
      )}
    </div>
  );
}

/** Headline figure with a short line under it and, optionally, a meter. */
export function Kpi({ label, value, sub, tone, children }: {
  label: string; value: string; sub?: React.ReactNode; tone?: Tone; children?: React.ReactNode;
}) {
  return (
    <div className={`card kpi${tone && tone !== 'none' ? ` ${tone}` : ''}`}>
      <span className="kpi-label">{label}</span>
      <strong className="kpi-value">{value}</strong>
      {children}
      {sub && <span className="kpi-sub">{sub}</span>}
    </div>
  );
}

/** Remaining money, worded for the reader: "$120 left" or "$40 over". */
export function Left({ spent, budget }: { spent: number; budget: number }) {
  if (!budget) return <span className="faint">No budget</span>;
  const left = budget - spent;
  return left >= 0
    ? <span className="left ok">{dollars(left)} left</span>
    : <span className="left over">{dollars(-left)} over</span>;
}

/** Few years, so chips beat a dropdown; falls back to a select past six. */
export function YearTabs({ years, value, onChange, label = 'Year' }: {
  years: number[]; value: number | null; onChange: (y: number) => void; label?: string;
}) {
  if (years.length > 6) {
    return (
      <select value={value ?? ''} aria-label={label} onChange={(e) => onChange(Number(e.target.value))}>
        {years.map((y) => <option key={y} value={y}>{y}</option>)}
      </select>
    );
  }
  return (
    <div className="seg" role="tablist" aria-label={label}>
      {years.map((y) => (
        <button key={y} type="button" role="tab" aria-selected={y === value} className={y === value ? 'on' : ''}
          onClick={() => onChange(y)}>{y}</button>
      ))}
    </div>
  );
}

export function Legend({ pace }: { pace: boolean }) {
  return (
    <div className="meter-legend small">
      <span><i className="sw ok" />Under 85%</span>
      <span><i className="sw near" />85–100%</span>
      <span><i className="sw over" />Over budget</span>
      {pace && <span><i className="sw pace" />Where the year is today</span>}
    </div>
  );
}
