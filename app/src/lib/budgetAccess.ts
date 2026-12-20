import { supabase } from './supabase';
import { auditActor } from './operator';

/**
 * View access to one budget category, in every year it exists. Someone who
 * leads several ministries gets several rows. Granted by finance and pastors
 * (RLS: budget_viewers_write); the person sees the plan and spending for exactly
 * these, year by year.
 */
export type BudgetGrant = { userId: string; category: string };

export type CategorySpend = {
  category: string; spentOn: string | null; description: string | null; payee: string | null;
  amount: number; status: string | null; source: 'app' | 'sheet';
};

const check = <T,>(r: { data: T | null; error: unknown }): T => { if (r.error) throw r.error; return r.data as T; };

/** Every grant the caller may see: their own, or everyone's for finance, pastors and leadership. */
export async function listGrants(filter: { userId?: string } = {}): Promise<BudgetGrant[]> {
  let q = supabase.from('budget_viewers').select('user_id, category').order('category');
  if (filter.userId) q = q.eq('user_id', filter.userId);
  return (check(await q) as { user_id: string; category: string }[]).map((r) => ({ userId: r.user_id, category: r.category }));
}

export async function grantCategories(userId: string, categories: string[], who: string) {
  if (!categories.length) return;
  check(await supabase.from('budget_viewers').upsert(
    categories.map((category) => ({ user_id: userId, category })),
    { onConflict: 'user_id,category', ignoreDuplicates: true },
  ));
  await supabase.from('audit_log').insert({ actor: auditActor(), action: 'budget_access.granted', payload: { user: who, categories } });
}

export async function revokeCategory(g: BudgetGrant, who: string) {
  check(await supabase.from('budget_viewers').delete().eq('user_id', g.userId).eq('category', g.category));
  await supabase.from('audit_log').insert({ actor: auditActor(), action: 'budget_access.revoked', payload: { user: who, category: g.category } });
}

/** The years each of these categories has a budget, newest first. */
export async function yearsOf(categories: string[]): Promise<Map<number, string[]>> {
  if (!categories.length) return new Map();
  const rows = check(await supabase.from('category_years').select('year, category').in('category', categories)) as
    { year: number; category: string }[];
  const m = new Map<number, string[]>();
  for (const r of rows.sort((a, b) => b.year - a.year || a.category.localeCompare(b.category))) {
    m.set(r.year, [...(m.get(r.year) ?? []), r.category]);
  }
  return m;
}

/** Spending for a year in the categories the caller may see (all of them, for budget roles). */
export async function categorySpending(year: number): Promise<CategorySpend[]> {
  const rows = check(await supabase.rpc('category_spending', { for_year: year })) as {
    category: string; spent_on: string | null; description: string | null; payee: string | null;
    amount: number; status: string | null; source: 'app' | 'sheet';
  }[];
  return rows.map((r) => ({
    category: r.category, spentOn: r.spent_on, description: r.description, payee: r.payee,
    amount: Number(r.amount), status: r.status, source: r.source,
  })).sort((a, b) => (b.spentOn ?? '').localeCompare(a.spentOn ?? ''));
}

/** Planned lines for the given categories in a year (RLS returns only the visible ones). */
export async function plannedLines(year: number, categories: string[]) {
  if (!categories.length) return [];
  const rows = check(await supabase.from('budget_items')
    .select('id, category, month, item, unit_cost, units, total, justification')
    .eq('year', year).in('category', categories).order('month', { nullsFirst: true })) as {
      id: string; category: string; month: number | null; item: string | null;
      unit_cost: number; units: number; total: number; justification: string | null;
    }[];
  return rows.map((r) => ({ ...r, unit_cost: Number(r.unit_cost), units: Number(r.units), total: Number(r.total) }));
}
