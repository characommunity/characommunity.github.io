import templateUrl from '../assets/template-p1.pdf?url';
import { fillForm, type FormRequest } from '../form/fill.ts';
import { supabase } from './supabase.ts';
import { auditActor } from './operator.ts';
import {
  PAGE_SIZE, SHEET_LINK_TTL, getRequest, lifeGroupId, saveAddress, signedReceiptUrl, withAddress,
  type Page, type SavedItem, type SavedRequest, type Status,
} from './api.ts';
import { sanitizeSearch } from './search.ts';
import { makeZip, zipSafe, type ZipEntry } from './zip.ts';
import { buildPrintPack, type PrintPack } from './printpack.ts';

const ADMIN_SELECT =
  'id, submitter_email, status, payee_name, requester_name, requested_date, form_pdf_paths, request_addresses(address), ' +
  'pastor_name, pastor_signature, pastor_signed_at, rejected_reason, ' +
  'reviewed_at, paid_at, note_to_submitter, created_at, ' +
  'line_items(id, position, item_category, code, account_number, description, vendor, amount, spend_date, ' +
  'receipt_mode, life_group_id, life_groups(name), receipts(id, storage_path, mime))';

export async function listAllRequests(
  status?: Status | 'all', page = 0, search = '', pageSize = PAGE_SIZE,
): Promise<Page<SavedRequest>> {
  const from = page * pageSize;
  let q = supabase
    .from('requests')
    .select(ADMIN_SELECT, { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(from, from + pageSize - 1);
  if (status && status !== 'all') q = q.eq('status', status);

  const term = sanitizeSearch(search);
  if (term) q = q.or(`payee_name.ilike.*${term}*,submitter_email.ilike.*${term}*`);

  const { data, error, count } = await q;
  if (error) throw error;
  return { rows: (data ?? []).map(withAddress), total: count ?? 0, page, pageSize };
}

export type QueueSummary = { status: Status; requests: number; total: number };

/** Per-status counts and money, for the queue header. */
export async function queueSummary(): Promise<QueueSummary[]> {
  const { data, error } = await supabase.rpc('queue_summary');
  if (error) throw error;
  return (data ?? []).map((r: { status: string; requests: number; total: string | number }) => ({
    status: r.status as Status,
    requests: Number(r.requests),
    total: Number(r.total),
  }));
}

/** Hand a request back to the submitter with a note, reopening it for edits. */
export async function sendBack(id: string, note: string) {
  const { error } = await supabase.from('requests')
    .update({ status: 'requested', note_to_submitter: note.trim() || null })
    .eq('id', id);
  if (error) throw error;
  await supabase.from('audit_log').insert({
    actor: auditActor(), action: 'request.sent_back', request_id: id, payload: { note },
  });
}

/** Apply a status to many requests at once. Returns how many actually changed. */
export async function bulkSetStatus(ids: string[], status: Status, reason?: string) {
  if (!ids.length) return 0;
  const patch: Record<string, unknown> = { status };
  if (status === 'rejected') patch.rejected_reason = reason?.trim() || null;
  const { data, error } = await supabase
    .from('requests').update(patch).in('id', ids).select('id');
  if (error) throw error;

  await supabase.from('audit_log').insert(
    (data ?? []).map((r) => ({
      actor: auditActor(),
      action: `request.${status}`,
      request_id: r.id,
      payload: { bulk: ids.length, ...(reason ? { reason } : {}) },
    })),
  );
  return data?.length ?? 0;
}

/** Finance may override anything, including fields the submitter could not set. */
export async function adminSaveRequest(req: SavedRequest) {
  const { error } = await supabase.from('requests').update({
    payee_name: req.payee_name.trim(),
    requester_name: req.requester_name?.trim() || null,
    requested_date: req.requested_date || null,
  }).eq('id', req.id);
  if (error) throw error;
  await saveAddress(req.id, req.payee_address);

  for (const [i, it] of req.line_items.entries()) {
    const { error: e } = await supabase.from('line_items').update({
      position: i,
      item_category: it.item_category,
      code: it.code,
      account_number: it.account_number,
      description: it.description.trim(),
      vendor: it.vendor?.trim() ?? null,
      amount: it.amount,
      spend_date: it.spend_date,
      receipt_mode: it.receipt_mode,
      life_group_id: lifeGroupId(it.item_category, it.life_group_id),
    }).eq('id', it.id);
    if (e) throw e;
  }
  await supabase.from('audit_log').insert({
    actor: auditActor(),
    action: 'request.admin_edited', request_id: req.id, payload: { items: req.line_items.length },
  });
}

/** Everything the PDF needs that the submitter is not required to provide. */
export function missingForPdf(req: SavedRequest): string[] {
  const gaps: string[] = [];
  if (!req.payee_name?.trim()) gaps.push('Payee name');
  if (!req.requester_name?.trim()) gaps.push('Name of requester');
  if (!req.requested_date) gaps.push('Requested date');
  req.line_items.forEach((it, n) => {
    if (!it.code) gaps.push(`Receipt ${n + 1}: account code (the "Name of Account" box)`);
    if (!it.account_number) gaps.push(`Receipt ${n + 1}: account number`);
    if (!it.description?.trim()) gaps.push(`Receipt ${n + 1}: description`);
    // The form's Receipt box is always ticked "Attached", so it had better be.
    if (it.receipts.length === 0) gaps.push(`Receipt ${n + 1}: no receipt file attached`);
  });
  return gaps;
}

const toFormRequest = (req: SavedRequest): FormRequest => ({
  educationDept: 'CHARA EM',
  ministerSignature: req.pastor_signature,
  payee: req.payee_name,
  address: req.payee_address ?? '',
  requester: req.requester_name ?? '',
  requestedDate: req.requested_date ? new Date(`${req.requested_date}T00:00:00`) : null,
  lineItems: req.line_items.map((it: SavedItem) => ({
    category: it.description,
    vendor: it.vendor ?? '',
    accountNumber: it.account_number ?? '6060',
    code: it.code ?? '',
    amount: Number(it.amount),
  })),
});

let templateCache: ArrayBuffer | null = null;
async function template(): Promise<ArrayBuffer> {
  if (!templateCache) templateCache = await (await fetch(templateUrl)).arrayBuffer();
  return templateCache;
}

/** Build the PDF without saving anything — used for preview. */
export async function buildFormPdf(req: SavedRequest): Promise<Blob> {
  const bytes = await fillForm(await template(), toFormRequest(req));
  return new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' });
}

/** Form plus every receipt, as one PDF to send to the printer. */
export async function printPackFor(req: SavedRequest): Promise<PrintPack> {
  // Prefer the stored form, so what gets printed is exactly what was filed.
  let formBytes: Uint8Array | null = null;
  const stored = req.form_pdf_paths?.[0];
  if (stored) {
    const { data } = await supabase.storage.from('receipts').download(stored);
    if (data) formBytes = new Uint8Array(await data.arrayBuffer());
  }
  if (!formBytes) formBytes = new Uint8Array(await (await buildFormPdf(req)).arrayBuffer());
  return buildPrintPack(req, formBytes);
}

/** Build, store, and advance the request to `reviewed`. */
export async function generateForm(req: SavedRequest): Promise<Blob> {
  const blob = await buildFormPdf(req);
  const path = `forms/${req.id}/${Date.now()}-payment-request.pdf`;
  const { error: upErr } = await supabase.storage
    .from('receipts').upload(path, blob, { contentType: 'application/pdf' });
  if (upErr) throw upErr;

  const { error } = await supabase.from('requests').update({
    status: 'reviewed',
    form_pdf_paths: [path],
  }).eq('id', req.id);
  if (error) throw error;

  await supabase.from('audit_log').insert({
    actor: auditActor(),
    action: 'request.reviewed', request_id: req.id, payload: { path },
  });
  return blob;
}

/**
 * Move a request to any state. Transitions are deliberately unconstrained —
 * finance sometimes has to walk one backwards, e.g. returning a `reviewed`
 * request to `requested` so the submitter can fix it. Every move is logged.
 */
export async function setStatus(id: string, status: Status, reason?: string) {
  const patch: Record<string, unknown> = { status };
  // Keep the reason attached to the rejection, and clear it on the way back out.
  patch.rejected_reason = status === 'rejected' ? (reason?.trim() || null) : null;
  const { error } = await supabase.from('requests').update(patch).eq('id', id);
  if (error) throw error;
  await supabase.from('audit_log').insert({
    actor: auditActor(),
    action: `request.${status}`,
    request_id: id,
    payload: reason ? { reason } : null,
  });
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Give the browser a moment to start the download before revoking.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Everything belonging to one request, as a zip: the generated form plus every
 * receipt. Supabase Storage is currently the only copy of these files, so this
 * is the escape hatch that lets the church keep records of their own.
 */
export async function downloadRequestZip(req: SavedRequest) {
  const entries: ZipEntry[] = [];

  for (const [i, item] of req.line_items.entries()) {
    for (const [n, r] of item.receipts.entries()) {
      const { data } = await supabase.storage.from('receipts').download(r.storage_path);
      if (!data) continue;
      const ext = r.storage_path.includes('.') ? r.storage_path.split('.').pop()! : 'bin';
      const label = zipSafe(item.description || `receipt ${i + 1}`);
      entries.push({
        name: `receipts/${String(i + 1).padStart(2, '0')}-${n + 1} ${label}.${ext}`,
        data: new Uint8Array(await data.arrayBuffer()),
      });
    }
  }

  for (const [i, path] of (req.form_pdf_paths ?? []).entries()) {
    const { data } = await supabase.storage.from('receipts').download(path);
    if (!data) continue;
    entries.push({
      name: `payment-request-form${i ? `-${i + 1}` : ''}.pdf`,
      data: new Uint8Array(await data.arrayBuffer()),
    });
  }

  if (!entries.length) throw new Error('There are no files attached to this request yet.');

  triggerDownload(
    new Blob([makeZip(entries) as unknown as BlobPart], { type: 'application/zip' }),
    `${zipSafe(req.payee_name)} ${req.created_at.slice(0, 10)}.zip`,
  );
  return entries.length;
}

/**
 * Long-lived links for the tracker's Receipt and Expense columns. These outlive
 * the browser session on purpose — a spreadsheet is permanent, so a 5-minute
 * signature would rot within the hour.
 *
 * Anyone holding the URL can fetch the file, exactly like a Drive "anyone with
 * the link" share. The bucket stays private; only these URLs are shareable.
 */
export async function sheetLinksFor(req: SavedRequest) {
  const receiptsByItem: Record<string, string[]> = {};
  for (const it of req.line_items) {
    const urls: string[] = [];
    for (const r of it.receipts) {
      const u = await signedReceiptUrl(r.storage_path, SHEET_LINK_TTL);
      if (u) urls.push(u);
    }
    receiptsByItem[it.id] = urls;
  }
  const expenseLinks: string[] = [];
  for (const p of req.form_pdf_paths ?? []) {
    const u = await signedReceiptUrl(p, SHEET_LINK_TTL);
    if (u) expenseLinks.push(u);
  }
  return { receiptsByItem, expenseLinks };
}

export { getRequest };

/* ------------------------------------------------------------------ combining */

/** Every open request (requested or reviewed), for finding ones that can share a form. */
export async function listOpenRequests(): Promise<SavedRequest[]> {
  const { data, error } = await supabase.from('requests').select(ADMIN_SELECT)
    .in('status', ['requested', 'reviewed']).order('created_at').limit(500);
  if (error) throw error;
  return (data ?? []).map(withAddress);
}

/**
 * Fold `sources` into `target`: their line items and receipts move over and the
 * source requests are deleted. The server checks same person, same payee, same
 * stage, matching signatures and at most four items (public.merge_requests).
 */
export async function mergeRequests(target: string, sources: string[]) {
  const { error } = await supabase.rpc('merge_requests', { target, sources, actor: auditActor() });
  if (error) throw error;
}
