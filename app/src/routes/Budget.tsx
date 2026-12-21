import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { errMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  addOtherIncome, budgetYears, deleteOtherIncome, loadBudgetYear, type BudgetYear, type CategoryYear,
} from '../lib/budget';
import { money, offeringTotals, sundayOf } from '../lib/offerings';
import { Kpi, Left, Legend, Meter, YearTabs, dollars, pctText, toneOf, yearElapsed } from '../components/BudgetUI.tsx';
import YearCutoffNote from '../components/YearCutoffNote.tsx';

export default function Budget() {
  const { can } = useAuth();
  const [years, setYears] = useState<number[]>([]);
  const [year, setYear] = useState<number | null>(null);
  const [data, setData] = useState<BudgetYear | null>(null);
  const [offering, setOffering] = useState<{ total: number; average: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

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
  }, [year]);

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
  const pace = year ? yearElapsed(year) : 0;
  const overCount = data ? data.categories.filter((c) => toneOf(data.spent.get(c.category) ?? 0, data.budget.get(c.category) ?? 0) === 'over').length : 0;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Budget overview</h1>
          <p className="muted">Spending against the plan, by category and life group.</p>
        </div>
        <div className="actions">
          <YearTabs years={years} value={year} onChange={setYear} />
          {can('manageBudget') && <Link className="button secondary" to="/budget/setup">Set up budget</Link>}
        </div>
      </div>
      <YearCutoffNote year={year} />

      {!data ? <p className="muted">Loading…</p> : (
        <>
          <div className="kpis">
            <Kpi label="Spent" value={dollars(totalSpent)} tone={toneOf(totalSpent, totalBudget)}
              sub={<>{pctText(totalSpent, totalBudget)} of {dollars(totalBudget)} · <Left spent={totalSpent} budget={totalBudget} /></>}>
              <Meter spent={totalSpent} budget={totalBudget} pace={pace} size="lg" />
            </Kpi>
            <Kpi label="Offerings" value={offering ? dollars(offering.total) : '—'}
              sub={offering ? `${money(offering.average)} average Sunday` : undefined} />
            <Kpi label="Total income" value={dollars((offering?.total ?? 0) + totalOther)}
              sub={`Includes ${dollars(totalOther)} other income`} />
            <Kpi label="Projected offerings" value={offering ? dollars(offering.average * 52) : '—'}
              sub="Average Sunday × 52" />
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <h2>Categories</h2>
                <p className="muted small">
                  {data.categories.length} categories
                  {overCount > 0 && <> · <span className="text-over">{overCount} over budget</span></>}
                </p>
              </div>
              <Legend pace={pace > 0 && pace < 1} />
            </div>

            {sections.map(([line, cats]) => {
              const b = cats.reduce((s, c) => s + (data.budget.get(c.category) ?? 0), 0);
              const sp = cats.reduce((s, c) => s + (data.spent.get(c.category) ?? 0), 0);
              return (
                <section key={line} className="bsection">
                  {line && (
                    <header className="bsection-head">
                      <span className="bline">{line}<span className="code">{cats[0].code}</span></span>
                      <span className="bfig"><strong>{dollars(sp)}</strong> of {dollars(b)}</span>
                    </header>
                  )}
                  <ul className="brows">
                    {cats.map((c) => {
                      const cb = data.budget.get(c.category) ?? 0, cs = data.spent.get(c.category) ?? 0;
                      const inc = data.income.get(c.category);
                      return (
                        <li key={c.category} className={`brow ${toneOf(cs, cb)}`}>
                          <div className="brow-name">
                            <strong>{c.category}</strong>
                            <span className="dim">
                              {!line && <>Code {c.code}</>}{!line && c.owners && ' · '}{c.owners}
                              {inc ? <>{(c.owners || !line) && ' · '}{money(inc)} income</> : null}
                            </span>
                          </div>
                          <div className="brow-bar">
                            <Meter spent={cs} budget={cb} pace={pace} label={`${c.category}: ${money(cs)} of ${money(cb)}`} />
                          </div>
                          <div className="brow-fig">
                            <span className="num"><strong>{dollars(cs)}</strong>{cb ? <span className="dim"> / {dollars(cb)}</span> : null}</span>
                            <span className="small"><Left spent={cs} budget={cb} /></span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}

            {data.uncategorised > 0 && (
              <p className="uncat small">
                <strong>{money(data.uncategorised)}</strong> spent with no category yet. Finance assigns it when they review the request.
              </p>
            )}
            <div className="btotal">
              <span>Total</span>
              <span className="num"><strong>{money(totalSpent)}</strong> <span className="dim">of {money(totalBudget)} · {pctText(totalSpent, totalBudget)}</span></span>
            </div>
          </div>

          {data.lifeGroups.length > 0 && (
            <div className="card">
              <div className="card-head">
                <div>
                  <h2>Life groups</h2>
                  <p className="muted small">Each group's allowance for January–July and August–December.</p>
                </div>
                <Link className="button secondary" to="/life-group">Open a group</Link>
              </div>
              <div className="lg-grid">
                {data.lifeGroups.map((g) => (
                  <div key={g.id} className="lg-card">
                    <strong>{g.name}</strong>
                    {(['Jan–Jul', 'Aug–Dec'] as const).map((label, h) => (
                      <div key={label} className="lg-half">
                        <div className="lg-half-head">
                          <span className="dim">{label}</span>
                          <span className="num small">{dollars(g.spent[h])}{g.budget[h] ? <span className="dim"> / {dollars(g.budget[h])}</span> : null}</span>
                        </div>
                        <Meter spent={g.spent[h]} budget={g.budget[h]} size="sm" label={`${g.name} ${label}`} />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )}

          <p className="muted small">
            Other income is listed under <Link to="/income">Offerings → Other income</Link>.
          </p>
        </>
      )}
    </div>
  );
}

export function OtherIncome({ data, year, canEdit, onChange }: {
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
      <div className="card-head">
        <div>
          <h2>Other income</h2>
          <p className="muted small">Money in that is not a Sunday offering — bazaars, one-off donations.</p>
        </div>
        {data.otherIncome.length > 0 && <span className="total">{money(data.otherIncome.reduce((s, r) => s + r.amount, 0))}</span>}
      </div>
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
        <form className="formwell" onSubmit={add}>
          <span className="formwell-title">Record income</span>
          <div className="income-entry">
            <label>Date received<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
            <label>What was it?<input value={description} placeholder="Fall bazaar" maxLength={200}
              onChange={(e) => setDescription(e.target.value)} /></label>
            <label>Category<select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">No category</option>
              {data.categories.map((c) => <option key={c.category} value={c.category}>{c.category}</option>)}
            </select></label>
            <label>Amount<div className="money-input"><span>$</span><input type="number" step="0.01" value={amount} placeholder="0.00"
              onChange={(e) => setAmount(e.target.value)} /></div></label>
            <button disabled={!description.trim() || !Number(amount)}>Add</button>
          </div>
        </form>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
