/**
 * Pure helpers for the welcoming team's attendance: no Supabase client, so the
 * tests can import them.
 *
 * A "service" is a Sunday on which anyone at all was checked in. Sundays nobody
 * recorded (a holiday, a week the team forgot) don't count against anyone.
 */

export type Mark = { attendeeId: string; date: string };

export type PersonSummary = {
  attendeeId: string;
  /** Sundays attended, per quarter (index 0 = Q1). */
  quarters: [number, number, number, number];
  year: number;
  /** First and most recent Sunday this person was checked in, this year. */
  first: string | null;
  last: string | null;
};

export type YearSummary = {
  /** Services held, per quarter and in the year. */
  services: { quarters: [number, number, number, number]; year: number };
  /** Head count for each service date, in date order. */
  weekly: { date: string; count: number }[];
  people: Map<string, PersonSummary>;
};

export const quarterOf = (date: string) => Math.floor((Number(date.slice(5, 7)) - 1) / 3);

export function summarise(marks: Mark[], year: number): YearSummary {
  const y = String(year);
  const inYear = marks.filter((m) => m.date.startsWith(y));
  const byDate = new Map<string, number>();
  for (const m of inYear) byDate.set(m.date, (byDate.get(m.date) ?? 0) + 1);
  const weekly = [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, count]) => ({ date, count }));

  const sq: [number, number, number, number] = [0, 0, 0, 0];
  for (const { date } of weekly) sq[quarterOf(date)]++;

  const people = new Map<string, PersonSummary>();
  for (const m of inYear) {
    let p = people.get(m.attendeeId);
    if (!p) { p = { attendeeId: m.attendeeId, quarters: [0, 0, 0, 0], year: 0, first: null, last: null }; people.set(m.attendeeId, p); }
    p.quarters[quarterOf(m.date)]++;
    p.year++;
    if (!p.first || m.date < p.first) p.first = m.date;
    if (!p.last || m.date > p.last) p.last = m.date;
  }
  return { services: { quarters: sq, year: weekly.length }, weekly, people };
}

/** "75%" of the services held, or "—" when there were none. */
export const rate = (attended: number, held: number) => (held ? `${Math.round((attended / held) * 100)}%` : '—');

/** Case- and accent-insensitive match on any word start, for the check-in search. */
export function matches(name: string, query: string) {
  const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const q = fold(query.trim());
  if (!q) return true;
  const n = fold(name);
  return n.startsWith(q) || n.includes(` ${q}`) || q.split(/\s+/).every((part) => n.includes(part));
}
