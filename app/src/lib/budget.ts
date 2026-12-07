import { supabase } from './supabase';
import { auditActor } from './operator';
import type { DetailedBudget, YearWorkbook } from './importers';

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
  const [cats, items, lgb, groups, lines, hist, inc] = await Promise.all([
    supabase.from('category_years').select('*').eq('year', year).order('code').order('category'),
    supabase.from('budget_items').select('category, total, month, life_group_id').eq('year', year),
    supabase.from('life_group_budgets').select('half, life_group_id, amount').eq('year', year),
    supabase.from('life_groups').select('id, name').order('name'),
    supabase.from('line_items').select('item_category, amount, spend_date, life_group_id, requests!inner(status)')
      .gte('spend_date', from).lte('spend_date', to).neq('requests.status', 'rejected'),
    supabase.from('historical_expenses').select('category, amount, spent_on, life_group_id').eq('year', year).is('request_id', null),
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
  for (const l of check(lines) as { item_category: string | null; amount: number; spend_date: string; life_group_id: string | null }[]) {
    spend(l.item_category, Number(l.amount), l.spend_date, l.life_group_id);
  }
  for (const h of check(hist) as { category: string | null; amount: number; spent_on: string | null; life_group_id: string | null }[]) {
    spend(h.category, Number(h.amount), h.spent_on, h.life_group_id);
  }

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

/* ------------------------------------------------------------------ imports */

async function ensureCategories(year: number, rows: { name: string; code: string; budget_line?: string | null; owners?: string | null }[]) {
  const existing = new Set((check(await supabase.from('categories').select('name')) as { name: string }[]).map((c) => c.name));
  const missing = rows.filter((r) => !existing.has(r.name));
  if (missing.length) check(await supabase.from('categories').insert(missing.map((r) => ({ name: r.name, code: r.code }))));
  check(await supabase.from('category_years').upsert(rows.map((r) => ({
    year, category: r.name, code: r.code,
    ...(r.budget_line !== undefined ? { budget_line: r.budget_line } : {}),
    ...(r.owners !== undefined ? { owners: r.owners } : {}),
  }))));
}

/** Group names to ids, creating any group the sheet names that does not exist yet. */
async function groupIds(names: string[]): Promise<Map<string, string>> {
  const want = [...new Set(names.filter(Boolean))];
  let rows = check(await supabase.from('life_groups').select('id, name')) as { id: string; name: string }[];
  const missing = want.filter((n) => !rows.some((r) => r.name === n));
  if (missing.length) {
    check(await supabase.from('life_groups').insert(missing.map((name) => ({ name }))));
    rows = check(await supabase.from('life_groups').select('id, name')) as { id: string; name: string }[];
  }
  return new Map(rows.map((r) => [r.name, r.id]));
}

const chunks = <T,>(xs: T[], n = 200) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

/**
 * Load a year workbook. Re-importing the same year replaces what the previous
 * import put in; anything entered in the app itself is left alone.
 */
export async function importYearWorkbook(p: YearWorkbook, year: number, log: (m: string) => void) {
  log('Categories and budgets…');
  await ensureCategories(year, p.categories.map((c) => ({ name: c.name, code: c.code })));
  check(await supabase.from('budget_items').delete().eq('year', year).eq('imported', true));
  const budgeted = p.categories.filter((c) => c.budget);
  if (budgeted.length) check(await supabase.from('budget_items').insert(budgeted.map((c) => ({
    year, category: c.name, item: `${year} budget`, unit_cost: c.budget, units: 1, imported: true,
  }))));

  const groups = await groupIds([...p.lifeGroupBudgets.map((b) => b.group), ...p.expenses.map((e) => e.lifeGroup ?? '')]);
  if (p.lifeGroupBudgets.length) {
    check(await supabase.from('life_group_budgets').upsert(p.lifeGroupBudgets.map((b) => ({
      year, half: b.half, life_group_id: groups.get(b.group), amount: b.amount,
    }))));
  }

  log('Other income…');
  check(await supabase.from('other_income').delete().eq('imported', true)
    .gte('received_on', `${year}-01-01`).lte('received_on', `${year}-12-31`));
  if (p.income.length) check(await supabase.from('other_income').insert(p.income.map((i) => ({
    received_on: i.receivedOn, description: i.description, category: i.category, amount: i.amount, imported: true,
  }))));

  log('Expenses…');
  const ids = [...new Set(p.expenses.map((e) => e.requestId).filter(Boolean))] as string[];
  const known = new Set(ids.length
    ? (check(await supabase.from('requests').select('id').in('id', ids)) as { id: string }[]).map((r) => r.id) : []);
  check(await supabase.from('historical_expenses').delete().eq('year', year));
  for (const part of chunks(p.expenses)) {
    check(await supabase.from('historical_expenses').insert(part.map((e) => ({
      year, payee: e.payee, spent_on: e.spentOn, amount: e.amount, category: e.category, code: e.code,
      description: e.description, life_group_id: e.lifeGroup ? groups.get(e.lifeGroup) ?? null : null,
      receipt_links: e.receiptLinks, expense_links: e.expenseLinks, check_received: e.checkReceived,
      request_id: e.requestId && known.has(e.requestId) ? e.requestId : null,
      source_row: e.row, issues: e.issues,
    }))));
  }

  log('Offerings…');
  let givers = check(await supabase.from('givers').select('id, name')) as { id: string; name: string }[];
  const newGivers = [...new Set(p.offerings.map((o) => o.giver))].filter((n) => !givers.some((g) => g.name === n));
  if (newGivers.length) {
    check(await supabase.from('givers').insert(newGivers.map((name) => ({ name }))));
    givers = check(await supabase.from('givers').select('id, name')) as { id: string; name: string }[];
  }
  const giverId = new Map(givers.map((g) => [g.name, g.id]));
  check(await supabase.from('offerings').delete().eq('imported', true)
    .gte('sunday', `${year}-01-01`).lte('sunday', `${year}-12-31`));
  for (const part of chunks(p.offerings)) {
    check(await supabase.from('offerings').insert(part.map((o) => ({
      giver_id: giverId.get(o.giver), sunday: o.sunday, amount: o.amount, imported: true,
    }))));
  }
  if (p.priorYearWeeks.length) check(await supabase.from('offering_week_totals').upsert(p.priorYearWeeks));

  await supabase.from('audit_log').insert({
    actor: auditActor(), action: 'import.year_workbook',
    payload: { year, expenses: p.expenses.length, offerings: p.offerings.length, income: p.income.length },
  });
  log('Done.');
}

/** Load a detailed budget: the year's categories, codes, owners and month-by-month plan. */
export async function importDetailedBudget(p: DetailedBudget, year: number, log: (m: string) => void) {
  log('Categories and codes…');
  await ensureCategories(year, p.categories.map((c) => ({
    name: c.name, code: c.code, budget_line: c.budgetLine, owners: c.owners,
  })));
  // Only groups that already exist: the parser has already left anything else unlinked.
  const groups = await groupIds([]);
  log('Budget items…');
  check(await supabase.from('budget_items').delete().eq('year', year).eq('imported', true));
  for (const part of chunks(p.items)) {
    check(await supabase.from('budget_items').insert(part.map((i) => ({
      year, category: i.category, month: i.month, item: i.item || null, unit_cost: i.unitCost, units: i.units,
      justification: i.justification, life_group_id: i.lifeGroup ? groups.get(i.lifeGroup) ?? null : null,
      imported: true,
    }))));
  }
  await supabase.from('audit_log').insert({
    actor: auditActor(), action: 'import.detailed_budget', payload: { year, items: p.items.length },
  });
  log('Done.');
}
