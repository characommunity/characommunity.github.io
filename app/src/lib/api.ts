import { supabase } from './supabase';
import { ALLOWED_TYPES, LIFE_GROUPS, MAX_FILE_BYTES, type Category, type DraftItem } from './types';

/**
 * Pull a human-readable message off whatever supabase-js threw. Postgrest and
 * Storage errors are plain objects, so `instanceof Error` misses them and the
 * caller would show a generic failure instead of the real reason — including
 * our own rate-limit messages, which are written for the submitter to read.
 */
export function errMessage(e: unknown, fallback = 'Something went wrong.'): string {
  if (typeof e === 'object' && e !== null) {
    const o = e as { message?: unknown; error_description?: unknown };
    if (typeof o.message === 'string' && o.message) return o.message;
    if (typeof o.error_description === 'string' && o.error_description) return o.error_description;
  }
  return fallback;
}

/**
 * The categories in use for a year, with that year's codes (they were
 * renumbered for 2027). A year nobody has set up falls back to every category.
 */
export async function listCategories(year = new Date().getFullYear()): Promise<Category[]> {
  const { data, error } = await supabase.from('category_years').select('category, code').eq('year', year).order('category');
  if (error) throw error;
  if (data?.length) return data.map((r) => ({ name: r.category, code: r.code }));
  const all = await supabase.from('categories').select('name, code').order('name');
  if (all.error) throw all.error;
  return all.data ?? [];
}

/** category -> code for each year the items were spent in, e.g. "2026|Missions" -> "111". */
async function codesFor(years: number[]): Promise<(year: number, category: string) => string | null> {
  const { data, error } = await supabase.from('category_years').select('year, category, code').in('year', years);
  if (error) throw error;
  const byYear = new Map((data ?? []).map((r) => [`${r.year}|${r.category}`, r.code as string]));
  const fallback = new Map((await listCategories()).map((c) => [c.name, c.code]));
  return (year, category) => byYear.get(`${year}|${category}`) ?? fallback.get(category) ?? null;
}

/** Payee details remembered from this submitter's previous request, if any. */
export async function getSubmitter(email: string) {
  const { data, error } = await supabase
    .from('submitters')
    .select('full_name')
    .eq('email', email.trim().toLowerCase())
    .maybeSingle();
  if (error) throw error;
  return data;
}

export function validateFile(f: File): string | null {
  if (!ALLOWED_TYPES.includes(f.type)) return `${f.name}: only PDF, JPG, PNG or HEIC files are allowed.`;
  if (f.size > MAX_FILE_BYTES) return `${f.name}: larger than 10 MB.`;
  return null;
}

/** What to store for a receipt's life group: only Life Groups receipts have one. */
export function lifeGroupId(category: string | null, pick: string | null): string | null {
  return category === LIFE_GROUPS && pick && pick !== 'other' ? pick : null;
}

const slug = (s: string) => s.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(-60);

export type SubmitInput = {
  submitter_email: string;
  payee_name: string;
  payee_address: string;
  items: DraftItem[];
};

