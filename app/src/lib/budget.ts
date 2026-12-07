import { supabase } from './supabase';
import { loadLedger } from './ledger';

export type CategoryYear = {
  year: number; category: string; code: string;
  budget_line: string | null; owners: string | null; notes: string | null;
};

export type BudgetYear = {
  categories: CategoryYear[];
  budget: Map<string, number>;          // category -> planned
  spent: Map<string, number>;           // category -> spent (app + history)
  income: Map<string, number>;          // category -> other income
  otherIncome: { id: string; received_on: string; description: string; category: string | null; amount: number }[];
  lifeGroups: { id: string; name: string; budget: [number, number]; spent: [number, number] }[];
  uncategorised: number;
};

const add = (m: Map<string, number>, k: string | null, v: number) => m.set(k ?? '', (m.get(k ?? '') ?? 0) + v);
const half = (date: string | null) => (date && Number(date.slice(5, 7)) >= 8 ? 1 : 0);
const check = <T,>(r: { data: T | null; error: unknown }): T => { if (r.error) throw r.error; return r.data as T; };

/** Years that have categories configured, newest first. */
export async function budgetYears(): Promise<number[]> {
  const rows = check(await supabase.from('category_years').select('year'));
  return [...new Set((rows as { year: number }[]).map((r) => r.year))].sort((a, b) => b - a);
}

/**
 * Plan against actual for one year. Spending is app receipts (not rejected) by
 * the year they were spent, plus imported tracker rows that were not filed
 * through the app — those already count via their request.
 */
export async function loadBudgetYear(year: number): Promise<BudgetYear> {
  const from = `${year}-01-01`, to = `${year}-12-31`;
  const [cats, items, lgb, groups, ledger, inc] = await Promise.all([
    supabase.from('category_years').select('*').eq('year', year).order('code').order('category'),
    supabase.from('budget_items').select('category, total, month, life_group_id').eq('year', year),
    supabase.from('life_group_budgets').select('half, life_group_id, amount').eq('year', year),
    supabase.from('life_groups').select('id, name').order('name'),
    loadLedger(year),
    supabase.from('other_income').select('id, received_on, description, category, amount')
      .gte('received_on', from).lte('received_on', to).order('received_on'),
  ]);

  const budget = new Map<string, number>();
  const planned = check(items) as { category: string; total: number; month: number | null; life_group_id: string | null }[];
  for (const i of planned) add(budget, i.category, Number(i.total));

  const spent = new Map<string, number>();
  const byGroup = new Map<string, [number, number]>();
  const spend = (category: string | null, amount: number, date: string | null, group: string | null) => {
    add(spent, category, amount);
    if (group) { const g = byGroup.get(group) ?? [0, 0]; g[half(date)] += amount; byGroup.set(group, g); }
  };
  for (const r of ledger) spend(r.category, r.amount, r.date, r.lifeGroupId);

  const otherIncome = (check(inc) as BudgetYear['otherIncome']).map((r) => ({ ...r, amount: Number(r.amount) }));
  const income = new Map<string, number>();
  for (const r of otherIncome) add(income, r.category, r.amount);

  const lgBudget = new Map<string, [number, number]>();
  for (const b of check(lgb) as { half: number; life_group_id: string; amount: number }[]) {
    const g = lgBudget.get(b.life_group_id) ?? [0, 0];
    g[b.half - 1] = Number(b.amount);
    lgBudget.set(b.life_group_id, g);
  }
  // A detailed budget plans each group month by month; fold that into the halves.
  for (const i of planned) {
    if (!i.life_group_id) continue;
    const g = lgBudget.get(i.life_group_id) ?? [0, 0];
    g[i.month && i.month >= 8 ? 1 : 0] += Number(i.total);
    lgBudget.set(i.life_group_id, g);
  }
  const lifeGroups = (check(groups) as { id: string; name: string }[])
    .filter((g) => lgBudget.has(g.id) || byGroup.has(g.id))
    .map((g) => ({ ...g, budget: lgBudget.get(g.id) ?? [0, 0] as [number, number], spent: byGroup.get(g.id) ?? [0, 0] as [number, number] }));

  return {
    categories: check(cats) as CategoryYear[], budget, spent, income, otherIncome, lifeGroups,
    uncategorised: spent.get('') ?? 0,
  };
}

export async function addOtherIncome(row: { received_on: string; description: string; category: string | null; amount: number }) {
  check(await supabase.from('other_income').insert(row));
}

export async function deleteOtherIncome(id: string) {
  check(await supabase.from('other_income').delete().eq('id', id));
}
