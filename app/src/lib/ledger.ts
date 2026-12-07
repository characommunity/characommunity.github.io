import { supabase } from './supabase';

/**
 * Every expense in a year, from both places money is recorded: receipts filed
 * in the app (not rejected) and rows imported from the old tracker sheets
 * (minus those that were really filed in the app, which count via the app).
 * The Budget page, the Ledger and the year comparison all total this, so they
 * can never disagree.
 */
export type LedgerRow = {
  key: string;
  date: string | null;
  payee: string;
  category: string | null;
  code: string | null;
  description: string | null;
  lifeGroupId: string | null;
  lifeGroup: string | null;
  amount: number;
  source: 'app' | 'sheet';
  requestId: string | null;
  status: string | null;
  sheetRow: number | null;
  links: string[];
  issues: string[];
};

type AppLine = {
  id: string; item_category: string | null; code: string | null; description: string; vendor: string | null;
  amount: number; spend_date: string; life_group_id: string | null; life_groups: { name: string } | null;
  requests: { id: string; payee_name: string; status: string };
};
type SheetLine = {
  id: string; payee: string; spent_on: string | null; amount: number; category: string | null; code: string | null;
  description: string | null; life_group_id: string | null; life_groups: { name: string } | null;
  source_row: number | null; receipt_links: string[]; issues: string[];
};

export async function loadLedger(year: number): Promise<LedgerRow[]> {
  const [app, sheet] = await Promise.all([
    supabase.from('line_items')
      .select('id, item_category, code, description, vendor, amount, spend_date, life_group_id, life_groups(name), requests!inner(id, payee_name, status)')
      .gte('spend_date', `${year}-01-01`).lte('spend_date', `${year}-12-31`)
      .neq('requests.status', 'rejected'),
    supabase.from('historical_expenses')
      .select('id, payee, spent_on, amount, category, code, description, life_group_id, life_groups(name), source_row, receipt_links, issues')
      .eq('year', year).is('request_id', null),
  ]);
  if (app.error) throw app.error;
  if (sheet.error) throw sheet.error;

  const rows: LedgerRow[] = [
    ...(app.data as unknown as AppLine[]).map((l) => ({
      key: `a:${l.id}`, date: l.spend_date, payee: l.requests.payee_name, category: l.item_category, code: l.code,
      description: [l.description, l.vendor].filter(Boolean).join(' - '),
      lifeGroupId: l.life_group_id, lifeGroup: l.life_groups?.name ?? null,
      amount: Number(l.amount), source: 'app' as const, requestId: l.requests.id, status: l.requests.status,
      sheetRow: null, links: [], issues: [],
    })),
    ...(sheet.data as unknown as SheetLine[]).map((h) => ({
      key: `s:${h.id}`, date: h.spent_on, payee: h.payee, category: h.category, code: h.code,
      description: h.description, lifeGroupId: h.life_group_id, lifeGroup: h.life_groups?.name ?? null,
      amount: Number(h.amount), source: 'sheet' as const, requestId: null, status: null,
      sheetRow: h.source_row, links: h.receipt_links ?? [], issues: h.issues ?? [],
    })),
  ];
  return rows.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
}

/** Sum of `amount` per key. */
export function totalBy<K>(rows: LedgerRow[], key: (r: LedgerRow) => K): Map<K, number> {
  const m = new Map<K, number>();
  for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + r.amount);
  return m;
}

/** Twelve monthly totals; undated rows are left out. */
export function byMonth(rows: LedgerRow[]): number[] {
  const out = Array<number>(12).fill(0);
  for (const r of rows) if (r.date) out[Number(r.date.slice(5, 7)) - 1] += r.amount;
  return out;
}
