import { useEffect, useMemo, useState } from 'react';
import { errMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { listLifeGroups, type LifeGroup as Group } from '../lib/people';
import { money } from '../lib/offerings';

type Row = { life_group_id: string; spent_on: string | null; description: string | null; amount: number; source: string };
const HALVES = ['January – July', 'August – December'] as const;
const halfOf = (date: string | null) => (date && Number(date.slice(5, 7)) >= 8 ? 1 : 0);

/**
 * A life group's budget and spending, by half-year. Leaders see the groups
 * they lead; finance, pastors and the leadership team can pick any group.
 */
export default function LifeGroup() {
  const { me, can } = useAuth();
  const seesAll = can('viewBudget');
  const now = new Date().getFullYear();
  const [year, setYear] = useState(now);
  const [groups, setGroups] = useState<Group[]>([]);
  const [groupId, setGroupId] = useState<string>('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [budget, setBudget] = useState<[number, number]>([0, 0]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listLifeGroups().then((gs) => {
      const mine = seesAll ? gs : gs.filter((g) => me?.lifeGroupIds.includes(g.id));
      setGroups(mine);
      setGroupId((id) => id || mine[0]?.id || '');
    }).catch((e) => setError(errMessage(e)));
  }, [seesAll, me]);

  useEffect(() => {
    if (!groupId) return;
    setRows(null);
    (async () => {
      const [spend, halves, planned] = await Promise.all([
        supabase.rpc('life_group_spending', { for_year: year }),
        supabase.from('life_group_budgets').select('half, amount').eq('year', year).eq('life_group_id', groupId),
        supabase.from('budget_items').select('month, total').eq('year', year).eq('life_group_id', groupId),
      ]);
      if (spend.error) throw spend.error;
      const b: [number, number] = [0, 0];
      for (const h of halves.data ?? []) b[h.half - 1] += Number(h.amount);
      // A month-by-month plan (2027 on) folds into the same halves.
      for (const i of planned.data ?? []) b[i.month && i.month >= 8 ? 1 : 0] += Number(i.total);
      setBudget(b);
      setRows((spend.data as Row[]).filter((r) => r.life_group_id === groupId)
        .map((r) => ({ ...r, amount: Number(r.amount) }))
        .sort((x, y) => (y.spent_on ?? '').localeCompare(x.spent_on ?? '')));
    })().catch((e) => setError(errMessage(e)));
  }, [groupId, year]);

  const spent = useMemo(() => {
    const s: [number, number] = [0, 0];
    for (const r of rows ?? []) s[halfOf(r.spent_on)] += r.amount;
    return s;
  }, [rows]);

  const group = groups.find((g) => g.id === groupId);

  return (
    <div className="stack">
      <div className="row-head">
        <h1>{seesAll ? 'Life groups' : 'My life group'}</h1>
        <div className="actions">
          {groups.length > 1 && (
            <select value={groupId} aria-label="Life group" onChange={(e) => setGroupId(e.target.value)}>
              {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          )}
          <select value={year} aria-label="Year" onChange={(e) => setYear(Number(e.target.value))}>
            {[now + 1, now, now - 1, now - 2].map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
      </div>
      {error && <div className="errors">{error}</div>}
      {!groups.length && !error && <p className="muted">You are not set up as the leader of a life group yet.</p>}

      {group && (
        <>
          {group.leaders.length > 0 && (
            <p className="muted">{group.name} · led by {group.leaders.map((l) => l.displayName).join(' & ')}</p>
          )}
          <div className="stats">
            {HALVES.map((label, h) => {
              const left = budget[h] - spent[h];
              return (
                <div key={label} className="card stat">
                  <span className="muted small">{label}</span>
                  <strong>{money(spent[h])}</strong>
                  <span className="hint">
                    {budget[h]
                      ? left >= 0 ? `of ${money(budget[h])} · ${money(left)} left` : `${money(-left)} over the ${money(budget[h])} budget`
                      : 'No budget set for this half'}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="card scroll">
            <h2>Spending</h2>
            {rows === null ? <p className="muted">Loading…</p> : rows.length === 0 ? (
              <p className="muted">Nothing spent for {group.name} in {year} yet.</p>
            ) : (
              <table className="list">
                <thead><tr><th>Date</th><th>What</th><th>Half</th><th className="num">Amount</th></tr></thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i}>
                      <td data-label="Date">{r.spent_on ?? <span className="faint">no date</span>}</td>
                      <td data-label="What">{r.description ?? <span className="faint">—</span>}</td>
                      <td data-label="Half">{r.spent_on ? (halfOf(r.spent_on) ? 'Aug–Dec' : 'Jan–Jul') : '—'}</td>
                      <td data-label="Amount" className="num">{money(r.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
}
