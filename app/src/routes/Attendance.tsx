import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { errMessage } from '../lib/api';
import { addAttendee, checkIn, listAttendees, marksBetween, presentOn, undoCheckIn, type Attendee } from '../lib/attendance';
import { matches } from '../lib/attendanceSummary';
import { addWeeks, sundayLabel, sundayOf } from '../lib/sundays';
import { useAuth } from '../lib/auth';

type Filter = 'all' | 'here' | 'not';

const short = (d: string) => new Date(`${d}T12:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/**
 * Sunday check-in. Each tap saves straight away, so several welcomers can work
 * the door on their own phones at once; the list refreshes when the page comes
 * back into view.
 */
export default function Attendance() {
  const { can } = useAuth();
  const today = sundayOf();
  const [date, setDate] = useState(today);
  const [people, setPeople] = useState<Attendee[] | null>(null);
  const [here, setHere] = useState<Set<string>>(new Set());
  const [lastSeen, setLastSeen] = useState<Map<string, string>>(new Map());
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);

  async function load(d = date) {
    try {
      const [p, h, recent] = await Promise.all([listAttendees(), presentOn(d), marksBetween(addWeeks(d, -26), addWeeks(d, -1))]);
      setPeople(p);
      setHere(h);
      const m = new Map<string, string>();
      for (const r of recent) if ((m.get(r.attendeeId) ?? '') < r.date) m.set(r.attendeeId, r.date);
      setLastSeen(m);
    } catch (e) { setError(errMessage(e)); }
  }
  useEffect(() => { load(date); }, [date]);
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  });

  const active = useMemo(() => (people ?? []).filter((p) => p.active), [people]);
  const shown = active
    .filter((p) => matches(p.name, query))
    .filter((p) => filter === 'all' || (filter === 'here') === here.has(p.id));
  const exact = active.some((p) => p.name.trim().toLowerCase() === query.trim().toLowerCase());
  const hereCount = active.filter((p) => here.has(p.id)).length;

  async function toggle(p: Attendee) {
    if (busy.has(p.id)) return;
    const was = here.has(p.id);
    const flip = (on: boolean) => setHere((s) => { const n = new Set(s); on ? n.add(p.id) : n.delete(p.id); return n; });
    flip(!was);
    setBusy((s) => new Set(s).add(p.id));
    try {
      await (was ? undoCheckIn(p.id, date) : checkIn(p.id, date));
      setError(null);
    } catch (e) {
      flip(was);
      setError(`Couldn't save ${p.name}: ${errMessage(e)}`);
    } finally {
      setBusy((s) => { const n = new Set(s); n.delete(p.id); return n; });
    }
  }

  async function addNew() {
    const name = query.trim();
    if (!name) return;
    try {
      const p = await addAttendee(name, note);
      setPeople((ps) => [...(ps ?? []), p].sort((a, b) => a.name.localeCompare(b.name)));
      await checkIn(p.id, date);
      setHere((s) => new Set(s).add(p.id));
      setQuery(''); setNote('');
      search.current?.focus();
    } catch (e) {
      setError((e as { code?: string }).code === '23505'
        ? `${name} is already on the list.` : errMessage(e));
    }
  }

  const future = date > today;

  return (
    <div className="stack checkin">
      <div className="page-head">
        <div>
          <h1>Sunday check-in</h1>
          <p className="muted">Tap a name when someone arrives. Tap again to undo. Everything saves as you go.</p>
        </div>
        {can('viewAttendance') && <Link className="button secondary" to="/attendance/summary">Summary</Link>}
      </div>

      <div className="card checkin-bar">
        <div className="date-step">
          <button type="button" className="secondary icon-btn" aria-label="Previous Sunday" onClick={() => setDate(addWeeks(date, -1))}>‹</button>
          <div className="date-label">
            <strong>{sundayLabel(date)}</strong>
            {date === today ? <span className="dim">This Sunday</span>
              : <button type="button" className="link small" onClick={() => setDate(today)}>Back to this Sunday</button>}
          </div>
          <button type="button" className="secondary icon-btn" aria-label="Next Sunday" disabled={future}
            onClick={() => setDate(addWeeks(date, 1))}>›</button>
        </div>
        <div className="count" aria-live="polite">
          <strong>{hereCount}</strong><span className="dim"> of {active.length} here</span>
        </div>
      </div>

      <div className="checkin-tools">
        <input ref={search} type="search" value={query} placeholder="Search or add a name…" aria-label="Search names"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            if (shown.length === 1) { toggle(shown[0]); setQuery(''); } else if (!exact && query.trim()) addNew();
          }} />
        <div className="seg" role="tablist" aria-label="Show">
          {([['all', 'Everyone'], ['here', `Here (${hereCount})`], ['not', 'Not yet']] as [Filter, string][]).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={filter === k} className={filter === k ? 'on' : ''}
              onClick={() => setFilter(k)}>{label}</button>
          ))}
        </div>
      </div>

      {error && <div className="errors" role="alert">{error}</div>}

      {people === null ? <p className="muted">Loading…</p> : (
        <>
          {query.trim() && !exact && (
            <form className="card new-person" onSubmit={(e) => { e.preventDefault(); addNew(); }}>
              <div>
                <strong>Someone new?</strong>
                <p className="muted small">Add “{query.trim()}” to the list and check them in.</p>
              </div>
              <input value={note} placeholder="Note (optional) — e.g. visiting from…" aria-label="Note" maxLength={300}
                onChange={(e) => setNote(e.target.value)} />
              <button>Add &amp; check in</button>
            </form>
          )}

          {shown.length === 0 && !query && (
            <p className="muted">
              {active.length === 0 ? 'Nobody on the list yet. Type a name above to add the first person.'
                : filter === 'here' ? 'Nobody checked in yet.' : 'Everyone is here.'}
            </p>
          )}

          <ul className="roster">
            {shown.map((p) => {
              const on = here.has(p.id);
              const seen = lastSeen.get(p.id);
              const isNew = !seen && p.createdAt.slice(0, 10) >= addWeeks(date, -3);
              return (
                <li key={p.id}>
                  <button type="button" className={`roster-row${on ? ' on' : ''}`} aria-pressed={on}
                    disabled={busy.has(p.id)} onClick={() => toggle(p)}>
                    <span className="tick" aria-hidden="true">{on ? '✓' : ''}</span>
                    <span className="roster-name">
                      <strong>{p.name}</strong>
                      <span className="dim">
                        {isNew && <span className="pill tone-near">New</span>}
                        {p.note}{p.note && seen && ' · '}
                        {seen ? `Last here ${short(seen)}` : !isNew && !p.note ? 'Not seen in 6 months' : ''}
                      </span>
                    </span>
                    <span className="roster-state">{on ? 'Here' : 'Tap to check in'}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
