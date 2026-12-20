import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  adminSaveRequest, generateForm, getRequest, listAllRequests,
  missingForPdf, printPackFor, sendBack,
} from '../lib/admin.ts';
import { errMessage, type SavedRequest } from '../lib/api.ts';
import { getOperator } from '../lib/operator.ts';
import { RECEIPT_MODE_LABELS } from '../lib/types.ts';
import BackLink from '../components/BackLink.tsx';
import ReceiptGallery from '../components/ReceiptGallery.tsx';
import QuickEdit from '../components/QuickEdit.tsx';

const today = () => new Date().toISOString().slice(0, 10);
const money = (n: number) => `$${n.toFixed(2)}`;

/**
 * The Sunday routine, one request at a time.
 *
 * Requester name and requested date are asked once for the whole sitting rather
 * than per request — they are the same person on the same day every week, and
 * retyping them 12 times is where the old flow lost people.
 */
export default function ReviewSession() {
  const nav = useNavigate();

  const [requester, setRequester] = useState(getOperator() ?? '');
  const [requestedDate, setRequestedDate] = useState(today());
  const [started, setStarted] = useState(false);

  const [queue, setQueue] = useState<SavedRequest[]>([]);
  const [at, setAt] = useState(0);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listAllRequests('requested', 0, '', 200)
      .then((r) => setQueue(r.rows))
      .catch(() => setError('Could not load the queue.'));
  }, []);

  const current = queue[at];
  const total = current?.line_items.reduce((s, i) => s + Number(i.amount), 0) ?? 0;

  // Items whose paper original is being handed in: their receipts must NOT be
  // printed. The uploaded copies stay on the request for the record.
  const handIn = current?.line_items.filter((i) => i.receipt_mode === 'in_person') ?? [];
  const toPrint = current?.line_items.filter((i) => i.receipt_mode === 'needs_printing') ?? [];
  const printCount = toPrint.reduce((n, i) => n + i.receipts.length, 0);

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(true); setError(null); setNote(null);
    try { await fn(); setNote(label); }
    catch (e) { setError(errMessage(e)); }
    finally { setBusy(false); }
  }

  function advance() {
    setStep(0);
    setNote(null);
    setError(null);
    if (at + 1 < queue.length) setAt(at + 1);
    else setAt(queue.length);      // past the end == finished
  }

  /* ---------------------------------------------------------------- setup */
  if (!started) {
    return (
      <div className="stack">
        <BackLink to="/admin">Finance queue</BackLink>
        <div className="card stack-sm">
          <h2>Start reviewing</h2>
          <p className="muted">
            {queue.length} request{queue.length === 1 ? '' : 's'} waiting. These two go on every
            form you generate today, so you only enter them once.
          </p>
          <div className="pair">
            <label>Name of requester
              <input value={requester} onChange={(e) => setRequester(e.target.value)} />
            </label>
            <label>Requested date
              <input type="date" value={requestedDate}
                onChange={(e) => setRequestedDate(e.target.value)} />
            </label>
          </div>
          <div className="actions">
            <button type="button" className="accent"
              disabled={!requester.trim() || !requestedDate || queue.length === 0}
              onClick={() => setStarted(true)}>
              Start with {queue.length} request{queue.length === 1 ? '' : 's'}
            </button>
          </div>
          {error && <p className="error">{error}</p>}
        </div>
      </div>
    );
  }

  /* -------------------------------------------------------------- finished */
  if (!current) {
    return (
      <div className="stack">
        <div className="card notice">
          <strong>That is everything.</strong>
          <p className="muted">All {queue.length} request{queue.length === 1 ? '' : 's'} reviewed.</p>
        </div>
        <div className="actions">
          <button type="button" className="accent" onClick={() => nav('/admin')}>
            Back to the queue
          </button>
        </div>
      </div>
    );
  }

  const gaps = missingForPdf({ ...current, requester_name: requester, requested_date: requestedDate });
  const stepClass = (n: number) => (step > n ? 'done' : step === n ? 'active' : '');

  return (
    <div className="stack">
      <BackLink to="/admin">Leave the session</BackLink>
      <h1>Review requests</h1>

      <div className="card">
        <div className="session-head">
          <div>
            <h2>{current.payee_name}</h2>
            <p className="muted">
              {current.line_items.length} receipt{current.line_items.length === 1 ? '' : 's'} ·{' '}
              <strong>{money(total)}</strong> · from {current.submitter_email}
            </p>
          </div>
          <span className="dim">{at + 1} of {queue.length}</span>
        </div>
        <div className="progress"><i style={{ width: `${(at / queue.length) * 100}%` }} /></div>
      </div>

      {gaps.length > 0 && (
        <div className="card warnbox">
          <strong>This one needs attention before it can be generated:</strong>
          <ul>{gaps.map((g, i) => <li key={i}>{g}</li>)}</ul>
          <p className="muted small">Fix it with Edit below, or open the full request for anything else.</p>
          <div className="actions">
            <Link className="button secondary" to={`/admin/${current.id}`}>Open the full request</Link>
            <button type="button" className="secondary" onClick={advance}>Skip for now</button>
          </div>
        </div>
      )}

      {handIn.length > 0 && (
        <div className="card handin">
          <div className="handin-head">
            <span className="handin-badge">Do not print</span>
            <strong>
              {handIn.length === current.line_items.length
                ? 'Every receipt on this request is being handed in on paper.'
                : `${handIn.length} of ${current.line_items.length} receipts are being handed in on paper.`}
            </strong>
          </div>
          <ul className="handin-list">
            {handIn.map((i) => (
              <li key={i.id}>{i.description}{i.vendor ? ` — ${i.vendor}` : ''} · {money(Number(i.amount))}</li>
            ))}
          </ul>
          <p className="muted">
            Staple the paper originals to the printed form. The uploaded copies stay on the request,
            so nothing is lost — they are only left out of the print pack.
          </p>
        </div>
      )}

      <QuickEdit req={current} busy={busy}
        onSave={(next) => run(step > 0 ? 'Saved. Make the form again so it shows the changes.' : 'Saved.', async () => {
          await adminSaveRequest({ ...next, requester_name: requester, requested_date: requestedDate });
          const fresh = await getRequest(current.id);
          setQueue(queue.map((q, i) => (i === at ? fresh : q)));
          setStep(0);
        })} />

      <div className="card stack-sm">
        <h2>Receipts</h2>
        {toPrint.length > 0 && (
          <div>
            <span className="hint">
              To print ({printCount} file{printCount === 1 ? '' : 's'})
            </span>
            <ReceiptGallery receipts={toPrint.flatMap((i) => i.receipts)} />
          </div>
        )}
        {handIn.length > 0 && (
          <div>
            <span className="hint">{RECEIPT_MODE_LABELS.in_person} — reference only</span>
            <ReceiptGallery receipts={handIn.flatMap((i) => i.receipts)} />
          </div>
        )}
        <div className="actions">
          <Link className="backlink" to={`/admin/${current.id}`}>Open the full request →</Link>
          <button type="button" className="link" disabled={busy} onClick={() => {
            const why = window.prompt(`What does ${current.payee_name} need to change?`);
            if (!why?.trim()) return;
            run('Sent back to the submitter.', async () => { await sendBack(current.id, why); advance(); });
          }}>Send back for changes</button>
        </div>
      </div>

      {error && <div className="card errors">{error}</div>}
      {note && <div className="card notice">{note}</div>}

      <div className="card">
        <p className="muted small">Each request is recorded here as you go — the expense summary, budgets and life group spending update on their own.</p>
        <ol className="steps">
          <li className={stepClass(0)}>
            <div className="step-body">
              <span className="step-title">Generate the form and mark it reviewed</span>
              <div className="actions">
                <button type="button" className="accent" disabled={busy || gaps.length > 0}
                  onClick={() => run('Form generated and marked reviewed.', async () => {
                    const withHeader = { ...current, requester_name: requester, requested_date: requestedDate };
                    await adminSaveRequest(withHeader);
                    const blob = await generateForm(withHeader);
                    window.open(URL.createObjectURL(blob), '_blank', 'noopener');
                    const fresh = await getRequest(current.id);
                    setQueue(queue.map((q, i) => (i === at ? fresh : q)));
                    setStep(1);
                  })}>
                  Generate form
                </button>
              </div>
            </div>
          </li>

          <li className={stepClass(1)}>
            <div className="step-body">
              <span className="step-title">
                {printCount === 0
                  ? 'Print the form on its own — every receipt is coming in on paper'
                  : `Print the form with ${printCount} receipt${printCount === 1 ? '' : 's'}`}
              </span>
              {handIn.length > 0 && printCount > 0 && (
                <span className="hint">
                  {handIn.length} receipt{handIn.length === 1 ? ' is' : 's are'} being handed in and
                  will not be printed.
                </span>
              )}
              <div className="actions">
                <button type="button" disabled={busy || step < 1}
                  onClick={() => run('Print pack opened.', async () => {
                    const pack = await printPackFor(current);
                    window.open(URL.createObjectURL(pack.blob), '_blank', 'noopener');
                    setStep(2);
                    if (pack.skipped.length) {
                      setError(`Could not include ${pack.skipped.join(', ')} — print those separately.`);
                    }
                  })}>
                  {printCount === 0 ? 'Open form to print' : 'Open print pack'}
                </button>
              </div>
            </div>
          </li>
        </ol>

        <div className="submit-bar" style={{ marginTop: '1rem' }}>
          <span className="hint">
            {step >= 2 ? 'Done. It\'s already in the expense summary and the budgets — nothing to copy anywhere.'
              : 'Work down the steps, then move on.'}
          </span>
          <button type="button" className={step >= 2 ? 'accent' : 'secondary'}
            disabled={busy} onClick={advance}>
            {at + 1 < queue.length ? 'Next request' : 'Finish'}
          </button>
        </div>
      </div>
    </div>
  );
}
