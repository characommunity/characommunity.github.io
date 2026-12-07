import { useEffect, useMemo, useRef, useState } from 'react';
import { errMessage } from '../lib/api';
import {
  addOffering, addWeeks, createGiver, deleteOffering, isSunday, listGivers, listOfferings,
  matchGivers, money, sundayLabel, sundayOf, updateOffering, type Giver, type Offering,
} from '../lib/offerings';

/**
 * The weekly count, one envelope at a time: who, how much, Enter, next.
 * A name that is not on the list has to be confirmed as new, so a typo does
 * not quietly split someone's giving across two givers.
 */
export default function OfferingsLog() {
  const [sunday, setSunday] = useState(sundayOf());
  const [givers, setGivers] = useState<Giver[]>([]);
  const [rows, setRows] = useState<Offering[] | null>(null);
  const [typed, setTyped] = useState('');
  const [giver, setGiver] = useState<Giver | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [confirmNew, setConfirmNew] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);

  useEffect(() => { listGivers().then(setGivers).catch((e) => setError(errMessage(e))); }, []);
  useEffect(() => {
    setRows(null);
    listOfferings(sunday, sunday).then(setRows).catch((e) => setError(errMessage(e)));
  }, [sunday]);

  const matches = useMemo(() => (giver ? [] : matchGivers(givers, typed)), [givers, typed, giver]);
  const exact = matches.find((g) => g.name.toLowerCase() === typed.trim().toLowerCase());
  const total = (rows ?? []).reduce((s, r) => s + Number(r.amount), 0);

  function choose(g: Giver) {
    setGiver(g);
    setTyped(g.name);
    setConfirmNew(false);
    setTimeout(() => amountRef.current?.focus(), 0);
  }

  function reset() {
    setGiver(null);
    setTyped('');
    setAmount('');
    setNote('');
    setConfirmNew(false);
    setTimeout(() => nameRef.current?.focus(), 0);
  }

  // Enter in the name box: take the exact or only match, otherwise ask about a new giver.
  function resolveName() {
    if (giver || !typed.trim()) return;
    const pick = exact ?? (matches.length === 1 ? matches[0] : null);
    if (pick) choose(pick);
    else setConfirmNew(true);
  }

  async function addNewGiver() {
    setBusy(true);
    setError(null);
    try {
      const g = await createGiver(typed);
      setGivers((gs) => [...gs, g].sort((a, b) => a.name.localeCompare(b.name)));
      choose(g);
    } catch (e) {
      setError(errMessage(e, 'Could not add that giver.'));
    } finally {
      setBusy(false);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const n = Number(amount);
    if (!giver || !(n > 0)) return;
    setBusy(true);
    setError(null);
    try {
      const row = await addOffering(giver.id, sunday, n, note);
      setRows((rs) => [...(rs ?? []), row]);
      reset();
    } catch (err) {
      setError(errMessage(err, 'Could not save that offering.'));
    } finally {
      setBusy(false);
    }
  }

  async function change(row: Offering, value: string) {
    const n = Number(value);
    if (!(n > 0) || n === Number(row.amount)) return;
    try {
      await updateOffering(row.id, n);
      setRows((rs) => rs!.map((r) => (r.id === row.id ? { ...r, amount: n } : r)));
    } catch (err) {
      setError(errMessage(err));
    }
  }

  async function remove(row: Offering) {
    if (!window.confirm(`Remove ${money(Number(row.amount))} from ${row.givers?.name}?`)) return;
    try {
      await deleteOffering(row.id);
      setRows((rs) => rs!.filter((r) => r.id !== row.id));
    } catch (err) {
      setError(errMessage(err));
    }
  }

  return (
    <div className="stack">
      <h1>Log offerings</h1>

      <div className="card stack-sm">
        <h2>1. Which Sunday?</h2>
        <div className="sunday-pick">
          <button type="button" className="secondary" onClick={() => setSunday(addWeeks(sunday, -1))}
            aria-label="Previous Sunday">‹</button>
          <input type="date" value={sunday} aria-label="Sunday"
            onChange={(e) => e.target.value && setSunday(isSunday(e.target.value) ? e.target.value : sundayOf(e.target.value))} />
          <button type="button" className="secondary" onClick={() => setSunday(addWeeks(sunday, 1))}
            aria-label="Next Sunday" disabled={sunday >= sundayOf()}>›</button>
          <strong>{sundayLabel(sunday)}</strong>
        </div>
      </div>

      <form className="card stack-sm" onSubmit={save}>
        <h2>2. Each envelope</h2>
        <div className="giver-entry">
          <label>
            Giver
            <input
              ref={nameRef}
              value={typed}
              autoFocus
              autoComplete="off"
              placeholder="Start typing a name, or Unmarked"
              onChange={(e) => { setTyped(e.target.value); setGiver(null); setConfirmNew(false); }}
              onKeyDown={(e) => { if (e.key === 'Enter' && !giver) { e.preventDefault(); resolveName(); } }}
            />
          </label>
          <label>
            Amount
            <input ref={amountRef} type="number" step="0.01" min="0" inputMode="decimal" value={amount}
              disabled={!giver} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <label>
            Note <span className="optional">optional</span>
            <input value={note} disabled={!giver} maxLength={200} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button disabled={busy || !giver || !(Number(amount) > 0)}>Add</button>
        </div>

        {!giver && matches.length > 0 && (
          <div className="matches" role="listbox" aria-label="Matching givers">
            {matches.map((g) => (
              <button type="button" key={g.id} className="secondary" onClick={() => choose(g)}>{g.name}</button>
            ))}
          </div>
        )}
        {!giver && typed.trim().length >= 2 && !exact && (confirmNew || matches.length === 0) && (
          <div className="warnbox">
            <strong>{typed.trim()}</strong> is not on the list yet.
            {matches.length > 0 && ' Did you mean one of the names above?'}
            <div className="actions">
              <button type="button" disabled={busy} onClick={addNewGiver}>Add “{typed.trim()}” as a new giver</button>
            </div>
          </div>
        )}
        {error && <p className="error">{error}</p>}
      </form>

      <div className="card scroll">
        <div className="row-head">
          <h2>{sundayLabel(sunday)}</h2>
          <span className="total">{money(total)}</span>
        </div>
        {rows === null ? <p className="muted">Loading…</p> : rows.length === 0 ? (
          <p className="muted">Nothing logged for this Sunday yet.</p>
        ) : (
          <table className="list">
            <thead><tr><th>Giver</th><th>Note</th><th className="num">Amount</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td data-label="Giver">{r.givers?.name}</td>
                  <td data-label="Note" className="dim">{r.note}</td>
                  <td data-label="Amount" className="num">
                    <input className="amount-edit" type="number" step="0.01" min="0" defaultValue={Number(r.amount)}
                      aria-label={`Amount from ${r.givers?.name}`} onBlur={(e) => change(r, e.target.value)} />
                  </td>
                  <td data-label=""><button type="button" className="link" onClick={() => remove(r)}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {rows && rows.length > 0 && <p className="muted small">{rows.length} gifts</p>}
      </div>
    </div>
  );
}
