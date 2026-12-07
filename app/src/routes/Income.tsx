import { useEffect, useState } from 'react';
import { errMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { budgetYears, loadBudgetYear, type BudgetYear } from '../lib/budget';
import { OtherIncome } from './Budget.tsx';

/** Money in that is not a Sunday offering, by year. Finance records it here. */
export default function Income() {
  const { can } = useAuth();
  const now = new Date().getFullYear();
  const [years, setYears] = useState<number[]>([now]);
  const [year, setYear] = useState(now);
  const [data, setData] = useState<BudgetYear | null>(null);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { budgetYears().then((ys) => setYears([...new Set([now, ...ys])].sort((a, b) => b - a))).catch(() => {}); }, [now]);
  useEffect(() => {
    setData(null);
    loadBudgetYear(year).then(setData).catch((e) => setError(errMessage(e)));
  }, [year, reload]);

  return (
    <div className="stack">
      <div className="row-head">
        <h1>Other income</h1>
        <select value={year} aria-label="Year" onChange={(e) => setYear(Number(e.target.value))}>
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
      </div>
      {error && <div className="errors">{error}</div>}
      {data ? <OtherIncome data={data} year={year} canEdit={can('manageBudget')} onChange={() => setReload((n) => n + 1)} />
        : <p className="muted">Loading…</p>}
    </div>
  );
}
