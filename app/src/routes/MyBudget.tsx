import { useEffect, useMemo, useState } from 'react';
import { errMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { categorySpending, plannedLines, yearsOf, type CategorySpend } from '../lib/budgetAccess';
import { listCategoryYears, type CategoryYear } from '../lib/budget';
import { money } from '../lib/offerings';
import { Kpi, Left, Legend, Meter, YearTabs, dollars, pctText, toneOf, yearElapsed } from '../components/BudgetUI.tsx';
import YearCutoffNote from '../components/YearCutoffNote.tsx';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
type Planned = Awaited<ReturnType<typeof plannedLines>>[number];

/**
 * The budget categories someone was given to view (People & roles → Budget
 * access): for each, the plan, what has been spent against it and every
 * receipt behind that. Someone who leads several ministries sees each one.
 */
export default function MyBudget() {
  const { me } = useAuth();
  const grants = me?.budgetGrants ?? [];
  const granted = useMemo(() => grants.map((g) => g.category).sort(), [grants]);
  const now = new Date().getFullYear();
  const [byYear, setByYear] = useState<Map<number, string[]> | null>(null);
  const years = useMemo(() => [...(byYear?.keys() ?? [])].sort((a, b) => b - a), [byYear]);
  const [year, setYear] = useState<number | null>(null);
  const [cats, setCats] = useState<CategoryYear[]>([]);
  const [planned, setPlanned] = useState<Planned[]>([]);
  const [spend, setSpend] = useState<CategorySpend[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { yearsOf(granted).then(setByYear).catch((e) => setError(errMessage(e))); }, [granted.join('|')]);
  useEffect(() => {
    if (year === null && years.length) setYear(years.includes(now) ? now : years.find((y) => y < now) ?? years[years.length - 1]);
  }, [years, year, now]);

  // Categories are renamed between years, so a year shows the given ones it has.
  const mine = useMemo(() => (year === null ? [] : byYear?.get(year) ?? []), [byYear, year]);

  useEffect(() => {
    if (year === null) return;
    setSpend(null); setError(null);
    Promise.all([listCategoryYears(year), plannedLines(year, mine), categorySpending(year)])
      .then(([c, p, s]) => {
        const keep = new Set(mine);
        setCats(c.filter((x) => keep.has(x.category)));
        setPlanned(p);
        setSpend(s.filter((r) => keep.has(r.category)));
      })
      .catch((e) => setError(errMessage(e)));
  }, [year, mine]);

  if (!grants.length) return <p className="muted">No budget categories have been shared with you yet.</p>;
  if (!byYear) return <p className="muted">Loading…</p>;
  if (!years.length) return <p className="muted">Your categories ({granted.join(', ')}) have no budget in any year yet.</p>;

  const pace = year ? yearElapsed(year) : 0;
  const budgetOf = (c: string) => planned.filter((p) => p.category === c).reduce((s, p) => s + p.total, 0);
  const spentOf = (c: string) => (spend ?? []).filter((r) => r.category === c).reduce((s, r) => s + r.amount, 0);
  const totalBudget = mine.reduce((s, c) => s + budgetOf(c), 0);
  const totalSpent = mine.reduce((s, c) => s + spentOf(c), 0);
  const pending = (spend ?? []).filter((r) => r.status === 'requested' || r.status === 'reviewed');

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>My budgets</h1>
          <p className="muted">
            {mine.length === 1 ? 'The category' : `The ${mine.length} categories`} you were given, in {year}.
            Spending includes receipts still being processed.
          </p>
        </div>
        {years.length > 1 && <YearTabs years={years} value={year} onChange={setYear} />}
      </div>
      <YearCutoffNote year={year} />
      {error && <div className="errors">{error}</div>}

      {spend === null ? <p className="muted">Loading…</p> : (
        <>
          {mine.length > 1 && (
            <div className="kpis">
              <Kpi label="Spent across your categories" value={dollars(totalSpent)} tone={toneOf(totalSpent, totalBudget)}
                sub={<>{pctText(totalSpent, totalBudget)} of {dollars(totalBudget)} · <Left spent={totalSpent} budget={totalBudget} /></>}>
                <Meter spent={totalSpent} budget={totalBudget} pace={pace} size="lg" />
              </Kpi>
              <Kpi label="Being processed" value={dollars(pending.reduce((s, r) => s + r.amount, 0))}
                sub={`${pending.length} receipt${pending.length === 1 ? '' : 's'} not yet paid`} />
            </div>
          )}
          <Legend pace={pace > 0 && pace < 1} />

          {mine.map((c) => (
            <CategoryCard key={c} name={c} info={cats.find((x) => x.category === c)} pace={pace}
              lines={planned.filter((p) => p.category === c)} rows={(spend ?? []).filter((r) => r.category === c)} />
          ))}
        </>
      )}
    </div>
  );
}

