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