export async function submitRequest(input: SubmitInput): Promise<string> {
  const email = input.submitter_email.trim().toLowerCase();
  const address = input.payee_address.trim();
  // Codes follow the year the money was spent. The database then sets each
  // receipt's budget year (a new year's budget once finance closes the old
  // one) and switches the code to that year's numbering if it differs.
  const yearOf = (it: DraftItem) => Number(it.spend_date.slice(0, 4));
  const codeOf = await codesFor([...new Set(input.items.map(yearOf))]);

  // Remember the payee details so the next request can prefill them.
  await supabase.from('submitters').upsert({
    email,
    full_name: input.payee_name.trim(),
    updated_at: new Date().toISOString(),
  });

  const { data: req, error: reqErr } = await supabase
    .from('requests')
    .insert({
      submitter_email: email,
      payee_name: input.payee_name.trim(),
    })
    .select('id')
    .single();
  if (reqErr) throw reqErr;
  const addressError = address ? await saveAddress(req.id, address).then(() => false, () => true) : false;

  const { data: rows, error: itemErr } = await supabase
    .from('line_items')
    .insert(input.items.map((it, i) => ({
      request_id: req.id,
      position: i,
      item_category: it.item_category,
      // 6070 is for the EM Retreat only; finance switches it during review.
      code: it.item_category ? codeOf(yearOf(it), it.item_category) : null,
      account_number: '6060',
      description: it.description.trim(),
      vendor: it.vendor.trim(),
      amount: Number(it.amount),
      spend_date: it.spend_date,
      receipt_mode: it.receipt_mode,
      life_group_id: lifeGroupId(it.item_category, it.life_group),
    })))
    .select('id, position');
  if (itemErr) throw itemErr;

  const idByPosition = new Map(rows.map((r) => [r.position as number, r.id as string]));
  const failed: string[] = [];

  for (const [i, it] of input.items.entries()) {
    const lineItemId = idByPosition.get(i)!;
    for (const [n, file] of it.files.entries()) {
      const path = `${req.id}/${lineItemId}/${n}-${slug(file.name)}`;
      const { error: upErr } = await supabase.storage
        .from('receipts')
        .upload(path, file, { contentType: file.type, upsert: false });
      if (upErr) { failed.push(file.name); continue; }
      const { error: recErr } = await supabase.from('receipts').insert({
        line_item_id: lineItemId,
        storage_path: path,
        mime: file.type,
        size_bytes: file.size,
      });
      if (recErr) failed.push(file.name);
    }
  }

  await supabase.from('audit_log').insert({
    actor: email, action: 'request.submitted', request_id: req.id,
    payload: { items: input.items.length, upload_failures: failed.length },
  });

  if (failed.length) {
    throw new Error(
      `The request was saved, but these files did not upload: ${failed.join(', ')}. ` +
      `Open it from "View existing" and attach them again.`,
    );
  }
  if (addressError) {
    throw new Error('The request was saved, but the address was not. Open it from "View existing" and add it again.');
  }
  return req.id;
}

/* ------------------------------------------------------------------ lookup */

export type Status = 'requested' | 'reviewed' | 'paid' | 'rejected';

export type SavedItem = {
  id: string;
  position: number;
  item_category: string | null;
  code: string | null;
  account_number: string | null;
  description: string;
  vendor: string | null;
  amount: number;
  spend_date: string;
  receipt_mode: 'in_person' | 'needs_printing';
  /** Life Groups receipts: which group. Null there means group-wide. */
  life_group_id: string | null;
  life_groups?: { name: string } | null;
  receipts: { id: string; storage_path: string; mime: string | null }[];
};

export type SavedRequest = {
  id: string;
  submitter_email: string;
  status: Status;
  payee_name: string;
  /** Kept apart from the request and only until it is paid; null if this account may not see it. */
  payee_address: string | null;
  requester_name: string | null;
  requested_date: string | null;
  form_pdf_paths: string[];
  reviewed_at: string | null;
  paid_at: string | null;
  note_to_submitter: string | null;
  pastor_name: string | null;
  pastor_signature: string | null;
  pastor_signed_at: string | null;
  rejected_reason: string | null;
  created_at: string;
  line_items: SavedItem[];
};

/** Flatten the separately stored address (finance and the filer only) onto the request. */
export function withAddress(row: unknown): SavedRequest {
  const { request_addresses: a, ...req } = row as Record<string, unknown> & { request_addresses?: { address: string } | null };
  return { ...req, payee_address: a?.address ?? null } as unknown as SavedRequest;
}

export async function saveAddress(requestId: string, address: string | null) {
  const value = address?.trim();
  const { error } = value
    ? await supabase.from('request_addresses').upsert({ request_id: requestId, address: value })
    : await supabase.from('request_addresses').delete().eq('request_id', requestId);
  if (error) throw error;
}

const REQUEST_SELECT =
  'id, submitter_email, status, payee_name, requester_name, requested_date, form_pdf_paths, request_addresses(address), ' +
  'pastor_name, pastor_signature, pastor_signed_at, rejected_reason, ' +
  'reviewed_at, paid_at, note_to_submitter, created_at, ' +
  'line_items(id, position, item_category, code, account_number, description, vendor, amount, spend_date, receipt_mode, life_group_id, life_groups(name), ' +
  'receipts(id, storage_path, mime))';

