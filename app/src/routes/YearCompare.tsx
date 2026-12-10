import { useEffect, useRef, useState } from 'react';
import { errMessage } from '../lib/api';
import { budgetYears } from '../lib/budget';
import { byMonth, loadLedger, totalBy, type LedgerRow } from '../lib/ledger';
import { money, offeringTotals, type SundayTotal } from '../lib/offerings';
import LineChart, { LAST_YEAR, THIS_YEAR } from '../components/LineChart.tsx';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (n: number) => money(n).replace(/\.\d\d$/, '');

type YearData = { spending: LedgerRow[]; offerings: SundayTotal[] };

/**
 * The same category spelled differently across years ("Womens Ministry" vs
 * "Women's Ministry", "&" vs "and") is one category.
 */
const sameCategory = (name: string) =>
  name.toLowerCase().replace(/['’]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();

function change(a: number, b: number) {
  if (!b) return a ? 'new' : '—';
  const p = Math.round(((a - b) / b) * 100);
  return `${p > 0 ? '+' : ''}${p}%`;
}

/**
 * Two years side by side: spending and offerings month by month, and spending
 * by category. Categories are matched by name; 2027 renamed several, so a
 * renamed one shows as present in one year only.
 */
export default function YearCompare() {
  const now = new Date().getFullYear();
  const [years, setYears] = useState<number[]>([now, now - 1]);
  const [a, setA] = useState(now);
  const [b, setB] = useState(now - 1);
  const [data, setData] = useState<Record<number, YearData>>({});
  const [error, setError] = useState<string | null>(null);
  const requested = useRef(new Set<number>());

  useEffect(() => {
    budgetYears().then((ys) => setYears([...new Set([now, now - 1, now - 2, ...ys])].sort((x, y) => y - x))).catch(() => {});
  }, [now]);

  useEffect(() => {
    for (const y of [a, b]) {
      if (requested.current.has(y)) continue;
      requested.current.add(y);
      Promise.all([loadLedger(y), offeringTotals(`${y}-01-01`, `${y}-12-31`)])
        .then(([spending, offerings]) => setData((d) => ({ ...d, [y]: { spending, offerings } })))
        .catch((e) => setError(errMessage(e)));
    }
  }, [a, b]);

  const A = data[a], B = data[b];
  const offeringMonths = (d: YearData) => {
    const out = Array<number>(12).fill(0);
    for (const t of d.offerings) out[Number(t.sunday.slice(5, 7)) - 1] += t.total;
    return out;
  };

  return (
    <div className="stack">
      <div className="row-head">
        <h1>Dashboard</h1>
        <div className="actions">
          <select value={a} aria-label="Year" onChange={(e) => setA(Number(e.target.value))}>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          <span className="muted">vs</span>
          <select value={b} aria-label="Compared with" onChange={(e) => setB(Number(e.target.value))}>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
      </div>
      {error && <div className="errors">{error}</div>}

      {!A || !B ? <p className="muted">Loading…</p> : (() => {
        const sa = byMonth(A.spending), sb = byMonth(B.spending);
        const oa = offeringMonths(A), ob = offeringMonths(B);
        const key = (r: LedgerRow) => sameCategory(r.category ?? 'No category');
        const ca = totalBy(A.spending, key);
        const cb = totalBy(B.spending, key);
        // Show each category under the name the newer year uses.
        const label = new Map<string, string>();
        for (const r of [...B.spending, ...A.spending]) label.set(key(r), r.category ?? 'No category');
        const cats = [...new Set([...ca.keys(), ...cb.keys()])]
          .sort((x, y) => (ca.get(y) ?? 0) + (cb.get(y) ?? 0) - (ca.get(x) ?? 0) - (cb.get(x) ?? 0));
        const sum = (xs: number[]) => xs.reduce((s, v) => s + v, 0);
        const series = (va: number[], vb: number[]) => [
          { name: String(a), color: THIS_YEAR, values: va },
          { name: String(b), color: LAST_YEAR, values: vb },
        ];
        return (
          <>
            <div className="stats">
              <div className="card stat"><span className="muted small">Spent</span><strong>{money(sum(sa))}</strong>
                <span className="hint">{change(sum(sa), sum(sb))} vs {money(sum(sb))} in {b}</span></div>
              <div className="card stat"><span className="muted small">Offerings</span><strong>{money(sum(oa))}</strong>
                <span className="hint">{change(sum(oa), sum(ob))} vs {money(sum(ob))} in {b}</span></div>
            </div>
            <div className="card"><LineChart title="Spending by month" labels={MONTHS} format={short} series={series(sa, sb)} /></div>
            <div className="card"><LineChart title="Offerings by month" labels={MONTHS} format={short} series={series(oa, ob)} /></div>

            <div className="card scroll">
              <h2>By month</h2>
              <table className="list">
                <thead><tr><th>Month</th><th className="num">Spent {a}</th><th className="num">Spent {b}</th>
                  <th className="num">Offerings {a}</th><th className="num">Offerings {b}</th></tr></thead>
                <tbody>
                  {MONTHS.map((m, i) => (
                    <tr key={m}>
                      <td data-label="Month">{m}</td>
                      <td data-label={`Spent ${a}`} className="num">{money(sa[i])}</td>
                      <td data-label={`Spent ${b}`} className="num">{money(sb[i])}</td>
                      <td data-label={`Offerings ${a}`} className="num">{money(oa[i])}</td>
                      <td data-label={`Offerings ${b}`} className="num">{money(ob[i])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="card scroll">
              <h2>By category</h2>
              <table className="list">
                <thead><tr><th>Category</th><th className="num">{a}</th><th className="num">{b}</th><th className="num">Change</th></tr></thead>
                <tbody>
                  {cats.map((c) => (
                    <tr key={c}>
                      <td data-label="Category">{label.get(c) ?? c}</td>
                      <td data-label={String(a)} className="num">{ca.has(c) ? money(ca.get(c)!) : '—'}</td>
                      <td data-label={String(b)} className="num">{cb.has(c) ? money(cb.get(c)!) : '—'}</td>
                      <td data-label="Change" className="num">{change(ca.get(c) ?? 0, cb.get(c) ?? 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        );
      })()}
    </div>
  );
}
