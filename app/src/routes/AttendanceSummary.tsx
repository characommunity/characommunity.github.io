import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { errMessage } from '../lib/api';
import {
  CLASSIFICATIONS, CLASS_GROUPS, CLASS_LABELS, EVENT_LABELS, addAttendee, addYear, attendanceYears, byGroup, listAttendees,
  marksBetween, removeYear, updateAttendee,
  type Attendee, type AttendanceEvent, type Classification,
} from '../lib/attendance';
import { matches, rate, summarise, type Mark } from '../lib/attendanceSummary';
import { sundaysIn } from '../lib/sundays';
import { useAuth } from '../lib/auth';
import { Kpi, YearTabs } from '../components/BudgetUI.tsx';
import AttendanceSheet from '../components/AttendanceSheet.tsx';

type Sort = 'group' | 'name' | 'most' | 'least' | 'recent';
const Q = ['Q1', 'Q2', 'Q3', 'Q4'];
const QMONTHS = ['Jan–Mar', 'Apr–Jun', 'Jul–Sep', 'Oct–Dec'];
const short = (d: string) => new Date(`${d}T12:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** Rate as a tone: most weeks, about half, now and then. */
const band = (attended: number, held: number) =>
  !held || !attended ? 'none' : attended / held >= 0.75 ? 'hi' : attended / held >= 0.4 ? 'mid' : 'lo';

export default function AttendanceSummary() {
  const { can } = useAuth();
  const editable = can('takeAttendance');
  const [years, setYears] = useState<number[]>([new Date().getFullYear()]);
  const [year, setYear] = useState(new Date().getFullYear());
  const [people, setPeople] = useState<Attendee[]>([]);
  const [marks, setMarks] = useState<Mark[] | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('group');
  const [archived, setArchived] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [event, setEvent] = useState<AttendanceEvent>('sunday');
  const [kind, setKind] = useState<'all' | Classification>('all');
  const [adding, setAdding] = useState(false);
  const [view, setView] = useState<'totals' | 'sheet'>('totals');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { attendanceYears(event).then(setYears).catch(() => {}); }, [event]);
  useEffect(() => {
    setMarks(null);
    Promise.all([listAttendees(), marksBetween(`${year}-01-01`, `${year}-12-31`, event)])
      .then(([p, m]) => { setPeople(p); setMarks(m); })
      .catch((e) => setError(errMessage(e)));
  }, [year, event]);

  const s = useMemo(() => summarise(marks ?? [], year), [marks, year]);
  const held = s.services;
  const avg = s.weekly.length ? s.weekly.reduce((t, w) => t + w.count, 0) / s.weekly.length : 0;
  const peak = Math.max(1, ...s.weekly.map((w) => w.count));
  const newThisYear = people.filter((p) => p.createdAt.startsWith(String(year)) && s.people.has(p.id)).length;
  const regulars = [...s.people.values()].filter((p) => held.year && p.year / held.year >= 0.75).length;

  const rows = people
    .filter((p) => (archived ? true : p.active || s.people.has(p.id)))
    // A members meeting lists who came and the members who didn't, not every visitor ever.
    .filter((p) => event === 'sunday' || s.people.has(p.id) || p.classification === 'member')
    .filter((p) => kind === 'all' || p.classification === kind)
    .filter((p) => matches(p.name, query))
    .map((p) => ({ p, sum: s.people.get(p.id) }))
    .sort((a, b) => {
      const ay = a.sum?.year ?? 0, by = b.sum?.year ?? 0;
      if (sort === 'most') return by - ay || a.p.name.localeCompare(b.p.name);
      if (sort === 'least') return ay - by || a.p.name.localeCompare(b.p.name);
      if (sort === 'recent') return (b.sum?.last ?? '').localeCompare(a.sum?.last ?? '') || a.p.name.localeCompare(b.p.name);
      if (sort === 'group') return byGroup(a.p, b.p);
      return a.p.name.localeCompare(b.p.name);
    });

  function downloadCsv() {
    const esc = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    const lines = [
      ['Name', 'Type', ...Q.map((q, i) => `${q} (of ${held.quarters[i]})`), `${year} (of ${held.year})`, 'Rate', 'Last here', 'Note'],
      ...rows.map(({ p, sum }) => [p.name, CLASS_LABELS[p.classification], ...(sum?.quarters ?? [0, 0, 0, 0]), sum?.year ?? 0, rate(sum?.year ?? 0, held.year), sum?.last ?? '', p.note ?? '']),
    ];
    const blob = new Blob([lines.map((l) => l.map(esc).join(',')).join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `attendance-${event === 'sunday' ? 'sunday' : 'members-meeting'}-${year}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const nextYear = Math.max(new Date().getFullYear(), ...years) + 1;
  async function openNextYear() {
    try {
      await addYear(nextYear);
      setYears(await attendanceYears(event));
      setYear(nextYear); setView('sheet'); setError(null);
    } catch (e) { setError(errMessage(e)); }
  }
  async function dropYear() {
    try {
      await removeYear(year);
      setYears(await attendanceYears(event));
      setYear(new Date().getFullYear()); setError(null);
    } catch (e) { setError(errMessage(e)); }
  }

  async function save(p: Attendee, patch: Partial<Pick<Attendee, 'name' | 'note' | 'active' | 'classification'>>) {
    try {
      await updateAttendee(p.id, patch);
      setPeople((ps) => ps.map((x) => (x.id === p.id ? { ...x, ...patch } : x)));
      setError(null);
    } catch (e) { setError(errMessage(e)); }
  }

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Attendance</h1>
          <p className="muted">Who came, by quarter and for the year — counted against the {event === 'sunday' ? 'Sundays' : 'members meetings'} that were recorded.</p>
        </div>
        <div className="actions">
          <div className="seg" role="tablist" aria-label="Which gathering">
            {(Object.keys(EVENT_LABELS) as AttendanceEvent[]).map((ev) => (
              <button key={ev} type="button" role="tab" aria-selected={event === ev} className={event === ev ? 'on' : ''}
                onClick={() => setEvent(ev)}>{EVENT_LABELS[ev]}</button>
            ))}
          </div>
          <YearTabs years={years} value={year} onChange={setYear} />
          {editable && event === 'sunday' && (
            <button type="button" className="secondary" title={`Opens ${nextYear} with all ${sundaysIn(nextYear).length} Sundays`}
              onClick={openNextYear}>+ Add {nextYear}</button>
          )}
          {editable && <Link className="button" to="/attendance">Check-in</Link>}
        </div>
      </div>
      {error && <div className="errors">{error}</div>}
      {year > new Date().getFullYear() && event === 'sunday' && (
        <p className="muted small">
          {year} is ready with {sundaysIn(year).length} Sundays. Each one opens for check-in when it arrives.
          {editable && marks?.length === 0 && <> <button type="button" className="link small" onClick={dropYear}>Remove {year}</button></>}
        </p>
      )}

      {marks === null ? <p className="muted">Loading…</p> : (
        <>
          <div className="kpis">
            <Kpi label={event === 'sunday' ? 'Sundays recorded' : 'Meetings recorded'} value={String(held.year)} sub={held.quarters.map((n, i) => `${Q[i]} ${n}`).join(' · ')} />
            <Kpi label={event === 'sunday' ? 'Average Sunday' : 'Average meeting'} value={avg ? avg.toFixed(avg < 10 ? 1 : 0) : '—'}
              sub={s.weekly.length ? `Highest ${peak} on ${short(s.weekly.find((w) => w.count === peak)!.date)}` : 'Nobody checked in yet'} />
            <Kpi label="People seen" value={String(s.people.size)}
              sub={CLASSIFICATIONS.map((k) => [k, people.filter((p) => p.classification === k && s.people.has(p.id)).length] as const)
                .filter(([, n]) => n).map(([k, n]) => `${n} ${(n === 1 ? CLASS_LABELS[k] : CLASS_GROUPS[k]).toLowerCase()}`).join(' · ') || `${regulars} came 75% or more`} />
            <Kpi label="New this year" value={String(newThisYear)} sub="Added to the list and came" />
          </div>

          {s.weekly.length > 0 && (
            <div className="card">
              <div className="card-head">
                <div>
                  <h2>{event === 'sunday' ? 'Each Sunday' : 'Each meeting'}</h2>
                  <p className="muted small">How many people were checked in.</p>
                </div>
              </div>
              <div className="weeks" role="img" aria-label={`Weekly attendance in ${year}, from ${Math.min(...s.weekly.map((w) => w.count))} to ${peak}`}>
                {s.weekly.map((w) => (
                  <div key={w.date} className={`wk q${(Number(w.date.slice(5, 7)) - 1) / 3 | 0}`} title={`${short(w.date)}: ${w.count}`}>
                    <i style={{ height: `${(w.count / peak) * 100}%` }} />
                  </div>
                ))}
              </div>
              <div className="weeks-axis small dim">{QMONTHS.map((m) => <span key={m}>{m}</span>)}</div>
            </div>
          )}

          <div className="card">
            <div className="card-head">
              <div>
                <h2>By person</h2>
                <p className="muted small">{view === 'sheet' ? `Every ${event === 'sunday' ? 'Sunday' : 'meeting'} of ${year}, like the spreadsheet.`
                  : `${event === 'sunday' ? 'Sundays' : 'Meetings'} attended out of those recorded. Darker is more often.`}</p>
              </div>
              <div className="actions">
                <div className="seg" role="tablist" aria-label="View">
                  {([['totals', 'Totals'], ['sheet', 'Full sheet']] as const).map(([k, label]) => (
                    <button key={k} type="button" role="tab" aria-selected={view === k} className={view === k ? 'on' : ''}
                      onClick={() => setView(k)}>{label}</button>
                  ))}
                </div>
                {view === 'totals' && <button type="button" className="secondary" onClick={downloadCsv} disabled={!rows.length}>Download CSV</button>}
              </div>
            </div>

            <div className="table-tools">
              <input type="search" value={query} placeholder="Find someone" aria-label="Find someone" onChange={(e) => setQuery(e.target.value)} />
              <select value={sort} aria-label="Sort by" onChange={(e) => setSort(e.target.value as Sort)}>
                <option value="group">By group, A–Z</option>
                <option value="most">Most often first</option>
                <option value="least">Least often first</option>
                <option value="recent">Most recently here</option>
                <option value="name">Name</option>
              </select>
              <select value={kind} aria-label="Type" onChange={(e) => setKind(e.target.value as 'all' | Classification)}>
                <option value="all">All types</option>
                {CLASSIFICATIONS.map((k) => <option key={k} value={k}>{CLASS_GROUPS[k]}</option>)}
              </select>
              <label className="check small"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />Show archived</label>
              {editable && <button type="button" className="secondary" onClick={() => setAdding(!adding)}>{adding ? 'Close' : 'Add a person'}</button>}
            </div>
            {adding && (
              <form className="formwell add-attendee" onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const name = String(f.get('name') ?? '').trim();
                if (!name) return;
                addAttendee(name, String(f.get('note') ?? ''), f.get('kind') as Classification)
                  .then((p) => { setPeople((ps) => [...ps, p]); setAdding(false); setError(null); })
                  .catch((err) => setError((err as { code?: string }).code === '23505' ? `${name} is already on the list.` : errMessage(err)));
              }}>
                <span className="formwell-title">Add a person</span>
                <div className="add-attendee-fields">
                  <label>Name<input name="name" required maxLength={120} autoFocus /></label>
                  <label>Type
                    <select name="kind" defaultValue="visitor">
                      {CLASSIFICATIONS.map((k) => <option key={k} value={k}>{CLASS_LABELS[k]}</option>)}
                    </select>
                  </label>
                  <label>Note <span className="optional">optional</span><input name="note" maxLength={300} /></label>
                  <button>Add</button>
                </div>
              </form>
            )}

            {rows.length === 0 ? <p className="muted">Nobody to show.</p> : view === 'sheet' ? (
              <AttendanceSheet rows={rows.map((r) => r.p)} marks={marks} year={year} event={event}
                grouped={sort === 'group' && kind === 'all'} editable={editable} onChange={setMarks} />
            ) : (
              <div className="scroll">
                <table className="list att">
                  <thead>
                    <tr>
                      <th>Person</th>
                      <th>Type</th>
                      {Q.map((q, i) => <th key={q} className="num">{q}<span className="th-sub">of {held.quarters[i]}</span></th>)}
                      <th className="num">{year}<span className="th-sub">of {held.year}</span></th>
                      <th>Last here</th>
                      {editable && <th aria-label="Actions" />}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ p, sum }) => (
                      <tr key={p.id} className={p.active ? '' : 'archived'}>
                        <td data-label="Person">
                          {editing === p.id ? (
                            <form className="inline-edit" onSubmit={(e) => {
                              e.preventDefault();
                              const f = new FormData(e.currentTarget);
                              const name = String(f.get('name') ?? '').trim();
                              if (name) save(p, { name, note: String(f.get('note') ?? '').trim() || null }).then(() => setEditing(null));
                            }}>
                              <input name="name" defaultValue={p.name} aria-label="Name" autoFocus />
                              <input name="note" defaultValue={p.note ?? ''} placeholder="Note" aria-label="Note" />
                              <button>Save</button>
                              <button type="button" className="link" onClick={() => setEditing(null)}>Cancel</button>
                            </form>
                          ) : (
                            <div className="who">
                              <strong>{p.name}</strong>
                              {(p.note || !p.active) && <span className="dim">{!p.active && 'Archived'}{!p.active && p.note && ' · '}{p.note}</span>}
                            </div>
                          )}
                        </td>
                        <td data-label="Type">
                          {editable ? (
                            <select className={`kind-select ${p.classification}`} value={p.classification}
                              aria-label={`Type for ${p.name}`}
                              onChange={(e) => save(p, { classification: e.target.value as Classification })}>
                              {CLASSIFICATIONS.map((k) => <option key={k} value={k}>{CLASS_LABELS[k]}</option>)}
                            </select>
                          ) : <span className={`kind ${p.classification}`}>{CLASS_LABELS[p.classification]}</span>}
                        </td>
                        {[0, 1, 2, 3].map((i) => {
                          const n = sum?.quarters[i] ?? 0, h = held.quarters[i];
                          return (
                            <td key={i} data-label={Q[i]} className="num">
                              <span className={`heat ${band(n, h)}`} title={h ? `${n} of ${h} Sundays (${rate(n, h)})` : 'No Sundays recorded'}>
                                {h ? n : '—'}
                              </span>
                            </td>
                          );
                        })}
                        <td data-label={String(year)} className="num">
                          <strong>{sum?.year ?? 0}</strong> <span className="dim">{rate(sum?.year ?? 0, held.year)}</span>
                        </td>
                        <td data-label="Last here">{sum?.last ? short(sum.last) : <span className="faint">—</span>}</td>
                        {editable && (
                          <td className="row-actions">
                            <button type="button" className="link small" onClick={() => setEditing(p.id)}>Edit</button>
                            <button type="button" className="link small" onClick={() => save(p, { active: !p.active })}>
                              {p.active ? 'Archive' : 'Restore'}
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {view === 'totals' && <div className="meter-legend small">
              <span><i className="heat-sw hi" />75%+ of Sundays</span>
              <span><i className="heat-sw mid" />40–74%</span>
              <span><i className="heat-sw lo" />Under 40%</span>
            </div>}
          </div>
        </>
      )}
    </div>
  );
}
