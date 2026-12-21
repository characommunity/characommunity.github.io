import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

type Cutoff = { starts_on: string; year: number };
let cache: Promise<Cutoff[]> | null = null;
const cutoffs = () => (cache ??= Promise.resolve(
  supabase.from('budget_cutoffs').select('starts_on, year').order('starts_on')
    .then(({ data }) => (data ?? []) as Cutoff[]),
));
const day = (d: string) => new Date(`${d}T12:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const dayBefore = (d: string) => { const x = new Date(`${d}T12:00`); x.setDate(x.getDate() - 1); return x.toISOString().slice(0, 10); };

/**
 * One line explaining where the year's books split: once finance closes a
 * year, requests submitted after the cutoff count toward the next budget,
 * even for receipts dated in the old year.
 */
export default function YearCutoffNote({ year }: { year: number | null }) {
  const [rows, setRows] = useState<Cutoff[]>([]);
  useEffect(() => { cutoffs().then(setRows).catch(() => {}); }, []);
  if (year == null) return null;
  const into = rows.find((c) => c.year === year);
  const outOf = rows.find((c) => c.year === year + 1);
  if (!into && !outOf) return null;
  return (
    <p className="muted small cutoff-note">
      {into && <>Includes requests submitted from {day(into.starts_on)} on, even for receipts dated in {year - 1}. </>}
      {outOf && <>Requests submitted after {day(dayBefore(outOf.starts_on))} count toward {outOf.year}, not {year}.</>}
    </p>
  );
}
