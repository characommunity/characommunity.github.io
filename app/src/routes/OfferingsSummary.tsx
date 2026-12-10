import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { errMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import LineChart, { LAST_YEAR, THIS_YEAR } from '../components/LineChart.tsx';
import {
  listOfferings, money, offeringTotals, sundayLabel, sundayOf, sundaysIn,
  type Offering, type SundayTotal,
} from '../lib/offerings';

const short = (s: string) => { const [, m, d] = s.split('-').map(Number); return `${m}/${d}`; };

export default function OfferingsSummary() {
  const { can } = useAuth();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [totals, setTotals] = useState<SundayTotal[] | null>(null);
  const [prior, setPrior] = useState<SundayTotal[]>([]);
  const [entries, setEntries] = useState<Offering[] | null>(null);
  const [byWeek, setByWeek] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seesGivers = can('viewGiving');

  useEffect(() => {
    setTotals(null);
    setEntries(null);
    setError(null);
    const from = `${year}-01-01`, to = `${year}-12-31`;
    offeringTotals(from, to).then(setTotals).catch((e) => setError(errMessage(e)));
    offeringTotals(`${year - 1}-01-01`, `${year - 1}-12-31`).then(setPrior).catch(() => setPrior([]));
    if (seesGivers) listOfferings(from, to).then(setEntries).catch((e) => setError(errMessage(e)));
  }, [year, seesGivers]);

  // Like the old sheet: average over Sundays up to today, projected over 52.
  const today = sundayOf();
  const sundays = useMemo(() => sundaysIn(year).filter((s) => s <= today), [year, today]);
  const bySunday = new Map((totals ?? []).map((t) => [t.sunday, t]));
  const total = (totals ?? []).reduce((s, t) => s + t.total, 0);
  const counted = (totals ?? []).filter((t) => t.sunday <= today).length;
  const average = counted ? total / counted : 0;

  const givers = useMemo(() => {
    const m = new Map<string, { name: string; total: number; weeks: Map<string, number>; last: string }>();
    for (const g of entries ?? []) {
      const e = m.get(g.giver_id) ?? { name: g.givers?.name ?? '?', total: 0, weeks: new Map(), last: g.sunday };
      e.total += Number(g.amount);
      e.weeks.set(g.sunday, (e.weeks.get(g.sunday) ?? 0) + Number(g.amount));
      if (g.sunday > e.last) e.last = g.sunday;
      m.set(g.giver_id, e);
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [entries]);

  return (
    <div className="stack">
      <div className="row-head">
        <h1>Offering summary</h1>
        <div className="actions">
          {can('logOfferings') && <Link className="button" to="/offerings/log">Log offerings</Link>}
          <select value={year} aria-label="Year" onChange={(e) => setYear(Number(e.target.value))}>
            {[thisYear, thisYear - 1, thisYear - 2].map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
      </div>
      {error && <div className="errors">{error}</div>}

      <div className="stats">
        <div className="card stat"><span className="muted small">Total {year}</span><strong>{money(total)}</strong></div>
        <div className="card stat"><span className="muted small">Average Sunday</span><strong>{money(average)}</strong>
          <span className="hint">{counted} Sundays counted</span></div>
        <div className="card stat" title="Average Sunday × 52">
          <span className="muted small">Projected for the year</span><strong>{money(average * 52)}</strong>
          <span className="hint">Average × 52</span></div>
      </div>

      {totals && (
        <div className="card">
          <LineChart
            title="Each Sunday"
            labels={sundaysIn(year).map((s) => sundayLabel(s).replace(/^\w+, /, '').replace(/, \d{4}$/, ''))}
            tickEvery={4}
            format={(v) => money(v).replace(/\.00$/, '')}
            series={[
              { name: String(year), color: THIS_YEAR,
                values: sundaysIn(year).map((s) => (s <= today ? bySunday.get(s)?.total ?? null : null)) },
              ...(prior.length ? [{ name: String(year - 1), color: LAST_YEAR,
                values: sundaysIn(year - 1).map((s) => prior.find((p) => p.sunday === s)?.total ?? null) }] : []),
            ]}
          />
        </div>
      )}

      <div className="card scroll">
        <h2>Each Sunday</h2>
        {totals === null ? <p className="muted">Loading…</p> : (
          <table className="list">
            <thead><tr><th>Sunday</th><th className="num">Offerings</th><th className="num">Total</th></tr></thead>
            <tbody>
              {[...sundays].reverse().map((s) => {
                const t = bySunday.get(s);
                return (
                  <tr key={s}>
                    <td data-label="Sunday">{sundayLabel(s)}</td>
                    <td data-label="Offerings" className="num">{t?.offerings || '—'}</td>
                    <td data-label="Total" className="num">{t ? money(t.total) : <span className="faint">not logged</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {seesGivers && (
        <div className="card scroll">
          <div className="row-head">
            <h2>By giver</h2>
            <button type="button" className="link" onClick={() => setByWeek((b) => !b)}>
              {byWeek ? 'Show totals' : 'Show every week'}
            </button>
          </div>
          <p className="muted small">Visible to finance and pastors only.</p>
          {entries === null ? <p className="muted">Loading…</p> : byWeek ? (
            <table className="list grid">
              <thead>
                <tr><th>Giver</th>{sundays.map((s) => <th key={s} className="num">{short(s)}</th>)}<th className="num">Total</th></tr>
              </thead>
              <tbody>
                {givers.map((g) => (
                  <tr key={g.name}>
                    <td>{g.name}</td>
                    {sundays.map((s) => <td key={s} className="num">{g.weeks.has(s) ? money(g.weeks.get(s)!) : ''}</td>)}
                    <td className="num"><strong>{money(g.total)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="list">
              <thead><tr><th>Giver</th><th className="num">Sundays</th><th>Last offering</th><th className="num">Total</th></tr></thead>
              <tbody>
                {givers.map((g) => (
                  <tr key={g.name}>
                    <td data-label="Giver">{g.name}</td>
                    <td data-label="Sundays" className="num">{g.weeks.size}</td>
                    <td data-label="Last offering">{sundayLabel(g.last)}</td>
                    <td data-label="Total" className="num">{money(g.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
