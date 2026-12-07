/**
 * Reads the finance team's spreadsheets into plain records. Pure: no Supabase,
 * so it is unit-tested on made-up rows (scripts/test-importers.mjs) and the real
 * workbooks only ever pass through the browser of whoever imports them.
 *
 * Two shapes are understood:
 *  - a year workbook ("2026 Ministry Expenses"): Expenses, Income, Offering,
 *    Offering Log sheets, with the budget table to the right of the expenses;
 *  - a detailed budget ("2027 Chara Detailed Budget"): a Summary sheet and one
 *    sheet per code listing month-by-month items.
 *
 * Nothing is guessed silently: anything odd becomes an `issues` entry for the
 * person importing to read before they confirm.
 */
export type Cell = string | number | boolean | Date | null | undefined;
export type Sheets = Record<string, Cell[][]>;

export type ExpenseRow = {
  row: number;
  payee: string;
  spentOn: string | null;
  amount: number;
  category: string | null;
  code: string | null;
  description: string | null;
  lifeGroup: string | null;
  receiptLinks: string[];
  expenseLinks: string[];
  checkReceived: boolean;
  requestId: string | null;   // filed through the app; totals skip it
  issues: string[];
};

export type YearWorkbook = {
  kind: 'year';
  year: number;
  categories: { name: string; code: string; budget: number }[];
  lifeGroupBudgets: { group: string; half: 1 | 2; amount: number }[];
  expenses: ExpenseRow[];
  skipped: { row: number; reason: string }[];
  income: { receivedOn: string; description: string; category: string | null; amount: number }[];
  offerings: { giver: string; sunday: string; amount: number }[];
  offeringCheck: { sunday: string; sheet: number; counted: number }[];   // only mismatches
  priorYearWeeks: { sunday: string; total: number }[];
};

export type DetailedBudget = {
  kind: 'detailed';
  year: number | null;
  categories: { name: string; code: string; owners: string | null; budgetLine: string | null }[];
  items: { category: string; month: number | null; item: string; unitCost: number; units: number;
           justification: string | null; lifeGroup: string | null }[];
  issues: string[];
};

/* ------------------------------------------------------------------ cells */

const text = (v: Cell): string => (v === null || v === undefined ? '' : v instanceof Date ? '' : String(v).trim());

/** "$1,234.50", "37.84", 37.84 → 37.84; anything else → null. */
export function money(v: Cell): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = text(v).replace(/[$,\s]/g, '');
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Spreadsheet dates arrive as UTC-midnight Dates, or as "4/12/2026" text. */
export function isoDate(v: Cell): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
  }
  const m = text(v).match(/^(\d{1,2})\/(\d{1,2})\/(\d{1,4})$/);
  return m ? `${m[3].padStart(4, '0')}-${pad(Number(m[1]))}-${pad(Number(m[2]))}` : null;
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * Split a links cell. A signed link to our own storage is reduced to
 * `storage:<path>` — the token in it is a 10-year bearer credential and is not
 * kept — and tells us which app request the row came from.
 */
