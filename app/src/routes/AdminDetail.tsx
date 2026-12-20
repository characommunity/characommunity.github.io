import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  adminSaveRequest, buildFormPdf, downloadRequestZip, generateForm, getRequest,
  listOpenRequests, mergeRequests, missingForPdf, sendBack, setStatus, sheetLinksFor,
} from '../lib/admin.ts';
import { FORM_ROWS, cannotMerge } from '../lib/mergeRequests.ts';
import { Link } from 'react-router-dom';
import {
  errMessage, listCategories,
  type SavedItem, type SavedRequest, type Status,
} from '../lib/api.ts';
import { groupForSheet, toTSV } from '../lib/sheet.ts';
import { LIFE_GROUPS, RECEIPT_MODE_LABELS, type Category, type ReceiptMode } from '../lib/types.ts';
import { listLifeGroups, type LifeGroup } from '../lib/people.ts';
import LifeGroupPicker, { pickOf } from '../components/LifeGroupPicker.tsx';
import BackLink from '../components/BackLink.tsx';
import ReceiptGallery from '../components/ReceiptGallery.tsx';
import { trackerFor } from '../lib/trackers.ts';

const ACCOUNTS = ['6060', '6070'];

const STATUS_HELP: Record<string, string> = {
  requested: 'Open. The submitter can still edit it.',
  reviewed: 'Finance has filled the form. Locked to the submitter.',
  paid: 'The check has been handed over.',
  rejected: 'Turned down. The reason is shown to the submitter.',
};
const STATUSES = Object.keys(STATUS_HELP) as Status[];