function CategoryCard({ name, info, lines, rows, pace }: {
  name: string; info?: CategoryYear; lines: Planned[]; rows: CategorySpend[]; pace: number;
}) {
  const [showPlan, setShowPlan] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const budget = lines.reduce((s, l) => s + l.total, 0);
  const spent = rows.reduce((s, r) => s + r.amount, 0);
  const inFlight = rows.filter((r) => r.status === 'requested' || r.status === 'reviewed').reduce((s, r) => s + r.amount, 0);
  const shown = showAll ? rows : rows.slice(0, 8);

  return (
    <div className={`card cat-card ${toneOf(spent, budget)}`}>
      <div className="cat-head">
        <div>
          <h2>{name}</h2>
          <p className="dim">
            {info && <>Code {info.code}</>}{info?.budget_line && <> · {info.budget_line}</>}{info?.owners && <> · {info.owners}</>}
          </p>
        </div>
        <span className={`pill tone-${toneOf(spent, budget)}`}>
          {budget ? `${pctText(spent, budget)} used` : 'No budget set'}
        </span>
      </div>

      <Meter spent={spent} budget={budget} pace={pace} size="lg" label={`${name}: ${money(spent)} of ${money(budget)}`} />

      <dl className="figs">
        <div><dt>Budget</dt><dd>{money(budget)}</dd></div>
        <div><dt>Spent</dt><dd>{money(spent)}</dd></div>
        <div><dt>{budget - spent >= 0 ? 'Left' : 'Over'}</dt><dd className={budget && spent > budget ? 'text-over' : ''}>{money(Math.abs(budget - spent))}</dd></div>
        <div><dt>Being processed</dt><dd>{money(inFlight)}</dd></div>
      </dl>

      {lines.length > 0 && (
        <div className="subpanel">
          <button type="button" className="link disclose" aria-expanded={showPlan} onClick={() => setShowPlan(!showPlan)}>
            {showPlan ? '▾' : '▸'} What was planned ({lines.length} line{lines.length === 1 ? '' : 's'})
          </button>
          {showPlan && (
            <table className="list compact">
              <thead><tr><th>When</th><th>Item</th><th className="num">Cost</th><th className="num">Total</th></tr></thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td data-label="When">{l.month ? MONTHS[l.month - 1] : 'Whole year'}</td>
                    <td data-label="Item">{l.item ?? <span className="faint">—</span>}{l.justification && <span className="dim"> · {l.justification}</span>}</td>
                    <td data-label="Cost" className="num">{l.units !== 1 ? `${money(l.unit_cost)} × ${l.units}` : money(l.unit_cost)}</td>
                    <td data-label="Total" className="num">{money(l.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      <div className="subpanel">
        <span className="field-label">Spending ({rows.length})</span>
        {rows.length === 0 ? <p className="muted small">Nothing spent in this category yet.</p> : (
          <>
            <table className="list compact spend">
              <thead><tr><th>Date</th><th>What</th><th>Paid to</th><th>Status</th><th className="num">Amount</th></tr></thead>
              <tbody>
                {shown.map((r, i) => (
                  <tr key={i}>
                    <td data-label="Date">{r.spentOn ?? <span className="faint">no date</span>}</td>
                    <td data-label="What">{r.description ?? <span className="faint">—</span>}
                      <span className="spend-meta">{[r.spentOn, r.payee].filter(Boolean).join(' · ')}{r.status ? ` · ${r.status}` : ''}</span></td>
                    <td data-label="Paid to">{r.payee ?? <span className="faint">—</span>}</td>
                    <td data-label="Status">{r.status ? <span className={`pill ${r.status}`}>{r.status}</span> : <span className="dim">from tracker</span>}</td>
                    <td data-label="Amount" className="num">{money(r.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > 8 && (
              <button type="button" className="link" onClick={() => setShowAll(!showAll)}>
                {showAll ? 'Show fewer' : `Show all ${rows.length}`}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
