import { supabase } from './supabase';
export { addWeeks, isSunday, matchGivers, sundayLabel, sundayOf, sundaysIn } from './sundays.ts';

import type { Giver } from './sundays.ts';
export type { Giver };
export type Offering = {
  id: string;
  giver_id: string;
  sunday: string;
  amount: number;
  note: string | null;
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

const SELECT = 'id, giver_id, sunday, amount, note, givers(name)';

export async function listOfferings(from: string, to: string): Promise<Offering[]> {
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
  const { data, error } = await supabase.rpc('offering_totals', { from_date: from, to_date: to });
  if (error) throw error;
  return (data ?? []).map((r: SundayTotal) => ({ ...r, total: Number(r.total), offerings: Number(r.offerings) }));
}

export const money = (n: number) =>
  n.toLocaleString(undefined, { style: 'currency', currency: 'USD' });
