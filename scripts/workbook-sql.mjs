// Turns the finance team's spreadsheets into one SQL transaction to run against
// Supabase. One-time loading of history; day-to-day entry happens in the app.
//
//   node scripts/workbook-sql.mjs --year "2026 Ministry Expenses.xlsx" \
//        [--detailed "2027 Chara Detailed Budget.xlsx"] \
//        [--leaders "Samm/Sarah=Sammuel Moon,Sarah Moon;DJ/Michelle=…"] > load.sql
//
// No begin/commit of its own: `supabase db push` runs each file as one
// transaction, so a failure anywhere loads nothing. Wrap it yourself elsewhere.
//
// The output holds names and donor amounts: keep it out of the repo, run it,
// delete it. Re-running replaces what an earlier load of the same year put in
// (rows marked imported); anything entered in the app is left alone.
import readXlsxFile from 'read-excel-file/node';
import { parseDetailedBudget, parseNextYearBudget, parseYearWorkbook } from '../app/src/lib/importers.ts';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1]]);
  return acc;
}, []));

const q = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
const n = (v) => (v === null || v === undefined ? 'null' : String(Number(v)));
const arr = (xs) => (xs.length ? `array[${xs.map(q).join(',')}]::text[]` : `'{}'::text[]`);
const group = (name) => (name ? `(select id from public.life_groups where name = ${q(name)})` : 'null');
const values = (rows) => rows.map((r) => `  (${r.join(', ')})`).join(',\n');

async function sheets(file) {
  return Object.fromEntries((await readXlsxFile(file)).map((s) => [s.sheet, s.data]));
}

const out = [];
const leaders = (args.leaders ?? '').split(';').filter(Boolean).map((part) => {
  const [g, names] = part.split('=');
  return [g.trim(), names.split(',').map((s) => s.trim()).filter(Boolean)];
});

if (leaders.length) {
  out.push('-- life groups and their leaders');
  out.push(`insert into public.life_groups (name) values\n${values(leaders.map(([g]) => [q(g)]))}\non conflict (name) do nothing;`);
  out.push(`insert into public.life_group_leaders (life_group_id, display_name) values\n${values(
    leaders.flatMap(([g, names]) => names.map((nm) => [group(g), q(nm)])))}\non conflict (life_group_id, display_name) do nothing;`, '');
}

