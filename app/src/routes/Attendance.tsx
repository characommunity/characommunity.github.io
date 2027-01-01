import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { errMessage } from '../lib/api';
import {
  CLASSIFICATIONS, CLASS_GROUPS, CLASS_LABELS, EVENT_LABELS, addAttendee, byGroup, checkIn, listAttendees, marksBetween,
  presentOn, undoCheckIn, type Attendee, type AttendanceEvent, type Classification,
} from '../lib/attendance';
import { matches } from '../lib/attendanceSummary';
import { addWeeks, sundayLabel, sundayOf, upcomingSunday } from '../lib/sundays';
import { useAuth } from '../lib/auth';

type Filter = 'all' | 'here' | 'not';
type Kind = 'all' | Classification;
type Sort = 'groups' | 'az' | 'usual';

const short = (d: string) => new Date(`${d}T12:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const longDate = (d: string) => new Date(`${d}T12:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
/** A name "starts with" a letter if its first or last word does: "K" finds Karis Oh and Grace Kim. */
const startsWith = (name: string, l: string) => name.trim().split(/\s+/).some((w) => w[0]?.toUpperCase() === l);

/**
 * Check-in for the Sunday service or a members meeting, built for an iPad at the
 * door: big tiles grouped members, regulars, college, visitors (A–Z in each),
 * tap or swipe right to check someone in and swipe left to undo, slide along
 * the letter rail to narrow by first letter, and door mode hides the app around
 * it and keeps the screen awake. Every tap saves at once, so several devices can
 * work together; the list refreshes when the page comes back into view.
 */
export default function Attendance() {
  const { can } = useAuth();
  // The latest Sunday so far, and the next one: on a Sunday they are the same day.
  const thisSunday = sundayOf();
  const nextSunday = upcomingSunday();
  const [event, setEvent] = useState<AttendanceEvent>('sunday');
  const [date, setDate] = useState(thisSunday);
  const [people, setPeople] = useState<Attendee[] | null>(null);
  const [here, setHere] = useState<Set<string>>(new Set());
  const [recent, setRecent] = useState<Map<string, { last: string; count: number }>>(new Map());
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [letter, setLetter] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [kind, setKind] = useState<Kind>('all');
  const [sort, setSort] = useState<Sort>('groups');
  const [showQuiet, setShowQuiet] = useState(false);
  const [note, setNote] = useState('');
  const [newKind, setNewKind] = useState<Classification>('visitor');
  const [door, setDoor] = useState(false);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  // Typing mode: the search box is in use, so the page gets out of the way —
  // everything but the box and the names folds up, and tapping a name keeps
  // the keyboard open for the next one.
  const [typing, setTyping] = useState(false);
  const toastTimer = useRef<number>(0);

  async function load(d = date, ev = event) {
    try {
      const [p, h, marks] = await Promise.all([
        listAttendees(), presentOn(d, ev), marksBetween(addWeeks(sundayOf(d), -26), addWeeks(sundayOf(d), -1), 'sunday'),
      ]);
      setPeople(p);
      setHere(h);
      // Last Sunday here, and how many of the last eight they came to (for "usual first").
      const eight = addWeeks(sundayOf(d), -8);
      const m = new Map<string, { last: string; count: number }>();
      for (const r of marks) {
        const cur = m.get(r.attendeeId) ?? { last: '', count: 0 };
        m.set(r.attendeeId, { last: cur.last < r.date ? r.date : cur.last, count: cur.count + (r.date >= eight ? 1 : 0) });
      }
      setRecent(m);
    } catch (e) { setError(errMessage(e)); }
  }
  useEffect(() => { load(date, event); }, [date, event]);
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  });

  // Door mode: hide the app's header and menu, and keep the screen on.
  useEffect(() => {
    document.documentElement.classList.toggle('door', door);
    let lock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
    if (door && nav.wakeLock) nav.wakeLock.request('screen').then((l) => { lock = l; }).catch(() => {});
    return () => { document.documentElement.classList.remove('door'); lock?.release().catch(() => {}); };
  }, [door]);

  function switchEvent(ev: AttendanceEvent) {
    setEvent(ev);
    setDate(ev === 'sunday' ? thisSunday : today());
    setKind(ev === 'members_meeting' ? 'member' : 'all');
  }

  function flash(text: string, undo?: () => void) {
    window.clearTimeout(toastTimer.current);
    setToast({ text, undo });
    toastTimer.current = window.setTimeout(() => setToast(null), 4000);
  }

  const active = useMemo(() => (people ?? []).filter((p) => p.active), [people]);
  const lettersWithPeople = useMemo(() => new Set(LETTERS.filter((l) => active.some((p) => startsWith(p.name, l)))), [active]);
  // Visitors not seen in six months stay out of the way unless searched for.
  const quiet = (p: Attendee) => p.classification === 'visitor' && !recent.has(p.id) && !here.has(p.id)
    && p.createdAt.slice(0, 10) < addWeeks(sundayOf(date), -3);
  const narrowed = Boolean(query || letter || filter !== 'all');
  const matching = active
    .filter((p) => matches(p.name, query))
    .filter((p) => !letter || startsWith(p.name, letter))
    .filter((p) => kind === 'all' || p.classification === kind)
    .filter((p) => filter === 'all' || (filter === 'here') === here.has(p.id));
  const hidden = narrowed || showQuiet ? [] : matching.filter(quiet);
  const shown = matching.filter((p) => !hidden.includes(p)).sort(
    sort === 'groups' ? byGroup
      : sort === 'usual' ? (a, b) => (recent.get(b.id)?.count ?? 0) - (recent.get(a.id)?.count ?? 0) || a.name.localeCompare(b.name)
        : (a, b) => a.name.localeCompare(b.name));
  const grouped = sort === 'groups' && kind === 'all';
  const exact = active.some((p) => p.name.trim().toLowerCase() === query.trim().toLowerCase());
  const hereCount = active.filter((p) => here.has(p.id)).length;
  const hereOf = (k: Classification) => active.filter((p) => p.classification === k && here.has(p.id)).length;

  async function set(p: Attendee, on: boolean) {
    if (busy.has(p.id) || here.has(p.id) === on) return;
    const flip = (v: boolean) => setHere((s) => { const n = new Set(s); v ? n.add(p.id) : n.delete(p.id); return n; });
    flip(on);
    setBusy((s) => new Set(s).add(p.id));
    try {
      await (on ? checkIn(p.id, date, event) : undoCheckIn(p.id, date, event));
      setError(null);
      flash(on ? `${p.name} checked in` : `${p.name} removed`, () => set(p, !on));
    } catch (e) {
      flip(!on);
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
      setPeople((ps) => [...(ps ?? []), p]);
      await checkIn(p.id, date, event);
      setHere((s) => new Set(s).add(p.id));
      setQuery(''); setNote(''); setNewKind('visitor'); setLetter(null);
      flash(`${p.name} added and checked in`);
    } catch (e) {
      setError((e as { code?: string }).code === '23505' ? `${name} is already on the list.` : errMessage(e));
    }
  }

  return (
    <div className={`stack checkin${door ? ' door-on' : ''}${typing ? ' typing' : ''}`}>
      <div className="page-head">
        <div>
          <h1>Check-in</h1>
          {!door && <p className="muted">Tap a name or swipe it right when someone arrives; swipe left to undo. Everything saves as you go.</p>}
        </div>
        <div className="actions">
          {!door && can('viewAttendance') && <Link className="button secondary" to="/attendance/summary">Summary</Link>}
          <button type="button" className={door ? '' : 'secondary'} onClick={() => setDoor(!door)}
            title="Full screen for the iPad at the door; keeps the screen on">
            {door ? 'Exit door mode' : 'Door mode'}
          </button>
        </div>
      </div>

      <div className="checkin-top">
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
                {date === nextSunday ? <span className="dim">{date === today() ? 'Today' : 'Coming up this Sunday'}</span>
                  : date === thisSunday ? <span className="dim">Last Sunday</span>
                  : <button type="button" className="link small" onClick={() => setDate(thisSunday)}>Back to latest Sunday</button>}
              </div>
              <button type="button" className="secondary icon-btn" aria-label="Next Sunday" disabled={date >= nextSunday}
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
                {CLASSIFICATIONS.filter((k) => hereOf(k)).map((k) => `${hereOf(k)} ${(hereOf(k) === 1 ? CLASS_LABELS[k] : CLASS_GROUPS[k]).toLowerCase()}`).join(' · ')}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="checkin-tools">
        <div className="search-wrap">
          <input ref={search} type="search" value={query} placeholder="Type a name to find or add someone…" aria-label="Search names"
            autoComplete="off" autoCorrect="off" autoCapitalize="words" spellCheck={false} enterKeyHint="go"
            onChange={(e) => { setQuery(e.target.value); setLetter(null); }}
            onFocus={() => setTyping(true)}
            onBlur={() => { if (!query) setTyping(false); }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              if (shown.length === 1) { set(shown[0], !here.has(shown[0].id)); setQuery(''); }
              else if (!exact && query.trim()) addNew();
            }} />
          {query && <button type="button" className="clear-x" aria-label="Clear search" onMouseDown={(e) => e.preventDefault()}
            onClick={() => { setQuery(''); search.current?.focus(); }}>×</button>}
          {typing && <button type="button" className="done-typing" onClick={() => { setQuery(''); setTyping(false); search.current?.blur(); }}>Done</button>}
        </div>
        <div className="tool-row">
          <div className="seg" role="tablist" aria-label="Show">
            {([['all', 'Everyone'], ['here', `Here (${hereCount})`], ['not', 'Not yet']] as [Filter, string][]).map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={filter === k} className={filter === k ? 'on' : ''}
                onClick={() => setFilter(k)}>{label}</button>
            ))}
          </div>
          <select value={kind} aria-label="Which people" onChange={(e) => setKind(e.target.value as Kind)}>
            <option value="all">All groups</option>
            {CLASSIFICATIONS.map((k) => <option key={k} value={k}>{CLASS_GROUPS[k]}</option>)}
          </select>
          <select value={sort} aria-label="Order" onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="groups">By group, A–Z</option>
            <option value="az">A–Z</option>
            <option value="usual">Usual first</option>
          </select>
          {letter && <button type="button" className="letter-chip" onClick={() => setLetter(null)}>Starts with {letter} ×</button>}
        </div>
      </div>

      {!typing && people !== null && (
        <LetterKeys available={lettersWithPeople} value={letter} onPick={(l) => { setLetter(l); setQuery(''); }} />
      )}

      {error && <div className="errors" role="alert">{error}</div>}

      {people === null ? <p className="muted">Loading…</p> : (
        <div className="checkin-body">
          <div className="checkin-list">
            {query.trim() && !exact && (
              <form className="card new-person" onSubmit={(e) => { e.preventDefault(); addNew(); }}>
                <div>
                  <strong>New here? Add “{query.trim()}”</strong>
                  <p className="muted small">They're added to the list and checked in for {event === 'sunday' ? sundayLabel(date) : 'this meeting'}.</p>
                </div>
                <div className="kind-pick" role="radiogroup" aria-label="Group">
                  {CLASSIFICATIONS.map((k) => (
                    <button key={k} type="button" role="radio" aria-checked={newKind === k}
                      className={`kind-btn ${k}${newKind === k ? ' on' : ''}`} onClick={() => setNewKind(k)}>{CLASS_LABELS[k]}</button>
                  ))}
                </div>
                <input value={note} placeholder="Note (optional) — e.g. visiting from…" aria-label="Note" maxLength={300}
                  onChange={(e) => setNote(e.target.value)} />
                <button className="big">Add &amp; check in</button>
              </form>
            )}

            {shown.length === 0 && !query && (
              <p className="muted empty-state">
                {active.length === 0 ? 'Nobody on the list yet. Type a name above to add the first person.'
                  : letter ? `Nobody whose name starts with ${letter}.`
                    : filter === 'here' ? 'Nobody checked in yet.' : 'Everyone is here.'}
              </p>
            )}

            <ul className="tiles">
              {shown.map((p, i) => (
                <Fragment key={p.id}>
                  {grouped && p.classification !== shown[i - 1]?.classification && (
                    <li className="tile-group" aria-hidden="false">
                      <h3>{CLASS_GROUPS[p.classification]}</h3>
                      <span className="dim small">
                        {shown.filter((x) => x.classification === p.classification && here.has(x.id)).length} of {shown.filter((x) => x.classification === p.classification).length} here
                      </span>
                    </li>
                  )}
                  <Tile p={p} on={here.has(p.id)} busy={busy.has(p.id)} recent={recent.get(p.id)}
                    isNew={!recent.has(p.id) && p.createdAt.slice(0, 10) >= addWeeks(sundayOf(date), -3)}
                    showKind={!grouped && kind === 'all'} keepFocus={typing}
                    onSet={(v) => { set(p, v); if (typing) { setQuery(''); search.current?.focus(); } }} />
                </Fragment>
              ))}
            </ul>
            {hidden.length > 0 && (
              <button type="button" className="secondary quiet-toggle" onClick={() => setShowQuiet(true)}>
                Show {hidden.length} visitor{hidden.length === 1 ? '' : 's'} not seen in 6 months
              </button>
            )}
          </div>
        </div>
      )}

      {toast && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && <button type="button" className="link" onClick={() => { toast.undo!(); setToast(null); }}>Undo</button>}
        </div>
      )}
    </div>
  );
}

