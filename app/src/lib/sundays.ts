/** Pure helpers for offerings: no Supabase client, so the tests can import them. */

export type Giver = { id: string; name: string; unmarked: boolean; active: boolean };

/* ------------------------------------------------------------------ dates */
// Sundays are calendar dates, not instants: build and print them in local time
// so a Saturday-evening entry in Virginia does not land on the wrong week.

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parse = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

/** The Sunday on or before `day`. */
export function sundayOf(day: string | Date = new Date()): string {
  const d = typeof day === 'string' ? parse(day) : new Date(day);
  d.setDate(d.getDate() - d.getDay());
  return iso(d);
}

/** The Sunday on or after `day`: the latest one attendance can be opened for. */
export function upcomingSunday(day: string | Date = new Date()): string {
  const s = sundayOf(day);
  return s === iso(typeof day === 'string' ? parse(day) : new Date(day)) ? s : addWeeks(s, 1);
}

export const isSunday = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && parse(s).getDay() === 0;

export function addWeeks(sunday: string, n: number): string {
  const d = parse(sunday);
  d.setDate(d.getDate() + 7 * n);
  return iso(d);
}

/** Every Sunday in a calendar year, in order. */
export function sundaysIn(year: number): string[] {
  const out: string[] = [];
  for (let s = sundayOf(`${year}-01-07`); s.startsWith(String(year)); s = addWeeks(s, 1)) out.push(s);
  return out;
}

export const sundayLabel = (s: string) =>
  parse(s).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Givers whose name looks like `typed`: every typed word starts some word of
 * the name, so "jon bae" finds "Jonathan Bae" and "yj" finds "YJ & Amy Lee".
 * Exact matches first.
 */
export function matchGivers(givers: Giver[], typed: string, limit = 6): Giver[] {
  const words = norm(typed).split(' ').filter(Boolean);
  if (!words.length) return [];
  const hits = givers.filter((g) => {
    const name = norm(g.name).split(' ');
    return g.active && words.every((w) => name.some((n) => n.startsWith(w)));
  });
  const exact = (g: Giver) => (norm(g.name) === norm(typed) ? 0 : 1);
  return hits.sort((a, b) => exact(a) - exact(b) || a.name.localeCompare(b.name)).slice(0, limit);
}


/* ------------------------------------------------------------------ recurring giving */

export type Frequency = 'weekly' | 'biweekly' | 'monthly';
export type Schedule = {
  frequency: Frequency;
  /** monthly only: the day of the month it arrives (1–28). */
  day_of_month: number | null;
  start_sunday: string;
  end_sunday: string | null;
};

export const FREQUENCY_LABELS: Record<Frequency, string> = {
  weekly: 'Every week', biweekly: 'Every other week', monthly: 'Monthly',
};

/**
 * The Sundays a schedule counts toward between two dates, inclusive. Weekly and
 * every-other-week count from the start Sunday; monthly counts toward the
 * Sunday of the week its day falls in. Mirrors public.recurring_due().
 */
export function recurringDue(g: Schedule, from: string, to: string): string[] {
  const lo = from > g.start_sunday ? from : g.start_sunday;
  const hi = g.end_sunday && g.end_sunday < to ? g.end_sunday : to;
  if (lo > hi) return [];
  const out: string[] = [];
  if (g.frequency === 'monthly') {
    const day = g.day_of_month ?? 1;
    let [y, m] = g.start_sunday.split('-').map(Number);
    const [hy, hm] = hi.split('-').map(Number);
    while (y < hy || (y === hy && m <= hm)) {
      const s = sundayOf(`${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
      if (s >= lo && s <= hi && s >= g.start_sunday) out.push(s);
      m += 1; if (m > 12) { m = 1; y += 1; }
    }
    return out;
  }
  const step = g.frequency === 'biweekly' ? 2 : 1;
  for (let s = g.start_sunday; s <= hi; s = addWeeks(s, step)) if (s >= lo) out.push(s);
  return out;
}

/** The first Sunday on or after `from` that the schedule counts toward, if any. */
export function nextDue(g: Schedule, from: string): string | null {
  const horizon = addWeeks(from, 60);
  return recurringDue(g, from, horizon)[0] ?? null;
}
