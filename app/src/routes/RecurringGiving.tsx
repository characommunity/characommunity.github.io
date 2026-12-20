import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import GiverCombobox from '../components/GiverCombobox.tsx';
import { errMessage } from '../lib/api';
import {
  FREQUENCY_LABELS, addWeeks, createGiver, listGivers, listRecurring, money, nextDue, recurringDue,
  recurringPosted, saveRecurring, stopRecurring, sundayLabel, sundayOf,
  type Frequency, type Giver, type RecurringGift,
} from '../lib/offerings';
import { Kpi } from '../components/BudgetUI.tsx';

const METHODS = ['Bank transfer', 'Zelle', 'Online', 'Check', 'Cash'];
const short = (s: string) => new Date(`${s}T12:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

type Draft = {
  giver: Giver | null; amount: string; frequency: Frequency; day: string;
  start: string; method: string; note: string;
};
const blank = (): Draft => ({ giver: null, amount: '', frequency: 'weekly', day: '1', start: sundayOf(), method: '', note: '' });

const describe = (g: Pick<RecurringGift, 'frequency' | 'day_of_month'>) =>
  g.frequency === 'monthly' ? `Monthly, on the ${ordinal(g.day_of_month ?? 1)}` : FREQUENCY_LABELS[g.frequency];

/**
 * Standing gifts: someone who gives the same amount on a schedule is set up
 * once, and each due Sunday is added to the offerings automatically (it appears
 * on Log offerings marked "Recurring", and can be edited or removed there for a
 * week it did not come in).
 */
export default function RecurringGiving() {
  const today = sundayOf();
  const year = Number(today.slice(0, 4));
  const [givers, setGivers] = useState<Giver[]>([]);
  const [gifts, setGifts] = useState<RecurringGift[] | null>(null);
  const [posted, setPosted] = useState<Map<string, { count: number; total: number }>>(new Map());
  const [draft, setDraft] = useState<Draft>(blank());
  const [editing, setEditing] = useState<string | null>(null);
  const [showEnded, setShowEnded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  async function load() {
    try {
      const [g, p] = await Promise.all([listRecurring(), recurringPosted(year)]);
      setGifts(g); setPosted(p);
    } catch (e) { setError(errMessage(e)); }
  }
  useEffect(() => { listGivers().then(setGivers).catch((e) => setError(errMessage(e))); load(); }, []);

  const ended = (g: RecurringGift) => Boolean(g.end_sunday && g.end_sunday < today);
  const active = (gifts ?? []).filter((g) => !ended(g));
  const shown = (gifts ?? []).filter((g) => showEnded || !ended(g));

  // What a year of the active schedules comes to.
  const perYear = active.reduce((s, g) => s + g.amount * recurringDue(g, `${year}-01-01`, `${year}-12-31`).length, 0);
  const thisSunday = active.filter((g) => recurringDue(g, today, today).length).reduce((s, g) => s + g.amount, 0);
  const postedTotal = [...posted.values()].reduce((s, p) => s + p.total, 0);

  const amount = Number(draft.amount);
  const schedule = {
    frequency: draft.frequency, day_of_month: draft.frequency === 'monthly' ? Number(draft.day) : null,
    start_sunday: draft.start, end_sunday: null,
  };
  // Starting in the past adds the Sundays already gone by.
  const backfill = !editing && draft.start <= today ? recurringDue(schedule, draft.start, today) : [];
  const ok = draft.giver && amount > 0 && draft.start;

  async function addNewGiver(name: string) {
    if (!window.confirm(`Add "${name}" as a new giver?`)) return;
    try {
      const g = await createGiver(name);
      setGivers((gs) => [...gs, g].sort((a, b) => a.name.localeCompare(b.name)));
      setDraft((d) => ({ ...d, giver: g }));
    } catch (e) { setError(errMessage(e, 'Could not add that giver.')); }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!ok) return;
    setBusy(true); setError(null); setNote(null);
    try {
      await saveRecurring({
        giver_id: draft.giver!.id, amount, frequency: draft.frequency,
        day_of_month: draft.frequency === 'monthly' ? Number(draft.day) : null,
        start_sunday: draft.start, end_sunday: editing ? (gifts!.find((g) => g.id === editing)?.end_sunday ?? null) : null,
        method: draft.method, note: draft.note,
      }, editing ?? undefined);
      setNote(editing ? `Updated ${draft.giver!.name}'s schedule. Sundays already added keep their old amount.`
        : `${draft.giver!.name} set up: ${money(amount)} ${describe({ frequency: draft.frequency, day_of_month: Number(draft.day) }).toLowerCase()}`
          + (backfill.length ? `, with ${backfill.length} past Sunday${backfill.length === 1 ? '' : 's'} added.` : '.'));
      setDraft(blank()); setEditing(null);
      await load();
    } catch (err) {
      setError(errMessage(err, 'Could not save that schedule.'));
    } finally { setBusy(false); }
  }

  function edit(g: RecurringGift) {
    setEditing(g.id);
    setDraft({
      giver: givers.find((x) => x.id === g.giver_id) ?? null, amount: String(g.amount), frequency: g.frequency,
      day: String(g.day_of_month ?? 1), start: g.start_sunday, method: g.method ?? '', note: g.note ?? '',
    });
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async function stop(g: RecurringGift) {
    const last = addWeeks(today, -1) >= g.start_sunday ? addWeeks(today, -1) : g.start_sunday;
    if (!window.confirm(`Stop ${g.givers?.name}'s ${money(g.amount)} ${describe(g).toLowerCase()}? `
      + `Nothing more will be added after ${sundayLabel(last)}. Gifts already added stay.`)) return;
    setBusy(true);
    try { await stopRecurring(g.id, last); await load(); setNote(`Stopped ${g.givers?.name}'s recurring gift.`); }
    catch (e) { setError(errMessage(e)); } finally { setBusy(false); }
  }

  const sorted = useMemo(() => [...shown].sort((a, b) => (a.givers?.name ?? '').localeCompare(b.givers?.name ?? '')), [shown]);

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Recurring giving</h1>
          <p className="muted">
            Set up people who give the same amount on a schedule once. Each Sunday it is due, the gift is
            added to the offerings for you — it shows on <Link to="/offerings/log">Log offerings</Link> marked
            “Recurring”, where you can change or remove it for a week it didn’t come in.
          </p>
        </div>
      </div>

      <div className="kpis">
        <Kpi label="Active schedules" value={String(active.length)} sub={`${new Set(active.map((g) => g.giver_id)).size} givers`} />
        <Kpi label="Due this Sunday" value={money(thisSunday)} sub={sundayLabel(today)} />
        <Kpi label={`Added in ${year}`} value={money(postedTotal)} sub={`${[...posted.values()].reduce((n, p) => n + p.count, 0)} gifts so far`} />
        <Kpi label={`Expected in ${year}`} value={money(perYear)} sub="From the schedules active now" />
      </div>

      <form ref={formRef} className="card stack-sm" onSubmit={save}>
        <div className="card-head">
          <div>
            <h2>{editing ? 'Change a schedule' : 'Set up a recurring gift'}</h2>
            <p className="muted small">{editing ? 'New amounts apply from the next Sunday added.' : 'Pick the giver, how much, and how often.'}</p>
          </div>
          {editing && <button type="button" className="link" onClick={() => { setEditing(null); setDraft(blank()); }}>Cancel</button>}
        </div>
        <div className="recurring-form">
          <div className="field">
            <span className="field-label">Giver</span>
            <GiverCombobox ref={nameRef} givers={givers} value={draft.giver}
              onPick={(g) => setDraft({ ...draft, giver: g })} onClear={() => setDraft({ ...draft, giver: null })} onCreate={addNewGiver} />
          </div>
          <label>Amount
            <div className="money-input"><span>$</span>
              <input type="number" step="0.01" min="0" inputMode="decimal" value={draft.amount} placeholder="0.00"
                onChange={(e) => setDraft({ ...draft, amount: e.target.value })} /></div>
          </label>
          <label>How often
            <select value={draft.frequency} onChange={(e) => setDraft({ ...draft, frequency: e.target.value as Frequency })}>
              {(Object.keys(FREQUENCY_LABELS) as Frequency[]).map((f) => <option key={f} value={f}>{FREQUENCY_LABELS[f]}</option>)}
            </select>
          </label>
          {draft.frequency === 'monthly' && (
            <label>Arrives on the
              <select value={draft.day} onChange={(e) => setDraft({ ...draft, day: e.target.value })}>
                {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{ordinal(d)}</option>)}
              </select>
            </label>
          )}
          <label>Starting Sunday
            <input type="date" value={draft.start} step={7}
              onChange={(e) => e.target.value && setDraft({ ...draft, start: sundayOf(e.target.value) })} />
          </label>
          <label>Paid by <span className="optional">optional</span>
            <input list="gift-methods" value={draft.method} maxLength={40} placeholder="Zelle, bank transfer…"
              onChange={(e) => setDraft({ ...draft, method: e.target.value })} />
            <datalist id="gift-methods">{METHODS.map((m) => <option key={m} value={m} />)}</datalist>
          </label>
          <label className="wide">Note <span className="optional">optional</span>
            <input value={draft.note} maxLength={200} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
          </label>
        </div>

        {ok && (
          <p className="preview small">
            {money(amount)} {describe({ frequency: draft.frequency, day_of_month: Number(draft.day) }).toLowerCase()}
            {draft.frequency === 'monthly' && ', counted on the Sunday of that week'}
            {' · '}
            {backfill.length > 0
              ? <>starting {short(draft.start)}: <strong>{backfill.length} Sunday{backfill.length === 1 ? '' : 's'} ({money(backfill.length * amount)}) already gone by will be added now</strong>. Sundays where {draft.giver!.name} already has the same amount logged are skipped.</>
              : <>first on {short(nextDue(schedule, draft.start) ?? draft.start)}.</>}
          </p>
        )}
        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button disabled={busy || !ok}>{editing ? 'Save changes' : 'Start recurring gift'}</button>
        </div>
      </form>

      {note && <div className="card notice">{note}</div>}

      <div className="card">
        <div className="card-head">
          <div>
            <h2>Schedules</h2>
            <p className="muted small">{active.length} active{gifts && gifts.length > active.length ? ` · ${gifts.length - active.length} stopped` : ''}</p>
          </div>
          {gifts && gifts.length > active.length && (
            <label className="check small"><input type="checkbox" checked={showEnded} onChange={(e) => setShowEnded(e.target.checked)} />Show stopped</label>
          )}
        </div>
        {gifts === null ? <p className="muted">Loading…</p> : sorted.length === 0 ? (
          <p className="muted">No recurring gifts yet. Set one up above.</p>
        ) : (
          <ul className="gift-list">
            {sorted.map((g) => {
              const nxt = ended(g) ? null : nextDue(g, addWeeks(today, 1) > g.start_sunday ? addWeeks(today, 1) : g.start_sunday);
              const p = posted.get(g.id);
              return (
                <li key={g.id} className={ended(g) ? 'ended' : ''}>
                  <div className="gift-who">
                    <strong>{g.givers?.name ?? 'Unknown giver'}</strong>
                    <span className="dim">{[g.method, g.note].filter(Boolean).join(' · ')}</span>
                  </div>
                  <div className="gift-sched">
                    <strong className="num">{money(g.amount)}</strong>
                    <span className="dim">{describe(g)}</span>
                  </div>
                  <div className="gift-when small">
                    <span>Since {short(g.start_sunday)}</span>
                    <span className="dim">
                      {ended(g) ? `Stopped after ${short(g.end_sunday!)}` : nxt ? `Next ${short(nxt)}` : ''}
                    </span>
                  </div>
                  <div className="gift-year small">
                    <strong className="num">{money(p?.total ?? 0)}</strong>
                    <span className="dim">{p?.count ?? 0} in {year}</span>
                  </div>
                  <div className="gift-actions">
                    {!ended(g) && <>
                      <button type="button" className="link small" disabled={busy} onClick={() => edit(g)}>Change</button>
                      <button type="button" className="link small danger-link" disabled={busy} onClick={() => stop(g)}>Stop</button>
                    </>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