export const PAGE_SIZE = 25;


export type Page<T> = { rows: T[]; total: number; page: number; pageSize: number };

export async function listRequestsByEmail(
  email: string, page = 0, pageSize = PAGE_SIZE,
): Promise<Page<SavedRequest>> {
  const from = page * pageSize;
  const { data, error, count } = await supabase
    .from('requests')
    .select(REQUEST_SELECT, { count: 'exact' })
    .eq('submitter_email', email.trim().toLowerCase())
    .order('created_at', { ascending: false })
    .range(from, from + pageSize - 1);
  if (error) throw error;
  return { rows: (data ?? []).map(withAddress), total: count ?? 0, page, pageSize };
}

/** Everything this account filed, plus what finance attached to it from the shared login. */
export async function listMyRequests(
  userId: string, page = 0, pageSize = PAGE_SIZE,
): Promise<Page<SavedRequest>> {
  const from = page * pageSize;
  const { data, error, count } = await supabase
    .from('requests')
    .select(REQUEST_SELECT, { count: 'exact' })
    .eq('created_by', userId)
    .order('created_at', { ascending: false })
    .range(from, from + pageSize - 1);
  if (error) throw error;
  return { rows: (data ?? []).map(withAddress), total: count ?? 0, page, pageSize };
}

export async function getRequest(id: string): Promise<SavedRequest> {
  const { data, error } = await supabase.from('requests').select(REQUEST_SELECT).eq('id', id).single();
  if (error) throw error;
  return withAddress(data);
}

/** Seconds. Used for links pasted into the tracker, which must outlive the session. */
export const SHEET_LINK_TTL = 10 * 365 * 24 * 60 * 60;

/**
 * URL for a private receipt; the bucket itself is never public. Default is
 * short-lived for on-screen viewing — pass SHEET_LINK_TTL for spreadsheet links.
 */
export async function signedReceiptUrl(path: string, expiresIn = 300): Promise<string | null> {
  const { data } = await supabase.storage.from('receipts').createSignedUrl(path, expiresIn);
  return data?.signedUrl ?? null;
}

export async function uploadReceipts(requestId: string, lineItemId: string, files: File[]) {
  const failed: string[] = [];
  for (const [n, file] of files.entries()) {
    const path = `${requestId}/${lineItemId}/${Date.now()}-${n}-${slug(file.name)}`;
    const { error } = await supabase.storage
      .from('receipts').upload(path, file, { contentType: file.type, upsert: false });
    if (error) { failed.push(file.name); continue; }
    const { error: recErr } = await supabase.from('receipts')
      .insert({ line_item_id: lineItemId, storage_path: path, mime: file.type, size_bytes: file.size });
    if (recErr) failed.push(file.name);
  }
  if (failed.length) throw new Error(`These files did not upload: ${failed.join(', ')}`);
}

export async function saveRequest(req: SavedRequest, removedItemIds: string[]) {
  const { error: rErr } = await supabase.from('requests')
    .update({
      payee_name: req.payee_name.trim(),
    })
    .eq('id', req.id);
  if (rErr) throw rErr;
  await saveAddress(req.id, req.payee_address);

  if (removedItemIds.length) {
    const { error } = await supabase.from('line_items').delete().in('id', removedItemIds);
    if (error) throw error;
  }

  for (const [i, it] of req.line_items.entries()) {
    const { error } = await supabase.from('line_items')
      .update({
        position: i,
        item_category: it.item_category,
        description: it.description.trim(),
        vendor: it.vendor?.trim() ?? null,
        amount: it.amount,
        spend_date: it.spend_date,
        receipt_mode: it.receipt_mode,
        life_group_id: lifeGroupId(it.item_category, it.life_group_id),
      })
      .eq('id', it.id);
    if (error) throw error;
  }

  await supabase.from('audit_log').insert({
    actor: req.submitter_email, action: 'request.edited', request_id: req.id,
    payload: { items: req.line_items.length, removed: removedItemIds.length },
  });
}