/** One person: tap to toggle, swipe right to check in, left to undo. Vertical scrolling still works. */
function Tile({ p, on, busy, recent, isNew, showKind, keepFocus, onSet }: {
  p: Attendee; on: boolean; busy: boolean; recent?: { last: string; count: number }; isNew: boolean;
  showKind: boolean; keepFocus?: boolean; onSet: (on: boolean) => void;
}) {
  const [dx, setDx] = useState(0);
  const start = useRef<{ x: number; y: number; id: number; horizontal: boolean | null } | null>(null);
  const swiped = useRef(false);
  const THRESHOLD = 70;

  return (
    <li>
      <button type="button" className={`tile${on ? ' on' : ''}${dx > 20 ? ' will-on' : ''}${dx < -20 ? ' will-off' : ''}`}
        aria-pressed={on} disabled={busy} style={dx ? { transform: `translateX(${dx}px)` } : undefined}
        onMouseDown={keepFocus ? (e) => e.preventDefault() : undefined}
        onPointerDown={(e) => {
          swiped.current = false;
          if (e.pointerType !== 'mouse') start.current = { x: e.clientX, y: e.clientY, id: e.pointerId, horizontal: null };
        }}
        onPointerMove={(e) => {
          const s = start.current; if (!s || s.id !== e.pointerId) return;
          const mx = e.clientX - s.x, my = e.clientY - s.y;
          if (s.horizontal === null && Math.hypot(mx, my) > 8) s.horizontal = Math.abs(mx) > Math.abs(my);
          if (s.horizontal) setDx(Math.max(-120, Math.min(120, mx)));
        }}
        onPointerUp={() => {
          const s = start.current; start.current = null;
          if (s?.horizontal) {
            swiped.current = true;
            if (dx > THRESHOLD) onSet(true); else if (dx < -THRESHOLD) onSet(false);
          }
          setDx(0);
        }}
        onPointerCancel={() => { start.current = null; setDx(0); }}
        onClick={() => { if (swiped.current) { swiped.current = false; return; } onSet(!on); }}>
        <span className="tick" aria-hidden="true">{on ? '✓' : ''}</span>
        <span className="tile-text">
          <strong>{p.name}</strong>
          <span className="tile-meta">
            {showKind && <span className={`kind ${p.classification}`}>{CLASS_LABELS[p.classification]}</span>}
            {isNew && <span className="pill tone-near">New</span>}
            {p.note && <span className="dim">{p.note}</span>}
            {!p.note && recent?.last && <span className="dim">Last {short(recent.last)}</span>}
          </span>
        </span>
      </button>
    </li>
  );
}

