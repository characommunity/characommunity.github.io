import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { errMessage } from '../lib/api';
import {
  CLASS_GROUPS, CLASS_LABELS, checkIn, undoCheckIn, type Attendee, type AttendanceEvent,
} from '../lib/attendance';
import type { Mark } from '../lib/attendanceSummary';
import { sundayOf, sundaysIn, upcomingSunday } from '../lib/sundays';

const head = (d: string) => new Date(`${d}T12:00`).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' });
const month = (d: string) => new Date(`${d}T12:00`).toLocaleDateString(undefined, { month: 'short' });

/**
 * The whole year as a spreadsheet, like the one the welcoming team kept: a row
 * per person, a column per Sunday (or members meeting), a ✓ where they came, and
 * totals along both edges. Anyone who can take attendance can tap a cell to fix it.
 */
export default function AttendanceSheet({ rows, marks, year, event, grouped, editable, onChange }: {
  rows: Attendee[]; marks: Mark[]; year: number; event: AttendanceEvent; grouped: boolean; editable: boolean;
  onChange: (m: Mark[]) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = (id: string, d: string) => `${id}|${d}`;
  const marked = useMemo(() => new Set(marks.map((m) => key(m.attendeeId, m.date))), [marks]);

  // Sundays: every Sunday of the year; ones after the next are greyed and can't be
  // tapped. Meetings: the dates that were recorded.
  const upTo = sundayOf();
  const open = upcomingSunday();
  const future = (d: string) => event === 'sunday' && d > open;
  const dates = useMemo(() => {
    const recorded = new Set(marks.map((m) => m.date));
    if (event !== 'sunday') return [...recorded].sort();
    return [...new Set([...sundaysIn(year), ...recorded])].sort();
  }, [marks, year, event]);
  // This year opens on the latest Sunday; any other year opens at January.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = scroller.current, th = box?.querySelector<HTMLElement>('th.date.latest');
    if (box) box.scrollLeft = th ? Math.max(0, th.offsetLeft - box.clientWidth * 0.7) : 0;
  }, [year, event]);
  const perDate = useMemo(() => {
    const ids = new Set(rows.map((p) => p.id));
    const c = new Map<string, number>();
    for (const m of marks) if (ids.has(m.attendeeId)) c.set(m.date, (c.get(m.date) ?? 0) + 1);
    return c;
  }, [marks, rows]);
  const perPerson = (id: string) => dates.reduce((n, d) => n + (marked.has(key(id, d)) ? 1 : 0), 0);

  async function toggle(p: Attendee, d: string) {
    if (!editable || busy || future(d)) return;
    const on = !marked.has(key(p.id, d));
    setBusy(key(p.id, d));
    try {
      await (on ? checkIn(p.id, d, event) : undoCheckIn(p.id, d, event));
      onChange(on ? [...marks, { attendeeId: p.id, date: d }] : marks.filter((m) => !(m.attendeeId === p.id && m.date === d)));
      setError(null);
    } catch (e) { setError(`Couldn't save ${p.name}: ${errMessage(e)}`); }
    finally { setBusy(null); }
  }

  function downloadCsv() {
    const esc = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    const lines = [
      ['Name', 'Type', ...dates, 'Total'],
      ...rows.map((p) => [p.name, CLASS_LABELS[p.classification], ...dates.map((d) => (marked.has(key(p.id, d)) ? 1 : '')), perPerson(p.id)]),
      ['Total', '', ...dates.map((d) => perDate.get(d) ?? (future(d) ? '' : 0)), ''],
    ];
    const blob = new Blob([lines.map((l) => l.map(esc).join(',')).join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `attendance-sheet-${event === 'sunday' ? 'sunday' : 'members-meeting'}-${year}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  if (!dates.length) return <p className="muted">Nothing recorded for {year} yet.</p>;

  return (
    <div className="stack sheet-wrap">
      <div className="sheet-head">
        <p className="muted small">
          {rows.length} people × {dates.length} {event === 'sunday' ? 'Sundays' : 'meetings'}.
          {editable && ' Tap a cell to add or remove a check-in.'}
        </p>
        <button type="button" className="secondary" onClick={downloadCsv}>Download sheet</button>
      </div>
      {error && <div className="errors" role="alert">{error}</div>}
      <div className="sheet-scroll" ref={scroller}>
        <table className="sheet">
          <thead>
            <tr className="sheet-months">
              <th className="sticky-col" />
              {dates.map((d, i) => (
                <th key={d} className={i === 0 || month(d) !== month(dates[i - 1]) ? 'm-start' : ''}>
                  {i === 0 || month(d) !== month(dates[i - 1]) ? month(d) : ''}
                </th>
              ))}
              <th className="sticky-right" />
            </tr>
            <tr>
              <th className="sticky-col">Name</th>
              {dates.map((d) => <th key={d} className={`date${future(d) ? ' future' : ''}${d === upTo ? ' latest' : ''}`}>{head(d)}</th>)}
              <th className="sticky-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p, i) => (
              <Fragment key={p.id}>
                {grouped && p.classification !== rows[i - 1]?.classification && (
                  <tr className="sheet-group"><th className="sticky-col" colSpan={1}>{CLASS_GROUPS[p.classification]}</th><td colSpan={dates.length + 1} /></tr>
                )}
                <tr className={p.active ? '' : 'archived'}>
                  <th className="sticky-col name" scope="row" title={p.note ?? undefined}>{p.name}</th>
                  {dates.map((d) => {
                    const on = marked.has(key(p.id, d));
                    return (
                      <td key={d} className={`cell${on ? ' on' : ''}${future(d) ? ' future' : ''}${busy === key(p.id, d) ? ' busy' : ''}`}
                        onClick={editable && !future(d) ? () => toggle(p, d) : undefined}
                        aria-label={`${p.name}, ${d}: ${on ? 'here' : 'not here'}`}>{on ? '✓' : ''}</td>
                    );
                  })}
                  <td className="sticky-right num"><strong>{perPerson(p.id)}</strong></td>
                </tr>
              </Fragment>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th className="sticky-col">Total</th>
              {dates.map((d) => <td key={d} className="num">{perDate.get(d) ?? (future(d) ? '' : 0)}</td>)}
              <td className="sticky-right" />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
