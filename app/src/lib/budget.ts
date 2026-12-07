import { supabase } from './supabase';
import { loadLedger } from './ledger';
import { auditActor } from './operator';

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

/* ------------------------------------------------------------------ setup (finance) */

export type BudgetItem = {
  id: string; year: number; category: string; month: number | null; item: string | null;
  unit_cost: number; units: number; total: number; justification: string | null; life_group_id: string | null;
};

export async function listCategoryYears(year: number): Promise<CategoryYear[]> {
  return check(await supabase.from('category_years').select('*').eq('year', year).order('code').order('category')) as CategoryYear[];
}

export async function listBudgetItems(year: number): Promise<BudgetItem[]> {
  const rows = check(await supabase.from('budget_items')
    .select('id, year, category, month, item, unit_cost, units, total, justification, life_group_id')
    .eq('year', year).order('month', { nullsFirst: true }).order('item')) as BudgetItem[];
  return rows.map((r) => ({ ...r, unit_cost: Number(r.unit_cost), units: Number(r.units), total: Number(r.total) }));
}

export async function allCategoryNames(): Promise<string[]> {
  return (check(await supabase.from('categories').select('name').order('name')) as { name: string }[]).map((c) => c.name);
}

/** Add a category to a year (creating the name if it is new) or change its code, line or owners. */
export async function saveCategoryYear(row: Omit<CategoryYear, 'notes'> & { notes?: string | null }) {
  const name = row.category.trim();
  check(await supabase.from('categories').upsert({ name, code: row.code }, { onConflict: 'name', ignoreDuplicates: true }));
  check(await supabase.from('category_years').upsert({ ...row, category: name }));
}

/** Removes the category from the year, and its planned lines with it. */
export async function removeCategoryYear(year: number, category: string) {
  check(await supabase.from('category_years').delete().eq('year', year).eq('category', category));
}

export async function addBudgetItem(row: Omit<BudgetItem, 'id' | 'total'>) {
  check(await supabase.from('budget_items').insert(row));
}

export async function updateBudgetItem(id: string, patch: Partial<Omit<BudgetItem, 'id' | 'total' | 'year'>>) {
  check(await supabase.from('budget_items').update(patch).eq('id', id));
}

export async function deleteBudgetItem(id: string) {
  check(await supabase.from('budget_items').delete().eq('id', id));
}

export async function listLifeGroupBudgets(year: number) {
  return (check(await supabase.from('life_group_budgets').select('half, life_group_id, amount').eq('year', year)) as
    { half: 1 | 2; life_group_id: string; amount: number }[]).map((r) => ({ ...r, amount: Number(r.amount) }));
}

export async function setLifeGroupBudget(year: number, half: 1 | 2, lifeGroupId: string, amount: number | null) {
  if (amount === null) {
    check(await supabase.from('life_group_budgets').delete().eq('year', year).eq('half', half).eq('life_group_id', lifeGroupId));
  } else {
    check(await supabase.from('life_group_budgets').upsert({ year, half, life_group_id: lifeGroupId, amount }));
  }
}

/**
 * Start `to` from `from`: same categories, codes, lines and owners, and, if
 * asked, the same planned lines and life group budgets to edit from.
 */
export async function copyYear(from: number, to: number, withAmounts: boolean) {
  const cats = await listCategoryYears(from);
  if (!cats.length) throw new Error(`${from} has no categories to copy.`);
  check(await supabase.from('category_years').upsert(cats.map((c) => ({ ...c, year: to }))));
  if (!withAmounts) return;
  const items = await listBudgetItems(from);
  if (items.length) {
    check(await supabase.from('budget_items').insert(items.map(({ id: _id, total: _t, ...i }) => ({ ...i, year: to }))));
  }
  const lg = await listLifeGroupBudgets(from);
  if (lg.length) check(await supabase.from('life_group_budgets').upsert(lg.map((r) => ({ ...r, year: to }))));
  await supabase.from('audit_log').insert({ actor: auditActor(), action: 'budget.copied', payload: { from, to, withAmounts } });
}
