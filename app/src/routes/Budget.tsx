import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { errMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  addOtherIncome, budgetYears, deleteOtherIncome, loadBudgetYear, type BudgetYear, type CategoryYear,
} from '../lib/budget';
import { money, offeringTotals, sundayOf } from '../lib/offerings';

const pct = (spent: number, budget: number) => (budget ? `${Math.round((spent / budget) * 100)}%` : '—');

export default function Budget() {
  const { can } = useAuth();
  const [years, setYears] = useState<number[]>([]);
  const [year, setYear] = useState<number | null>(null);
  const [data, setData] = useState<BudgetYear | null>(null);
  const [offering, setOffering] = useState<{ total: number; average: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    budgetYears().then((ys) => {
      setYears(ys);
      const now = new Date().getFullYear();
      setYear(ys.includes(now) ? now : ys[0] ?? now);
    }).catch((e) => setError(errMessage(e)));
  }, []);

  useEffect(() => {
    if (year === null) return;
    setData(null);
    loadBudgetYear(year).then(setData).catch((e) => setError(errMessage(e)));
    offeringTotals(`${year}-01-01`, `${year}-12-31`).then((ts) => {
      const today = sundayOf();
      const counted = ts.filter((t) => t.sunday <= today);
      const total = ts.reduce((s, t) => s + t.total, 0);
      setOffering({ total, average: counted.length ? total / counted.length : 0 });
    }).catch(() => setOffering(null));
  }, [year, reload]);

  // Grouped by the church's budget line when the year has them (2027 on).
  const sections = useMemo(() => {
    if (!data) return [];
    const by = new Map<string, CategoryYear[]>();
    for (const c of data.categories) {
      const key = c.budget_line ?? '';
      by.set(key, [...(by.get(key) ?? []), c]);
    }
    return [...by.entries()];
  }, [data]);

  if (error) return <div className="errors">{error}</div>;

  const totalBudget = data ? [...data.budget.values()].reduce((s, v) => s + v, 0) : 0;
  const totalSpent = data ? [...data.spent.values()].reduce((s, v) => s + v, 0) : 0;
  const totalOther = data ? data.otherIncome.reduce((s, r) => s + r.amount, 0) : 0;

  return (
    <div className="stack">
      <div className="row-head">
        <h1>Budget</h1>
        <div className="actions">
          {can('manageBudget') && <Link className="button secondary" to="/budget/import">Import a spreadsheet</Link>}
          <select value={year ?? ''} aria-label="Year" onChange={(e) => setYear(Number(e.target.value))}>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
      </div>

      {!data ? <p className="muted">Loading…</p> : (
        <>
          <div className="stats">
            <Stat label="Spent" value={money(totalSpent)} hint={`${pct(totalSpent, totalBudget)} of ${money(totalBudget)} budget`} />
            <Stat label="Offerings" value={offering ? money(offering.total) : '—'}
              hint={offering ? `${money(offering.average)} average Sunday` : undefined} />
            <Stat label="Total income" value={money((offering?.total ?? 0) + totalOther)}
              hint={`includes ${money(totalOther)} other income`} />
            <Stat label="Projected offerings" value={offering ? money(offering.average * 52) : '—'} hint="Average Sunday × 52" />
          </div>

          <div className="card scroll">
            <table className="list budget">
              <thead>
                <tr><th>Category</th><th>Code</th><th className="num">Budget</th><th className="num">Spent</th>
                  <th className="num">%</th><th className="num">Income</th></tr>
              </thead>
              {sections.map(([line, cats]) => {
                const b = cats.reduce((s, c) => s + (data.budget.get(c.category) ?? 0), 0);
                const sp = cats.reduce((s, c) => s + (data.spent.get(c.category) ?? 0), 0);
                return (
                  <tbody key={line}>
                    {line && (
                      <tr className="subtotal">
                        <td data-label="">{line}</td><td data-label="Code">{cats[0].code}</td>
                        <td data-label="Budget" className="num">{money(b)}</td>
                        <td data-label="Spent" className="num">{money(sp)}</td>
                        <td data-label="%" className="num">{pct(sp, b)}</td><td data-label="" />
                      </tr>
                    )}
                    {cats.map((c) => {
                      const cb = data.budget.get(c.category) ?? 0, cs = data.spent.get(c.category) ?? 0;
                      return (
                        <tr key={c.category} className={cb && cs > cb ? 'over' : ''}>
                          <td data-label="Category">{c.category}{c.owners && <span className="dim"> · {c.owners}</span>}</td>
                          <td data-label="Code">{c.code}</td>
                          <td data-label="Budget" className="num">{cb ? money(cb) : '—'}</td>
                          <td data-label="Spent" className="num">{cs ? money(cs) : '—'}</td>
                          <td data-label="%" className="num">{pct(cs, cb)}</td>
                          <td data-label="Income" className="num">{data.income.get(c.category) ? money(data.income.get(c.category)!) : ''}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                );
              })}
              <tbody>
                {data.uncategorised > 0 && (
                  <tr><td data-label="Category" className="dim">No category yet</td><td data-label="" />
                    <td data-label="" /><td data-label="Spent" className="num">{money(data.uncategorised)}</td>
                    <td data-label="" /><td data-label="" /></tr>
                )}
                <tr className="subtotal">
                  <td data-label="">Total</td><td data-label="" />
                  <td data-label="Budget" className="num">{money(totalBudget)}</td>
                  <td data-label="Spent" className="num">{money(totalSpent)}</td>
                  <td data-label="%" className="num">{pct(totalSpent, totalBudget)}</td>
                  <td data-label="Income" className="num">{money(totalOther)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {data.lifeGroups.length > 0 && (
            <div className="card scroll">
              <h2>Life groups</h2>
              <table className="list">
                <thead><tr><th>Group</th><th className="num">Jan–Jul budget</th><th className="num">Spent</th>
                  <th className="num">Aug–Dec budget</th><th className="num">Spent</th></tr></thead>
                <tbody>
                  {data.lifeGroups.map((g) => (
                    <tr key={g.id}>
                      <td data-label="Group">{g.name}</td>
                      {[0, 1].flatMap((h) => [
                        <td key={`b${h}`} data-label={h ? 'Aug–Dec budget' : 'Jan–Jul budget'} className="num">{g.budget[h] ? money(g.budget[h]) : '—'}</td>,
                        <td key={`s${h}`} data-label="Spent" className={`num${g.budget[h] && g.spent[h] > g.budget[h] ? ' over' : ''}`}>
                          {money(g.spent[h])}{g.budget[h] ? <span className="dim"> · {money(g.budget[h] - g.spent[h])} left</span> : null}
                        </td>,
                      ])}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <OtherIncome data={data} year={year!} canEdit={can('manageBudget')} onChange={() => setReload((n) => n + 1)} />
        </>
      )}
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="card stat">
      <span className="muted small">{label}</span><strong>{value}</strong>
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}

function OtherIncome({ data, year, canEdit, onChange }: {
  data: BudgetYear; year: number; canEdit: boolean; onChange: () => void;
}) {
  const [date, setDate] = useState(`${year}-01-01`);
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await addOtherIncome({ received_on: date, description: description.trim(), category: category || null, amount: Number(amount) });
      setDescription(''); setAmount('');
      onChange();
    } catch (err) {
      setError(errMessage(err));
    }
  }

  return (
    <div className="card stack-sm scroll">
      <h2>Other income</h2>
      <p className="muted small">Money in that is not a Sunday offering — bazaars, one-off gifts.</p>
      {data.otherIncome.length === 0 ? <p className="muted">None recorded for {year}.</p> : (
        <table className="list">
          <thead><tr><th>Date</th><th>What</th><th>Category</th><th className="num">Amount</th>{canEdit && <th />}</tr></thead>
          <tbody>
            {data.otherIncome.map((r) => (
              <tr key={r.id}>
                <td data-label="Date">{r.received_on}</td>
                <td data-label="What">{r.description}</td>
                <td data-label="Category">{r.category}</td>
                <td data-label="Amount" className="num">{money(r.amount)}</td>
                {canEdit && <td data-label=""><button className="link" onClick={async () => {
                  if (window.confirm(`Remove "${r.description}"?`)) { await deleteOtherIncome(r.id); onChange(); }
                }}>Remove</button></td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {canEdit && (
        <form className="income-entry" onSubmit={add}>
          <input type="date" value={date} aria-label="Date received" onChange={(e) => setDate(e.target.value)} />
          <input value={description} placeholder="What was it?" aria-label="Description" maxLength={200}
            onChange={(e) => setDescription(e.target.value)} />
          <select value={category} aria-label="Category" onChange={(e) => setCategory(e.target.value)}>
            <option value="">No category</option>
            {data.categories.map((c) => <option key={c.category} value={c.category}>{c.category}</option>)}
          </select>
          <input type="number" step="0.01" value={amount} placeholder="Amount" aria-label="Amount"
            onChange={(e) => setAmount(e.target.value)} />
          <button disabled={!description.trim() || !Number(amount)}>Add</button>
        </form>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