export default function AdminDetail() {
  const { id } = useParams<{ id: string }>();
  const [req, setReq] = useState<SavedRequest | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [groups, setGroups] = useState<LifeGroup[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [nextStatus, setNextStatus] = useState<Status | ''>('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [siblings, setSiblings] = useState<SavedRequest[]>([]);

  useEffect(() => {
    if (!id) return;
    getRequest(id).then(setReq).catch(() => setError('Could not load that request.'));
    listOpenRequests().then(setSiblings).catch(() => setSiblings([]));
    listCategories().then(setCategories).catch(() => {});
    listLifeGroups().then(setGroups).catch(() => {});
  }, [id]);

  if (error && !req) return <div className="card errors">{error}</div>;
  if (!req) return <p className="muted">Loading…</p>;

  const gaps = missingForPdf(req);
  const total = req.line_items.reduce((s, i) => s + Number(i.amount), 0);
  const set = (next: Partial<SavedRequest>) => setReq({ ...req, ...next });
  const patch = (itemId: string, next: Partial<SavedItem>) =>
    setReq({ ...req, line_items: req.line_items.map((x) => (x.id === itemId ? { ...x, ...next } : x)) });

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(true); setError(null); setNote(null);
    try { await fn(); setNote(label); }
    catch (e) { setError(errMessage(e)); }
    finally { setBusy(false); }
  }

  const openPdf = (blob: Blob) => window.open(URL.createObjectURL(blob), '_blank', 'noopener');

  return (
    <div className="stack">
      <BackLink to="/admin">Finance queue</BackLink>
      <h1>Request</h1>
      <div className="card">
        <div className="row-head">
          <h2>{req.payee_name}</h2>
          <span className={`pill ${req.status}`}>{req.status}</span>
        </div>
        <p className="muted">
          Submitted {new Date(req.created_at).toLocaleDateString()} by {req.submitter_email}
        </p>
      </div>

      {(() => {
        const same = siblings.filter((r) => r.id !== req.id
          && r.submitter_email.trim().toLowerCase() === req.submitter_email.trim().toLowerCase()
          && r.payee_name.trim().replace(/\s+/g, ' ').toLowerCase() === req.payee_name.trim().replace(/\s+/g, ' ').toLowerCase());
        if (!same.length) return null;
        return (
          <div className="card stack-sm">
            <div>
              <h2>Other open requests from this person</h2>
              <p className="muted small">
                Combine them into this one to print a single form. This form has {req.line_items.length} of {FORM_ROWS} rows used.
              </p>
            </div>
            <ul className="merge-reqs detail">
              {same.map((r) => {
                const why = cannotMerge(req, r);
                const amt = r.line_items.reduce((s, i) => s + Number(i.amount), 0);
                return (
                  <li key={r.id}>
                    <span>
                      <Link to={`/admin/${r.id}`}>{new Date(r.created_at).toLocaleDateString()}</Link>
                      <span className="dim"> · {r.line_items.length} item{r.line_items.length === 1 ? '' : 's'} · ${amt.toFixed(2)} · {r.status}</span>
                      {why && <span className="small faint"> — {why}</span>}
                    </span>
                    <button type="button" className="secondary" disabled={busy || Boolean(why)}
                      onClick={() => {
                        if (!window.confirm(`Move ${r.line_items.length} item${r.line_items.length === 1 ? '' : 's'} from the ${new Date(r.created_at).toLocaleDateString()} request into this one? That request will be removed.`)) return;
                        run('Combined. Generate the form again to include everything.', async () => {
                          await mergeRequests(req.id, [r.id]);
                          setReq(await getRequest(req.id));
                          setSiblings(await listOpenRequests());
                        });
                      }}>Combine into this</button>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })()}

      {gaps.length > 0 && (
        <div className="card warnbox">
          <strong>Fill these in before generating the form:</strong>
          <ul>{gaps.map((g, i) => <li key={i}>{g}</li>)}</ul>
        </div>
      )}

      {req.status === 'rejected' && req.rejected_reason && (
        <div className="card warnbox">
          <strong>Rejected:</strong> {req.rejected_reason}
        </div>
      )}

      <div className="card stack-sm">
        <h2>Status</h2>
        <p className="muted">
          Currently <strong>{req.status}</strong>. {STATUS_HELP[req.status]}
        </p>
        <div className="pair">
          <label>
            Move to
            <select value={nextStatus} onChange={(e) => setNextStatus(e.target.value as Status)}>
              <option value="">— pick a state —</option>
              {STATUSES.filter((st) => st !== req.status).map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </select>
            {nextStatus && <span className="hint">{STATUS_HELP[nextStatus]}</span>}
          </label>
          {nextStatus === 'rejected' && (
            <label>
              Reason
              <input value={reason} placeholder="Shown to the submitter"
                onChange={(e) => setReason(e.target.value)} />
            </label>
          )}
        </div>
        <div className="actions">
          <button type="button" className="button secondary"
            disabled={busy || !nextStatus || (nextStatus === 'rejected' && !reason.trim())}
            onClick={() => run(`Moved to ${nextStatus}.`, async () => {
              await setStatus(req.id, nextStatus as Status, reason);
              setNextStatus(''); setReason('');
              setReq(await getRequest(req.id));
            })}>
            Change status
          </button>
        </div>
      </div>

      <div className="card stack-sm">
        <h2>Form header</h2>
        <div className="pair">
          <label>Payee
            <input value={req.payee_name} onChange={(e) => set({ payee_name: e.target.value })} />
          </label>
          <label>Address <span className="optional">optional</span>
            <input value={req.payee_address ?? ''} onChange={(e) => set({ payee_address: e.target.value })} />
          </label>
        </div>
        <div className="pair">
          <label>Name of requester
            <input value={req.requester_name ?? ''} placeholder="Who is filing this"
              onChange={(e) => set({ requester_name: e.target.value })} />
          </label>
          <label>Requested date
            <input type="date" value={req.requested_date ?? ''}
              onChange={(e) => set({ requested_date: e.target.value })} />
          </label>
        </div>
      </div>

      {req.line_items.map((it, n) => (
        <div className="card stack-sm" key={it.id}>
          <div className="row-head">
            <h2>Receipt {n + 1}</h2>
            <span className="dim">{RECEIPT_MODE_LABELS[it.receipt_mode as ReceiptMode]}</span>
          </div>

          <div className="pair">
            <label>Category
              <select value={it.item_category ?? ''}
                onChange={(e) => {
                  const name = e.target.value || null;
                  const code = categories.find((c) => c.name === name)?.code ?? it.code;
                  patch(it.id, { item_category: name, code });
                }}>
                <option value="">— none —</option>
                {categories.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
              </select>
            </label>
            <label>Code <span className="optional">prints in "Name of Account"</span>
              <input value={it.code ?? ''} onChange={(e) => patch(it.id, { code: e.target.value })} />
            </label>
          </div>

          {it.item_category === LIFE_GROUPS && (
            <LifeGroupPicker value={pickOf(it.life_group_id)} groups={groups}
              onChange={(v) => patch(it.id, { life_group_id: v === 'other' ? null : v })} />
          )}

          <div className="pair">
            <label>Account number
              <select value={it.account_number ?? '6060'}
                onChange={(e) => patch(it.id, { account_number: e.target.value })}>
                {ACCOUNTS.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
              <span className="hint">6070 is the EM Retreat only.</span>
            </label>
            <label>Amount
              <input type="number" step="0.01" value={it.amount}
                onChange={(e) => patch(it.id, { amount: Number(e.target.value) })} />
            </label>
          </div>

          <div className="pair">
            <label>Description <span className="optional">line 1</span>
              <input value={it.description} maxLength={40}
                onChange={(e) => patch(it.id, { description: e.target.value })} />
            </label>
            <label>Store <span className="optional">line 2</span>
              <input value={it.vendor ?? ''} onChange={(e) => patch(it.id, { vendor: e.target.value })} />
            </label>
          </div>

          <label>Date
            <input type="date" value={it.spend_date}
              onChange={(e) => patch(it.id, { spend_date: e.target.value })} />
          </label>

          <div>
            <span className="hint">Receipts</span>
            <ReceiptGallery receipts={it.receipts} />
          </div>
        </div>
      ))}

      {error && <div className="card errors">{error}</div>}
      {note && <div className="card notice">{note}</div>}

      <div className="card stack-sm">
        <div className="submit-bar">
          <div>
            <span className="muted">Total</span>
            <strong className="total">${total.toFixed(2)}</strong>
          </div>
          <button type="button" disabled={busy}
            onClick={() => run('Changes saved.', () => adminSaveRequest(req))}>
            Save changes
          </button>
        </div>
        <div className="actions">
          <button type="button" className="button secondary" disabled={busy || gaps.length > 0}
            onClick={() => run('Preview opened.', async () => { openPdf(await buildFormPdf(req)); })}>
            Preview PDF
          </button>
          <button type="button" className="accent" disabled={busy || gaps.length > 0}
            onClick={() => run('Form generated and marked reviewed.', async () => {
              await adminSaveRequest(req);
              openPdf(await generateForm(req));
              setReq(await getRequest(req.id));
            })}>
            Generate form &amp; mark reviewed
          </button>
          <button type="button" className="button secondary" disabled={busy}
            onClick={() => run('Download started.', async () => {
              const n = await downloadRequestZip(req);
              setNote(`${n} file${n === 1 ? '' : 's'} downloaded.`);
            })}>
            Download files
          </button>
          <button type="button" className="button secondary" disabled={busy}
            onClick={() => {
              const note = window.prompt('What does the submitter need to change?');
              if (note === null || !note.trim()) return;
              run('Sent back to the submitter.', async () => {
                await sendBack(req.id, note);
                setReq(await getRequest(req.id));
              });
            }}>
            Send back for changes
          </button>
          <button type="button" className="sun" disabled={busy}
            onClick={() => run('Sheet rows copied.', async () => {
              const links = await sheetLinksFor(req);
              await navigator.clipboard.writeText(toTSV(groupForSheet(req, links)));
            })}>
            Copy sheet rows
          </button>
          {trackerFor() && (
            <a className="button secondary" href={trackerFor()!.url} target="_blank" rel="noopener noreferrer">
              Open {trackerFor()!.year} tracker
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