export function splitLinks(v: Cell): { links: string[]; notLinks: string[]; requestId: string | null } {
  const links: string[] = [], notLinks: string[] = [];
  let requestId: string | null = null;
  for (const token of text(v).split(/\s+/).filter(Boolean)) {
    const stored = token.match(/\/storage\/v1\/object\/sign\/receipts\/([^?]+)/);
    if (stored) {
      const path = decodeURIComponent(stored[1]);
      links.push(`storage:${path}`);
      const parts = path.split('/');
      requestId ??= (parts[0] === 'forms' ? parts[1] : parts[0]).match(UUID)?.[0] ?? null;
    } else if (/^https?:\/\//i.test(token)) {
      links.push(token);
    } else {
      notLinks.push(token);
    }
  }
  return { links, notLinks, requestId };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const monthOf = (v: Cell): number | null => {
  const i = MONTHS.indexOf(text(v).slice(0, 3).toLowerCase());
  return i >= 0 ? i + 1 : null;
};

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/* ------------------------------------------------------------------ which kind */

export function detect(sheets: Sheets): 'year' | 'detailed' | null {
  if (sheets.Expenses && sheets['Offering Log']) return 'year';
  if (sheets.Summary && Object.keys(sheets).some((n) => /^\d{3}$/.test(n))) return 'detailed';
  return null;
}

/* ------------------------------------------------------------------ year workbook */

export function parseYearWorkbook(sheets: Sheets, lifeGroupNames: string[] = []): YearWorkbook {
  const exp = sheets.Expenses ?? [];

  // The budget table sits in columns M–T beside the expenses: No. / Item / Codes / <year> / …
  const categories: YearWorkbook['categories'] = [];
  for (const row of exp.slice(1)) {
    if (typeof row[12] !== 'number' || !text(row[13])) continue;
    categories.push({ name: text(row[13]), code: text(row[14]), budget: money(row[15]) ?? 0 });
  }
  const codeOf = new Map(categories.map((c) => [c.name, c.code]));

  // "Life Group | 2026 H1 Budget | Spent | Left", then one row per group.
  const lifeGroupBudgets: YearWorkbook['lifeGroupBudgets'] = [];
  let half: 1 | 2 | null = null;
  for (const row of exp) {
    const label = text(row[12]), head = text(row[13]);
    if (label === 'Life Group') { half = /H2/i.test(head) ? 2 : /H1/i.test(head) ? 1 : null; continue; }
    if (half && label && money(row[13]) !== null) lifeGroupBudgets.push({ group: label, half, amount: money(row[13])! });
    else if (!label) half = null;
  }

  // Groups the app knows, plus the ones this sheet budgets for (a first import creates them).
  const groups = new Set([...lifeGroupNames, ...lifeGroupBudgets.map((b) => b.group)]);
  const expenses: ExpenseRow[] = [];
  const skipped: YearWorkbook['skipped'] = [];
  const dates: string[] = [];
  exp.slice(1).forEach((row, i) => {
    const n = i + 2;
    const payee = text(row[0]).replace(/\s+/g, ' ');
    if (!payee) return;
    const amount = money(row[2]);
    if (amount === null) { skipped.push({ row: n, reason: `amount "${text(row[2])}" is not a number` }); return; }
    const issues: string[] = [];
    const spentOn = isoDate(row[1]);
    if (!spentOn) issues.push('no date');
    else dates.push(spentOn);
    if (typeof row[2] !== 'number') issues.push(`amount was text ("${text(row[2])}")`);
    const category = text(row[3]) || null;
    const code = text(row[4]) || null;
    if (category && codeOf.has(category) && code && codeOf.get(category) !== code) {
      issues.push(`code ${code}, but ${category} is ${codeOf.get(category)}`);
    }
    if (category && !codeOf.has(category)) issues.push(`category "${category}" is not in the budget table`);
    const description = text(row[5]) || null;
    const receipts = splitLinks(row[6]), forms = splitLinks(row[7]);
    for (const t of [...receipts.notLinks, ...forms.notLinks]) issues.push(`"${t}" is a file name, not a link`);
    const lifeGroup = category === 'Life Groups' && description && groups.has(description) ? description : null;
    expenses.push({
      row: n, payee, spentOn, amount, category, code, description, lifeGroup,
      receiptLinks: receipts.links, expenseLinks: forms.links,
      checkReceived: /^y(es)?$/i.test(text(row[8])),
      requestId: receipts.requestId ?? forms.requestId,
      issues,
    });
  });

  // The year is whatever most rows say; rows far outside it are flagged.
  const counts = new Map<number, number>();
  for (const d of dates) counts.set(Number(d.slice(0, 4)), (counts.get(Number(d.slice(0, 4))) ?? 0) + 1);
  const year = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? new Date().getFullYear();
  for (const e of expenses) {
    const y = e.spentOn ? Number(e.spentOn.slice(0, 4)) : year;
    if (y < year - 1 || y > year + 1) { e.issues.push(`date ${e.spentOn} looks mistyped`); e.spentOn = null; }
  }

  const income: YearWorkbook['income'] = [];
  for (const row of (sheets.Income ?? []).slice(1)) {
    const amount = money(row[2]), receivedOn = isoDate(row[1]);
    if (!text(row[0]) || amount === null || !receivedOn) continue;
    income.push({ receivedOn, description: text(row[0]), category: text(row[3]) || null, amount });
  }

  // Offering Log: a giver per row, a Sunday per column, a Total row at the bottom.
  const log = sheets['Offering Log'] ?? [];
  const sundays = (log[0] ?? []).map(isoDate);
  const offerings: YearWorkbook['offerings'] = [];
  const counted = new Map<string, number>();
  let totalRow: Cell[] | null = null;
  for (const row of log.slice(1)) {
    const name = text(row[0]);
    if (!name) continue;
    if (name === 'Total') { totalRow = row; break; }
    sundays.forEach((sunday, c) => {
      const amount = money(row[c]);
      if (!sunday || !amount) return;
      offerings.push({ giver: name === '_Unmarked' ? 'Unmarked' : name, sunday, amount });
      counted.set(sunday, (counted.get(sunday) ?? 0) + amount);
    });
  }
  const offeringCheck: YearWorkbook['offeringCheck'] = [];
  if (totalRow) sundays.forEach((sunday, c) => {
    const sheet = money(totalRow![c]) ?? 0;
    const got = Math.round((counted.get(sunday!) ?? 0) * 100) / 100;
    if (sunday && Math.abs(sheet - got) > 0.005) offeringCheck.push({ sunday, sheet, counted: got });
  });

  // The Offering sheet keeps last year's Sunday totals in column C, one row per week.
  const priorYearWeeks: YearWorkbook['priorYearWeeks'] = [];
  for (const row of (sheets.Offering ?? []).slice(1)) {
    const sunday = isoDate(row[0]), total = money(row[2]);
    if (sunday && total !== null) priorYearWeeks.push({ sunday: addDays(sunday, -364), total });
  }

  return { kind: 'year', year, categories, lifeGroupBudgets, expenses, skipped, income, offerings, offeringCheck, priorYearWeeks };
}

/* ------------------------------------------------------------------ detailed budget */

export function parseDetailedBudget(sheets: Sheets, lifeGroupNames: string[] = []): DetailedBudget {
  const groups = new Set(lifeGroupNames);
  const shared = new Set<string>();
  const summary = sheets.Summary ?? [];
  const issues: string[] = [];
  const header = summary.flat().map(text).find((t) => /20\d\d\s+Estimated/i.test(t));
  const year = header ? Number(header.match(/20\d\d/)![0]) : null;

  const categories: DetailedBudget['categories'] = [];
  const lines = new Map<string, string>();      // category (lowercase) -> budget line
  let inLines = false;
  for (const row of summary) {
    if (/New Category Code/i.test(text(row[1]))) { inLines = true; continue; }
    if (inLines) {
      const line = text(row[1]);
      if (!line) continue;
      for (const c of text(row[3]).split(',')) lines.set(c.trim().toLowerCase(), line);
      continue;
    }
    if (typeof row[0] === 'number' && text(row[1]) && text(row[2])) {
      categories.push({ name: text(row[1]), code: text(row[2]).replace(/\.0+$/, ''), owners: text(row[5]) || null, budgetLine: null });
    }
  }
  // The allocations table sometimes names a group ("Men's & Women's"); match on the line's code instead.
  const lineByCode = new Map<string, string>();
  for (const row of summary) {
    const code = text(row[2]).replace(/\.0+$/, '');
    if (/^EM /.test(text(row[1])) && code) lineByCode.set(code, text(row[1]));
  }
  for (const c of categories) c.budgetLine = lines.get(c.name.toLowerCase()) ?? lineByCode.get(c.code) ?? null;

  const known = new Set(categories.map((c) => c.name));
  const items: DetailedBudget['items'] = [];
  for (const [name, rows] of Object.entries(sheets)) {
    if (!/^\d{3}$/.test(name)) continue;
    for (const row of rows) {
      const category = text(row[0]), month = monthOf(row[1]), cost = money(row[3]), units = money(row[4]);
      if (!category || month === null || cost === null) continue;
      const total = cost * (units ?? 1);
      if (!known.has(category)) {
        if (total) issues.push(`Sheet ${name}: "${category}" is not a category in the Summary (${total})`);
        continue;
      }
      items.push({
        category, month, item: text(row[2]), unitCost: cost, units: units ?? 1,
        justification: text(row[6]) || null,
        lifeGroup: category === 'Life Groups' && groups.has(text(row[2])) ? text(row[2]) : null,
      });
      if (category === 'Life Groups' && !groups.has(text(row[2]))) shared.add(text(row[2]));
    }
  }
  for (const name of shared) issues.push(`Life Groups item "${name}" is not a life group; it counts as shared by all groups`);
  return { kind: 'detailed', year, categories, items, issues };
}