if (args.year) {
  const book = await sheets(args.year);
  const p = parseYearWorkbook(book, leaders.map(([g]) => g));
  const Y = p.year, from = q(`${Y}-01-01`), to = q(`${Y}-12-31`);
  out.push(`-- ${Y}: categories and budget`);
  out.push(`insert into public.categories (name, code) values\n${values(p.categories.map((c) => [q(c.name), q(c.code)]))}\non conflict (name) do nothing;`);
  out.push(`insert into public.category_years (year, category, code) values\n${values(p.categories.map((c) => [Y, q(c.name), q(c.code)]))}\non conflict (year, category) do update set code = excluded.code;`);
  out.push(`delete from public.budget_items where year = ${Y} and imported;`);
  out.push(`insert into public.budget_items (year, category, item, unit_cost, units, imported) values\n${values(
    p.categories.filter((c) => c.budget).map((c) => [Y, q(c.name), q(`${Y} budget`), n(c.budget), 1, 'true']))};`, '');

  if (p.lifeGroupBudgets.length) {
    out.push(`insert into public.life_groups (name) values\n${values([...new Set(p.lifeGroupBudgets.map((b) => b.group))].map((g) => [q(g)]))}\non conflict (name) do nothing;`);
    out.push(`insert into public.life_group_budgets (year, half, life_group_id, amount) values\n${values(
      p.lifeGroupBudgets.map((b) => [Y, b.half, group(b.group), n(b.amount)]))}\non conflict (year, half, life_group_id) do update set amount = excluded.amount;`, '');
  }

  out.push(`-- ${Y}: other income`);
  out.push(`delete from public.other_income where imported and received_on between ${from} and ${to};`);
  if (p.income.length) out.push(`insert into public.other_income (received_on, description, category, amount, imported) values\n${values(
    p.income.map((i) => [q(i.receivedOn), q(i.description), q(i.category), n(i.amount), 'true']))};`);
  out.push('');

  out.push(`-- ${Y}: expenses from the tracker (${p.expenses.length} rows; ${p.skipped.length} skipped)`);
  for (const s of p.skipped) out.push(`--   row ${s.row} skipped: ${s.reason.replace(/\n/g, ' ')}`);
  out.push(`delete from public.historical_expenses where year = ${Y};`);
  out.push(`insert into public.historical_expenses (year, payee, spent_on, amount, category, code, description, life_group_id,
  receipt_links, expense_links, check_received, request_id, source_row, issues) values\n${values(p.expenses.map((e) => [
    Y, q(e.payee), q(e.spentOn), n(e.amount), q(e.category), q(e.code), q(e.description), group(e.lifeGroup),
    arr(e.receiptLinks), arr(e.expenseLinks), e.checkReceived ? 'true' : 'false',
    e.requestId ? `(select id from public.requests where id = ${q(e.requestId)}::uuid)` : 'null',
    e.row, arr(e.issues),
  ]))};`, '');

  out.push(`-- ${Y}: offerings (${p.offerings.length} entries)`);
  for (const c of p.offeringCheck) out.push(`--   ${c.sunday}: sheet total ${c.sheet}, names add to ${c.counted}`);
  out.push(`insert into public.givers (name) values\n${values([...new Set(p.offerings.map((o) => o.giver))].map((g) => [q(g)]))}\non conflict (name) do nothing;`);
  out.push(`delete from public.offerings where imported and sunday between ${from} and ${to};`);
  out.push(`insert into public.offerings (giver_id, sunday, amount, imported) values\n${values(p.offerings.map((o) => [
    `(select id from public.givers where name = ${q(o.giver)})`, q(o.sunday), n(o.amount), 'true']))};`);
  if (p.priorYearWeeks.length) out.push(`insert into public.offering_week_totals (sunday, total) values\n${values(
    p.priorYearWeeks.map((w) => [q(w.sunday), n(w.total)]))}\non conflict (sunday) do update set total = excluded.total;`);
  out.push('');
  out.push(`do $$ begin raise notice 'CHECK ${Y} budget=% expenses=% (linked to app=%) income=% offerings=% prior-year=%',
  (select sum(total) from public.budget_items where year = ${Y}),
  (select sum(amount) from public.historical_expenses where year = ${Y}),
  (select count(request_id) from public.historical_expenses where year = ${Y}),
  (select sum(amount) from public.other_income where received_on between ${from} and ${to}),
  (select sum(amount) from public.offerings where sunday between ${from} and ${to}),
  (select sum(total) from public.offering_week_totals where extract(year from sunday) = ${Y - 1}); end $$;`, '');

  // A "<next year> Budget" sheet: next year's categories, codes, owners and amounts.
  const nb = parseNextYearBudget(book);
  if (nb) {
    const NY = nb.year;
    out.push(`-- ${NY}: budget from the "${NY} Budget" sheet`);
    out.push(`insert into public.categories (name, code) values\n${values(nb.categories.map((c) => [q(c.name), q(c.code)]))}\non conflict (name) do nothing;`);
    out.push(`insert into public.category_years (year, category, code, owners) values\n${values(
      nb.categories.map((c) => [NY, q(c.name), q(c.code), q(c.owners)]))}\non conflict (year, category) do update set code = excluded.code, owners = excluded.owners;`);
    out.push(`delete from public.budget_items where year = ${NY} and imported;`);
    out.push(`insert into public.budget_items (year, category, item, unit_cost, units, imported) values\n${values(
      nb.categories.filter((c) => c.budget).map((c) => [NY, q(c.name), q(`${NY} budget`), n(c.budget), 1, 'true']))};`);
    out.push(`do $$ begin raise notice 'CHECK ${NY} budget=% categories=%',
  (select sum(total) from public.budget_items where year = ${NY}), (select count(*) from public.category_years where year = ${NY}); end $$;`, '');
  }
}

if (args.detailed) {
  const p = parseDetailedBudget(await sheets(args.detailed), leaders.map(([g]) => g));
  const Y = p.year;
  if (!Y) throw new Error('Could not find the year in the Summary sheet.');
  out.push(`-- ${Y}: detailed budget (${p.items.length} items)`);
  for (const i of p.issues) out.push(`--   ${i.replace(/\n/g, ' ')}`);
  out.push(`insert into public.categories (name, code) values\n${values(p.categories.map((c) => [q(c.name), q(c.code)]))}\non conflict (name) do nothing;`);
  out.push(`insert into public.category_years (year, category, code, budget_line, owners) values\n${values(
    p.categories.map((c) => [Y, q(c.name), q(c.code), q(c.budgetLine), q(c.owners)]))}
on conflict (year, category) do update set code = excluded.code, budget_line = excluded.budget_line, owners = excluded.owners;`);
  out.push(`delete from public.budget_items where year = ${Y} and imported;`);
  out.push(`insert into public.budget_items (year, category, month, item, unit_cost, units, justification, life_group_id, imported) values\n${values(
    p.items.map((i) => [Y, q(i.category), n(i.month), q(i.item || null), n(i.unitCost), n(i.units), q(i.justification), group(i.lifeGroup), 'true']))};`);
  out.push(`do $$ begin raise notice 'CHECK ${Y} budget=% items=% life-group items=%',
  (select sum(total) from public.budget_items where year = ${Y}), (select count(*) from public.budget_items where year = ${Y}),
  (select count(life_group_id) from public.budget_items where year = ${Y}); end $$;`, '');
}

out.push(`insert into public.audit_log (actor, action, payload) values ('workbook-sql', 'import.workbooks', ${q(JSON.stringify({
  year: args.year ? 'year workbook' : null, detailed: args.detailed ? 'detailed budget' : null }))}::jsonb);`);
process.stdout.write(out.join('\n') + '\n');
