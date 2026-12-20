/**
 * Which open requests can share one reimbursement form. Pure, so the tests can
 * import it; public.merge_requests() enforces the same rules server-side.
 *
 * Two requests can be combined when they come from the same submitter, are paid
 * to the same payee (same address, or one has none), are at the same stage, are
 * both signed by a pastor or both unsigned, and together have no more line items
 * than the form has rows.
 */

/** Line rows on one reimbursement form (app/src/form/layout.ts MAX_ROWS). */
export const FORM_ROWS = 4;

export type Mergeable = {
  id: string;
  submitter_email: string;
  payee_name: string;
  payee_address: string | null;
  status: string;
  pastor_signed_at: string | null;
  created_at: string;
  line_items: { amount: number | string }[];
};

export type MergeGroup<R extends Mergeable> = {
  /** Oldest first; the first is the one the others fold into. */
  requests: R[];
  items: number;
  total: number;
};

const norm = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const open = (r: Mergeable) => r.status === 'requested' || r.status === 'reviewed';

/** Requests with the same key may share a form, line count permitting. */
export const mergeKey = (r: Mergeable) =>
  [norm(r.submitter_email), norm(r.payee_name), r.status, r.pastor_signed_at ? 'signed' : 'unsigned'].join('|');

/** Why `b` can't be combined into `a`, or null if it can. */
export function cannotMerge(a: Mergeable, b: Mergeable, max = FORM_ROWS): string | null {
  if (!open(a) || !open(b)) return 'Only open requests can be combined.';
  if (norm(a.submitter_email) !== norm(b.submitter_email)) return 'Filed by someone else.';
  if (norm(a.payee_name) !== norm(b.payee_name)) return 'Paid to someone else.';
  if (norm(a.payee_address) && norm(b.payee_address) && norm(a.payee_address) !== norm(b.payee_address)) {
    return 'A different payee address.';
  }
  if (a.status !== b.status) return `It is ${b.status}, this one is ${a.status}.`;
  if (Boolean(a.pastor_signed_at) !== Boolean(b.pastor_signed_at)) return 'One is signed by a pastor and the other is not.';
  if (a.line_items.length + b.line_items.length > max) {
    return `Together they have ${a.line_items.length + b.line_items.length} items; a form holds ${max}.`;
  }
  return null;
}

/**
 * Suggested combinations: for each person and payee, pack their open requests
 * onto as few forms as possible (largest first, first fit), keeping only forms
 * that would hold two or more requests.
 */
export function suggestMerges<R extends Mergeable>(rows: R[], max = FORM_ROWS): MergeGroup<R>[] {
  const byKey = new Map<string, R[]>();
  for (const r of rows) {
    if (!open(r) || r.line_items.length === 0 || r.line_items.length >= max) continue;
    byKey.set(mergeKey(r), [...(byKey.get(mergeKey(r)) ?? []), r]);
  }
  const out: MergeGroup<R>[] = [];
  for (const list of byKey.values()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => b.line_items.length - a.line_items.length || a.created_at.localeCompare(b.created_at));
    const bins: R[][] = [];
    for (const r of sorted) {
      const fit = bins.find((bin) => bin.reduce((n, x) => n + x.line_items.length, 0) + r.line_items.length <= max
        && bin.every((x) => cannotMerge(x, r, max) === null || cannotMerge(x, r, max)!.startsWith('Together')));
      if (fit) fit.push(r); else bins.push([r]);
    }
    for (const bin of bins) {
      if (bin.length < 2) continue;
      const reqs = bin.sort((a, b) => a.created_at.localeCompare(b.created_at));
      out.push({
        requests: reqs,
        items: reqs.reduce((n, r) => n + r.line_items.length, 0),
        total: reqs.reduce((s, r) => s + r.line_items.reduce((t, i) => t + Number(i.amount), 0), 0),
      });
    }
  }
  return out.sort((a, b) => a.requests[0].created_at.localeCompare(b.requests[0].created_at));
}
