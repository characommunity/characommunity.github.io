import { supabase } from './supabase';
import { makeZip, zipSafe, type ZipEntry } from './zip';
import { auditActor } from './operator';

/**
 * Everything, as one ZIP: each table as CSV (for spreadsheets) and JSON (exact),
 * plus every receipt and generated form file. A record that does not depend on
 * Supabase staying up. Finance only — the database decides what is readable.
 */
export const BACKUP_TABLES = [
  'requests', 'line_items', 'receipts', 'submitters', 'profiles', 'user_roles',
  'life_groups', 'life_group_leaders', 'categories', 'category_years', 'budget_items',
  'life_group_budgets', 'other_income', 'historical_expenses', 'givers', 'offerings',
  'offering_week_totals', 'audit_log', 'change_log', 'sign_ins',
] as const;

const PAGE = 1000;   // Supabase returns at most this many rows per request
const enc = new TextEncoder();

async function allRows(table: string): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from(table).select('*').range(from, from + PAGE - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}

export function toCsv(rows: Record<string, unknown>[]): string {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v: unknown) => {
    const t = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
}

export type Progress = (message: string) => void;

export async function buildBackup(progress: Progress): Promise<{ zip: Blob; tables: number; rows: number; files: number; missing: string[] }> {
  const entries: ZipEntry[] = [];
  const stamp = new Date().toISOString().slice(0, 10);
  let rowCount = 0;
  const tables: Record<string, Record<string, unknown>[]> = {};

  for (const t of BACKUP_TABLES) {
    progress(`Reading ${t.replace(/_/g, ' ')}…`);
    const rows = await allRows(t);
    tables[t] = rows;
    rowCount += rows.length;
    entries.push({ name: `data/${t}.csv`, data: enc.encode(toCsv(rows)) });
    entries.push({ name: `data/${t}.json`, data: enc.encode(JSON.stringify(rows, null, 1)) });
  }

  // Receipt files and generated forms, by their storage path.
  const paths = [
    ...tables.receipts.map((r) => String(r.storage_path)),
    ...tables.requests.flatMap((r) => (r.form_pdf_paths as string[] | null) ?? []),
  ].filter(Boolean);
  const missing: string[] = [];
  let n = 0;
  for (const path of [...new Set(paths)]) {
    n++;
    if (n % 10 === 1) progress(`Downloading files… ${n} of ${paths.length}`);
    const { data } = await supabase.storage.from('receipts').download(path);
    if (!data) { missing.push(path); continue; }
    entries.push({ name: `files/${path.split('/').map(zipSafe).join('/')}`, data: new Uint8Array(await data.arrayBuffer()) });
  }

  entries.unshift({ name: 'README.txt', data: enc.encode([
    `Chara Community finance backup, ${stamp}.`,
    '',
    'data/   every table, as CSV (opens in Excel or Google Sheets) and JSON (exact).',
    '        requests + line_items + receipts are reimbursement requests, their receipts and files;',
    '        offerings + givers are Sunday offerings; budget_items, category_years and life_group_budgets',
    '        are budgets; historical_expenses are rows loaded from the old tracker sheets (their',
    '        receipt_links include the original Google Drive links); change_log is the audit trail.',
    'files/  every receipt and generated payment form, at the same path as receipts.storage_path',
    '        and requests.form_pdf_paths. Payee addresses are only on these forms, not in data/.',
    '',
    `${rowCount} rows in ${BACKUP_TABLES.length} tables; ${paths.length - missing.length} files.`,
    ...(missing.length ? ['', 'Files that could not be downloaded:', ...missing] : []),
  ].join('\n')) });

  progress('Packing the ZIP…');
  const zip = new Blob([makeZip(entries) as unknown as BlobPart], { type: 'application/zip' });
  await supabase.from('audit_log').insert({ action: 'backup.downloaded', actor: auditActor(), payload: { rows: rowCount, files: paths.length - missing.length } });
  return { zip, tables: BACKUP_TABLES.length, rows: rowCount, files: paths.length - missing.length, missing };
}
