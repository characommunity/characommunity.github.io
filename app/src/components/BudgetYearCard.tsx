import { useEffect, useState } from 'react';
import { errMessage } from '../lib/api';
import { supabase } from '../lib/supabase';

type Cutoff = { starts_on: string; year: number };

const day = (d: string) => new Date(`${d}T12:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * When each budget year starts taking requests. From the date set here
 * (Eastern time), new requests count toward that year — December receipts
 * included. Saving re-sorts receipts already filed, so a date set in the past
 * moves anything submitted since then, and moving a date back undoes it.
 */
export default function BudgetYearCard() {
  const [rows, setRows] = useState<Cutoff[] | null>(null);
  const [edits, setEdits] = useState<Record<number, string>>({});
  const [newYear, setNewYear] = useState<number | null>(null);
  const [newDate, setNewDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  async function load() {
    const { data, error: e } = await supabase.from('budget_cutoffs').select('starts_on, year').order('year', { ascending: false });
    if (e) { setError(errMessage(e)); return; }
    const list = (data ?? []) as Cutoff[];
    setRows(list);
    setEdits({});
    const next = (list[0]?.year ?? new Date().getFullYear()) + 1;
    setNewYear(next);
    setNewDate('');
  }
  useEffect(() => { load(); }, []);

  async function run(done: string, fn: () => PromiseLike<{ error: unknown }>) {
    setBusy(true); setError(null); setSaved(null);
    try {
      const { error: e } = await fn();
      if (e) throw e;
      await load();
      setSaved(done);
    } catch (e) { setError(errMessage(e)); } finally { setBusy(false); }
  }

  const current = rows?.find((c) => c.starts_on <= today());
  const upcoming = rows?.filter((c) => c.starts_on > today()).sort((a, b) => a.starts_on.localeCompare(b.starts_on))[0];

  return (
    <div className="card stack-sm budget-year-card">
      <h2>Budget year</h2>
      <p className="muted">
        Pick the day each budget year starts. New requests submitted from that day on count toward that year,
        even for receipts dated in the year before. Changing a date also re-sorts requests already submitted since then.
      </p>
      {rows !== null && (
        <p className="by-now">
          {current ? <>New requests count toward <strong>{current.year}</strong> (since {day(current.starts_on)}).</>
            : <>New requests count toward the year they were spent.</>}
          {upcoming && <> On <strong>{day(upcoming.starts_on)}</strong> they switch to <strong>{upcoming.year}</strong>.</>}
        </p>
      )}
      {error && <div className="errors" role="alert">{error}</div>}
      {saved && <p className="saved small" role="status">{saved}</p>}

      {rows === null ? <p className="muted">Loading…</p> : (
        <table className="by-table">
          <thead><tr><th>Budget year</th><th>Starts taking requests</th><th /></tr></thead>
          <tbody>
            {rows.map((c) => {
              const value = edits[c.year] ?? c.starts_on;
              return (
                <tr key={c.year}>
                  <td><strong>{c.year}</strong></td>
                  <td>
                    <input type="date" value={value} aria-label={`${c.year} starts`}
                      onChange={(e) => setEdits({ ...edits, [c.year]: e.target.value })} />
                  </td>
                  <td className="by-actions">
                    {value !== c.starts_on && value && (
                      <button type="button" disabled={busy}
                        onClick={() => run(`${c.year} now starts ${day(value)}.`,
                          () => supabase.from('budget_cutoffs').update({ starts_on: value }).eq('year', c.year))}>Save</button>
                    )}
                    <button type="button" className="link" disabled={busy}
                      onClick={() => window.confirm(`Remove the ${c.year} start date? Requests submitted since ${day(c.starts_on)} go back to the year their receipts were spent.`)
                        && run(`Removed the ${c.year} start date.`, () => supabase.from('budget_cutoffs').delete().eq('year', c.year))}>Remove</button>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && <tr><td colSpan={3} className="muted">No start dates yet.</td></tr>}
          </tbody>
        </table>
      )}

      {newYear !== null && (
        <form className="by-add" onSubmit={(e) => {
          e.preventDefault();
          if (!newDate) return;
          run(`${newYear} starts taking requests ${day(newDate)}.`,
            () => supabase.from('budget_cutoffs').insert({ year: newYear, starts_on: newDate, note: `Set on Admin settings` }));
        }}>
          <label>Start the {' '}
            <input type="number" className="by-year" value={newYear} min={2000} max={2100}
              onChange={(e) => setNewYear(Number(e.target.value))} aria-label="Year" />
            {' '}budget on
          </label>
          <input type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} aria-label="Start date" required />
          <button disabled={busy || !newDate}>Set date</button>
        </form>
      )}
    </div>
  );
}
