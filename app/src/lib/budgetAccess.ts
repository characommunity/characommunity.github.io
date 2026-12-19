import { supabase } from './supabase';
import { auditActor } from './operator';

/**
 * View access to one category's budget for one year. Someone who leads several
 * ministries gets several rows. Granted by finance and pastors (RLS:
 * budget_viewers_write); the person sees the plan and spending for exactly these.
 */
export type BudgetGrant = { userId: string; year: number; category: string };

export type CategorySpend = {
  category: string; spentOn: string | null; description: string | null; payee: string | null;
  amount: number; status: string | null; source: 'app' | 'sheet';
};

const check = <T,>(r: { data: T | null; error: unknown }): T => { if (r.error) throw r.error; return r.data as T; };
const toGrant = (r: { user_id: string; year: number; category: string }): BudgetGrant =>
  ({ userId: r.user_id, year: r.year, category: r.category });

/** Every grant the caller may see: their own, or everyone's for finance, pastors and leadership. */
export async function listGrants(filter: { year?: number; userId?: string } = {}): Promise<BudgetGrant[]> {
  let q = supabase.from('budget_viewers').select('user_id, year, category').order('year', { ascending: false }).order('category');
  if (filter.year) q = q.eq('year', filter.year);
  if (filter.userId) q = q.eq('user_id', filter.userId);
  return (check(await q) as { user_id: string; year: number; category: string }[]).map(toGrant);
}

export async function grantCategories(userId: string, year: number, categories: string[], who: string) {
  if (!categories.length) return;
  check(await supabase.from('budget_viewers').upsert(
    categories.map((category) => ({ user_id: userId, year, category })),
    { onConflict: 'user_id,year,category', ignoreDuplicates: true },
  ));
  await supabase.from('audit_log').insert({ actor: auditActor(), action: 'budget_access.granted', payload: { user: who, year, categories } });
}

export async function revokeCategory(g: BudgetGrant, who: string) {
  check(await supabase.from('budget_viewers').delete().eq('user_id', g.userId).eq('year', g.year).eq('category', g.category));
  await supabase.from('audit_log').insert({ actor: auditActor(), action: 'budget_access.revoked', payload: { user: who, year: g.year, category: g.category } });
}

/** Carry last year's access onto a new year, for the categories that year also has. */
export async function copyGrants(from: number, to: number, categories: Set<string>) {
  const rows = (await listGrants({ year: from })).filter((g) => categories.has(g.category));
  if (!rows.length) return 0;
  check(await supabase.from('budget_viewers').upsert(
    rows.map((g) => ({ user_id: g.userId, year: to, category: g.category })),
    { onConflict: 'user_id,year,category', ignoreDuplicates: true },
  ));
  return rows.length;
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
