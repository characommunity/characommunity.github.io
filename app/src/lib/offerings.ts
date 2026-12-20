import { supabase } from './supabase';
export { addWeeks, isSunday, matchGivers, sundayLabel, sundayOf, sundaysIn, recurringDue, nextDue, FREQUENCY_LABELS } from './sundays.ts';

import type { Frequency, Giver } from './sundays.ts';
export type { Frequency, Giver };
export type Offering = {
  id: string;
  giver_id: string;
  sunday: string;
  amount: number;
  note: string | null;
  recurring_id?: string | null;
  givers?: { name: string } | null;
};
export type SundayTotal = { sunday: string; total: number; offerings: number };

/* ------------------------------------------------------------------ givers */

export async function listGivers(): Promise<Giver[]> {
  const { data, error } = await supabase.from('givers').select('id, name, unmarked, active').order('name');
  if (error) throw error;
  return data ?? [];
}

export async function createGiver(name: string): Promise<Giver> {
  const { data, error } = await supabase.from('givers')
    .insert({ name: name.trim() }).select('id, name, unmarked, active').single();
  if (error) throw error;
  return data;
}

/* ------------------------------------------------------------------ offerings */

const SELECT = 'id, giver_id, sunday, amount, note, recurring_id, givers(name)';

export async function listOfferings(from: string, to: string): Promise<Offering[]> {
  await postRecurring();
  const { data, error } = await supabase.from('offerings').select(SELECT)
    .gte('sunday', from).lte('sunday', to)
    .order('sunday').order('created_at');
  if (error) throw error;
  return (data ?? []) as unknown as Offering[];
}

export async function addOffering(giverId: string, sunday: string, amount: number, note = '') {
  const { data, error } = await supabase.from('offerings')
    .insert({ giver_id: giverId, sunday, amount, note: note.trim() || null })
    .select(SELECT).single();
  if (error) throw error;
  return data as unknown as Offering;
}

export async function updateOffering(id: string, amount: number) {
  const { error } = await supabase.from('offerings').update({ amount }).eq('id', id);
  if (error) throw error;
}

export async function deleteOffering(id: string) {
  const { error } = await supabase.from('offerings').delete().eq('id', id);
  if (error) throw error;
}

/** Sunday totals with no names — what leaders are allowed to see. */
export async function offeringTotals(from: string, to: string): Promise<SundayTotal[]> {
  await postRecurring();
  const { data, error } = await supabase.rpc('offering_totals', { from_date: from, to_date: to });
  if (error) throw error;
  return (data ?? []).map((r: SundayTotal) => ({ ...r, total: Number(r.total), offerings: Number(r.offerings) }));
}

export const money = (n: number) =>
  n.toLocaleString(undefined, { style: 'currency', currency: 'USD' });

/* ------------------------------------------------------------------ recurring giving */

export type RecurringGift = {
  id: string;
  giver_id: string;
  amount: number;
  frequency: Frequency;
  day_of_month: number | null;
  start_sunday: string;
  end_sunday: string | null;
  method: string | null;
  note: string | null;
  posted_through: string | null;
  givers?: { name: string } | null;
};
export type RecurringInput = Omit<RecurringGift, 'id' | 'posted_through' | 'givers'>;

const RSELECT = 'id, giver_id, amount, frequency, day_of_month, start_sunday, end_sunday, method, note, posted_through, givers(name)';

/**
 * Add any recurring gifts that have come due as ordinary offerings. Idempotent
 * and cheap; every read of offerings or totals calls it first, so nobody has to
 * remember to. A failure is not worth blocking the page for.
 */
let posting: Promise<void> | null = null;
export function postRecurring(): Promise<void> {
  posting ??= (async () => {
    try { await supabase.rpc('post_recurring_gifts'); } catch { /* best effort */ }
    finally { setTimeout(() => { posting = null; }, 5000); }
  })();
  return posting;
}

export async function listRecurring(): Promise<RecurringGift[]> {
  const { data, error } = await supabase.from('recurring_gifts').select(RSELECT).order('start_sunday', { ascending: false });
  if (error) throw error;
  return ((data ?? []) as unknown as RecurringGift[]).map((g) => ({ ...g, amount: Number(g.amount) }));
}

export async function saveRecurring(input: RecurringInput, id?: string) {
  const row = { ...input, method: input.method?.trim() || null, note: input.note?.trim() || null,
    day_of_month: input.frequency === 'monthly' ? input.day_of_month : null };
  const { error } = id
    ? await supabase.from('recurring_gifts').update(row).eq('id', id)
    : await supabase.from('recurring_gifts').insert(row);
  if (error) throw error;
  posting = null;
  await postRecurring();
}

/** Stop a schedule after `last` (a Sunday). Gifts already added stay. */
export async function stopRecurring(id: string, last: string) {
  const { error } = await supabase.from('recurring_gifts').update({ end_sunday: last }).eq('id', id);
  if (error) throw error;
}

/** Totals by schedule for a year, from the offerings it posted. */
export async function recurringPosted(year: number): Promise<Map<string, { count: number; total: number }>> {
  const { data, error } = await supabase.from('offerings').select('recurring_id, amount')
    .not('recurring_id', 'is', null).gte('sunday', `${year}-01-01`).lte('sunday', `${year}-12-31`);
  if (error) throw error;
  const m = new Map<string, { count: number; total: number }>();
  for (const r of (data ?? []) as { recurring_id: string; amount: number }[]) {
    const cur = m.get(r.recurring_id) ?? { count: 0, total: 0 };
    m.set(r.recurring_id, { count: cur.count + 1, total: cur.total + Number(r.amount) });
  }
  return m;
}