/**
 * Big letter keys — two rows on an iPad, so each is easy to hit. Tap a letter
 * to show names that start with it (first or last name); tap it again or "All"
 * to clear. You can also press and slide across the keys: a large bubble shows
 * the letter under your finger, and it's picked when you let go.
 */
function LetterKeys({ available, value, onPick }: { available: Set<string>; value: string | null; onPick: (l: string | null) => void }) {
  const [hover, setHover] = useState<string | null>(null);
  const sliding = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const lastPointer = useRef('mouse');
  const letterAt = (x: number, y: number) => {
    const l = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-letter]')?.dataset.letter;
    return l && available.has(l) ? l : null;
  };
  return (
    <div className="letter-keys-wrap">
      <nav className="letter-keys" aria-label="Names starting with"
        onPointerDown={(e) => {
          lastPointer.current = e.pointerType;
          if (e.pointerType === 'mouse') return;
          sliding.current = { x: e.clientX, y: e.clientY, moved: false };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          setHover(letterAt(e.clientX, e.clientY));
        }}
        onPointerMove={(e) => {
          const s = sliding.current; if (!s) return;
          if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > 10) s.moved = true;
          setHover(letterAt(e.clientX, e.clientY));
        }}
        onPointerUp={(e) => {
          const s = sliding.current; sliding.current = null; setHover(null);
          if (!s) return;
          const l = letterAt(e.clientX, e.clientY);
          if (l) onPick(l === value && !s.moved ? null : l);
          e.preventDefault();
        }}
        onPointerCancel={() => { sliding.current = null; setHover(null); }}>
        <button type="button" className={`key key-all${value ? '' : ' on'}`} onClick={() => onPick(null)}>All</button>
        {LETTERS.map((l) => (
          <button key={l} type="button" data-letter={l} disabled={!available.has(l)}
            className={`key${value === l ? ' on' : ''}${hover === l ? ' hot' : ''}`} aria-pressed={value === l}
            // Touch picks on release (above); this is for a mouse or keyboard.
            onClick={(e) => { if (e.detail === 0 || lastPointer.current === 'mouse') onPick(value === l ? null : l); }}>{l}</button>
        ))}
      </nav>
      {hover && <div className="letter-bubble" aria-hidden="true">{hover}</div>}
    </div>
  );
}
