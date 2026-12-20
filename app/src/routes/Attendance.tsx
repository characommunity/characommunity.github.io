import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { errMessage } from '../lib/api';
import {
  CLASSIFICATIONS, CLASS_LABELS, EVENT_LABELS, addAttendee, checkIn, listAttendees, marksBetween, presentOn,
  undoCheckIn, type Attendee, type AttendanceEvent, type Classification,
} from '../lib/attendance';
import { matches } from '../lib/attendanceSummary';
import { addWeeks, sundayLabel, sundayOf } from '../lib/sundays';
import { useAuth } from '../lib/auth';

type Filter = 'all' | 'here' | 'not';
type Kind = 'all' | Classification;

const short = (d: string) => new Date(`${d}T12:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const longDate = (d: string) => new Date(`${d}T12:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** Members first, then regulars, other, and visitors last. */
const ORDER: Classification[] = ['member', 'regular', 'other', 'visitor'];

/**
 * Check-in for the Sunday service or a members meeting. Each tap saves straight
 * away, so several people can work the door on their own phones at once; the
 * list refreshes when the page comes back into view.
 */
export default function Attendance() {
  const { can } = useAuth();
  const thisSunday = sundayOf();
  const [event, setEvent] = useState<AttendanceEvent>('sunday');
  const [date, setDate] = useState(thisSunday);
  const [people, setPeople] = useState<Attendee[] | null>(null);
  const [here, setHere] = useState<Set<string>>(new Set());
  const [lastSeen, setLastSeen] = useState<Map<string, string>>(new Map());
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [kind, setKind] = useState<Kind>('all');
  const [showQuiet, setShowQuiet] = useState(false);
  const [note, setNote] = useState('');
  const [newKind, setNewKind] = useState<Classification>('visitor');
  const [error, setError] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);

  async function load(d = date, ev = event) {
    try {
      const [p, h, recent] = await Promise.all([
        listAttendees(), presentOn(d, ev), marksBetween(addWeeks(sundayOf(d), -26), addWeeks(sundayOf(d), -1), 'sunday'),
      ]);
      setPeople(p);
      setHere(h);
      const m = new Map<string, string>();
      for (const r of recent) if ((m.get(r.attendeeId) ?? '') < r.date) m.set(r.attendeeId, r.date);
      setLastSeen(m);
    } catch (e) { setError(errMessage(e)); }
  }
  useEffect(() => { load(date, event); }, [date, event]);
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  });

  function switchEvent(ev: AttendanceEvent) {
    setEvent(ev);
    setDate(ev === 'sunday' ? thisSunday : today());
    setKind(ev === 'members_meeting' ? 'member' : 'all');
  }

  const active = useMemo(() => (people ?? []).filter((p) => p.active), [people]);
  // Visitors not seen in six months stay out of the way unless searched for.
  const quiet = (p: Attendee) => p.classification === 'visitor' && !lastSeen.has(p.id) && !here.has(p.id)
    && p.createdAt.slice(0, 10) < addWeeks(sundayOf(date), -3);
  const matching = active
    .filter((p) => matches(p.name, query))
    .filter((p) => kind === 'all' || p.classification === kind)
    .filter((p) => filter === 'all' || (filter === 'here') === here.has(p.id));
  const hidden = query || filter !== 'all' || showQuiet ? [] : matching.filter(quiet);
  const shown = matching.filter((p) => !hidden.includes(p))
    .sort((a, b) => ORDER.indexOf(a.classification) - ORDER.indexOf(b.classification) || a.name.localeCompare(b.name));
  const exact = active.some((p) => p.name.trim().toLowerCase() === query.trim().toLowerCase());
  const hereCount = active.filter((p) => here.has(p.id)).length;
  const byKind = (k: Classification) => active.filter((p) => p.classification === k && here.has(p.id)).length;

  async function toggle(p: Attendee) {
    if (busy.has(p.id)) return;
    const was = here.has(p.id);
    const flip = (on: boolean) => setHere((s) => { const n = new Set(s); on ? n.add(p.id) : n.delete(p.id); return n; });
    flip(!was);
    setBusy((s) => new Set(s).add(p.id));
    try {
      await (was ? undoCheckIn(p.id, date, event) : checkIn(p.id, date, event));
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
      const p = await addAttendee(name, note, newKind);
      setPeople((ps) => [...(ps ?? []), p].sort((a, b) => a.name.localeCompare(b.name)));
      await checkIn(p.id, date, event);
      setHere((s) => new Set(s).add(p.id));
      setQuery(''); setNote(''); setNewKind('visitor');
      search.current?.focus();
    } catch (e) {
      setError((e as { code?: string }).code === '23505'
        ? `${name} is already on the list.` : errMessage(e));
    }
  }

  let lastGroup: Classification | null = null;

  return (
    <div className="stack checkin">
      <div className="page-head">
        <div>
          <h1>Check-in</h1>
          <p className="muted">Tap a name when someone arrives. Tap again to undo. Everything saves as you go.</p>
        </div>
        {can('viewAttendance') && <Link className="button secondary" to="/attendance/summary">Summary</Link>}
      </div>

      <div className="seg event-seg" role="tablist" aria-label="What are you checking in for?">
        {(Object.keys(EVENT_LABELS) as AttendanceEvent[]).map((ev) => (
          <button key={ev} type="button" role="tab" aria-selected={event === ev} className={event === ev ? 'on' : ''}
            onClick={() => switchEvent(ev)}>{EVENT_LABELS[ev]}</button>
        ))}
      </div>

      <div className="card checkin-bar">
        {event === 'sunday' ? (
          <div className="date-step">
            <button type="button" className="secondary icon-btn" aria-label="Previous Sunday" onClick={() => setDate(addWeeks(date, -1))}>‹</button>
            <div className="date-label">
              <strong>{sundayLabel(date)}</strong>
              {date === thisSunday ? <span className="dim">This Sunday</span>
                : <button type="button" className="link small" onClick={() => setDate(thisSunday)}>Back to this Sunday</button>}
            </div>
            <button type="button" className="secondary icon-btn" aria-label="Next Sunday" disabled={date >= thisSunday}
              onClick={() => setDate(addWeeks(date, 1))}>›</button>
          </div>
        ) : (
          <label className="date-pick">Meeting date
            <input type="date" value={date} max={today()} onChange={(e) => e.target.value && setDate(e.target.value)} />
            <span className="dim small">{longDate(date)}</span>
          </label>
        )}
        <div className="count" aria-live="polite">
          <strong>{hereCount}</strong><span className="dim"> here</span>
          {hereCount > 0 && (
            <span className="dim small count-split">
              {ORDER.filter((k) => byKind(k)).map((k) => `${byKind(k)} ${CLASS_LABELS[k].toLowerCase()}${byKind(k) === 1 ? '' : 's'}`).join(' · ')}
            </span>
          )}
        </div>
      </div>

      <div className="checkin-tools">
        <input ref={search} type="search" value={query} placeholder="Search or add a name…" aria-label="Search names"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            if (shown.length === 1) { toggle(shown[0]); setQuery(''); } else if (!exact && query.trim()) addNew();
          }} />
        <div className="tool-row">
          <div className="seg" role="tablist" aria-label="Show">
            {([['all', 'Everyone'], ['here', `Here (${hereCount})`], ['not', 'Not yet']] as [Filter, string][]).map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={filter === k} className={filter === k ? 'on' : ''}
                onClick={() => setFilter(k)}>{label}</button>
            ))}
          </div>
          <select value={kind} aria-label="Which people" onChange={(e) => setKind(e.target.value as Kind)}>
            <option value="all">All types</option>
            {CLASSIFICATIONS.map((k) => <option key={k} value={k}>{CLASS_LABELS[k]}s</option>)}
          </select>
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
              <div className="new-person-fields">
                <label>Type
                  <select value={newKind} onChange={(e) => setNewKind(e.target.value as Classification)}>
                    {CLASSIFICATIONS.map((k) => <option key={k} value={k}>{CLASS_LABELS[k]}</option>)}
                  </select>
                </label>
                <label>Note <span className="optional">optional</span>
                  <input value={note} placeholder="e.g. visiting from…" maxLength={300} onChange={(e) => setNote(e.target.value)} />
                </label>
              </div>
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
              const isNew = !seen && p.createdAt.slice(0, 10) >= addWeeks(sundayOf(date), -3);
              const header = kind === 'all' && !query && p.classification !== lastGroup;
              lastGroup = p.classification;
              return (
                <li key={p.id}>
                  {header && <h3 className="roster-group">{CLASS_LABELS[p.classification]}s</h3>}
                  <button type="button" className={`roster-row${on ? ' on' : ''}`} aria-pressed={on}
                    disabled={busy.has(p.id)} onClick={() => toggle(p)}>
                    <span className="tick" aria-hidden="true">{on ? '✓' : ''}</span>
                    <span className="roster-name">
                      <strong>{p.name}</strong>
                      <span className="dim">
                        {query && <span className={`kind ${p.classification}`}>{CLASS_LABELS[p.classification]}</span>}
                        {isNew && <span className="pill tone-near">New</span>}
                        {p.note}{p.note && seen && ' · '}
                        {seen ? `Last Sunday ${short(seen)}` : !isNew && !p.note ? 'Not seen in 6 months' : ''}
                      </span>
                    </span>
                    <span className="roster-state">{on ? 'Here' : 'Tap to check in'}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {hidden.length > 0 && (
            <button type="button" className="secondary quiet-toggle" onClick={() => setShowQuiet(true)}>
              Show {hidden.length} visitor{hidden.length === 1 ? '' : 's'} not seen in 6 months
            </button>
          )}
        </>
      )}
    </div>
  );
}
