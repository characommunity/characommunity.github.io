import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { bulkSetStatus, listAllRequests, listOpenRequests, mergeRequests, queueSummary, sheetLinksFor, type QueueSummary } from '../lib/admin.ts';
import { FORM_ROWS, cannotMerge, suggestMerges, type MergeGroup } from '../lib/mergeRequests.ts';
import { PAGE_SIZE, type SavedRequest, type Status } from '../lib/api.ts';
import { groupForSheet, toTSV } from '../lib/sheet.ts';
import Pagination from '../components/Pagination.tsx';
import { TRACKERS, trackerFor, trackerYears } from '../lib/trackers.ts';

const FILTERS: (Status | 'all')[] = ['requested', 'reviewed', 'paid', 'rejected', 'all'];
const total = (r: SavedRequest) => r.line_items.reduce((s, i) => s + Number(i.amount), 0);
const needsCategory = (r: SavedRequest) => r.line_items.some((i) => !i.code);

export default function AdminQueue() {
  // ?status=reviewed opens a list directly, e.g. from the Finance team checklist.
  const [params] = useSearchParams();
  const asked = params.get('status') as Status | 'all' | null;
  const [filter, setFilter] = useState<Status | 'all'>(asked && FILTERS.includes(asked) ? asked : 'requested');
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<SavedRequest[]>([]);
  const [count, setCount] = useState(0);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [summary, setSummary] = useState<QueueSummary[]>([]);
  const [groups, setGroups] = useState<MergeGroup<SavedRequest>[]>([]);
  const loadGroups = () => listOpenRequests().then((rs) => setGroups(suggestMerges(rs))).catch(() => setGroups([]));

  async function load(f: Status | 'all', p: number, term = applied) {
    setBusy(true);
    try {
      const res = await listAllRequests(f, p, term);
      setRows(res.rows);
      setCount(res.total);
      setPicked(new Set());
    } catch {
      setError('Could not load the queue.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { load(filter, page); }, [filter, page, applied]);
  useEffect(() => { queueSummary().then(setSummary).catch(() => {}); loadGroups(); }, []);

  const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const statOf = (st: Status | 'all') => {
    if (st === 'all') {
      return summary.reduce((a, s) => ({ requests: a.requests + s.requests, total: a.total + s.total }),
        { requests: 0, total: 0 });
    }
    return summary.find((s) => s.status === st) ?? { requests: 0, total: 0 };
  };

  const selected = useMemo(() => rows.filter((r) => picked.has(r.id)), [rows, picked]);
  const allOnPage = rows.length > 0 && rows.every((r) => picked.has(r.id));

  function toggle(id: string) {
    setPicked((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }
  const toggleAll = () => setPicked(allOnPage ? new Set() : new Set(rows.map((r) => r.id)));

  async function act(label: string, fn: () => Promise<unknown>) {
    setBusy(true); setError(null); setNote(null);
    try {
      await fn();
      setNote(label);
      await load(filter, page);
      queueSummary().then(setSummary).catch(() => {});
      loadGroups();
    }
    catch (e) { setError(e instanceof Error ? e.message : 'That did not work.'); setBusy(false); }
  }

  async function copyRows() {
    setBusy(true);
    const out = [];
    for (const r of selected) out.push(...groupForSheet(r, await sheetLinksFor(r)));
    out.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    setBusy(false);
    try {
      await navigator.clipboard.writeText(toTSV(out));
      setNote(`${out.length} row${out.length === 1 ? '' : 's'} copied — paste into the ${tracker?.year ?? ''} tracker.`);
    } catch {
      setError('The browser blocked clipboard access. Open a single request and copy from there.');
    }
  }

  const ids = selected.map((r) => r.id);
  // Selected requests can be combined when each fits with the oldest, and all
  // of them together fit on one form.
  const oldest = [...selected].sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
  const combineWhyNot = selected.length < 2 ? 'Select two or more requests from the same person.'
    : selected.slice(1).map((r) => cannotMerge(oldest, { ...r, line_items: [] })).find(Boolean)
      ?? (selected.reduce((n, r) => n + r.line_items.length, 0) > FORM_ROWS
        ? `Together they have ${selected.reduce((n, r) => n + r.line_items.length, 0)} items; a form holds ${FORM_ROWS}.` : null);
  const combine = (target: SavedRequest, rest: SavedRequest[]) => {
    const n = rest.length + 1;
    if (!window.confirm(`Combine ${n} requests from ${target.payee_name} into one form? `
      + `The ${n - 1} newer one${n > 2 ? 's' : ''} will be folded into the oldest and removed.`)) return;
    act(`Combined ${n} requests for ${target.payee_name} into one.`, () => mergeRequests(target.id, rest.map((r) => r.id)));
  };
  const tracker = trackerFor();

  return (
    <div className="stack">
      <h1>Finance queue</h1>
      <div className="card">
        <h2>Requests</h2>
        <div className="tabs">
          {FILTERS.map((f) => (
            <button key={f} type="button" className={`tab ${filter === f ? 'on' : ''}`}
              onClick={() => { setFilter(f); setPage(0); }}>{f}</button>
          ))}
        </div>

        <div className="stat-row">
          <div className="stat">
            <span className="stat-label">{filter === 'all' ? 'All requests' : filter}</span>
            <strong className="stat-value">{money(statOf(filter).total)}</strong>
            <span className="hint">{statOf(filter).requests} request{statOf(filter).requests === 1 ? '' : 's'}</span>
          </div>
          <form className="searchbar" onSubmit={(e) => { e.preventDefault(); setPage(0); setApplied(search); }}>
            <input type="search" value={search} placeholder="Search name or email"
              aria-label="Search by payee name or submitter email"
              onChange={(e) => setSearch(e.target.value)} />
            <button type="submit" className="button secondary" disabled={busy}>Search</button>
            {applied && (
              <button type="button" className="link"
                onClick={() => { setSearch(''); setApplied(''); setPage(0); }}>Clear</button>
            )}
          </form>
        </div>
      </div>

      {statOf('requested').requests > 0 && (
        <div className="card hero">
          <div className="hero-copy">
            <h2>Ready for Sunday?</h2>
            <p className="muted">
              Walk through all {statOf('requested').requests} waiting request
              {statOf('requested').requests === 1 ? '' : 's'} one at a time — generate each form,
              copy its row, print the form with its receipts.
            </p>
          </div>
          <Link className="button accent" to="/admin/review">Start reviewing today</Link>
        </div>
      )}

      {error && <div className="card errors">{error}</div>}
      {note && <div className="card notice">{note}</div>}

      {groups.length > 0 && (
        <div className="card stack-sm">
          <div className="card-head">
            <div>
              <h2>Combine onto one form</h2>
              <p className="muted small">
                These people have several open requests that fit on a single form ({FORM_ROWS} items),
                so finance prints and signs one sheet instead of several.
              </p>
            </div>
          </div>
          <ul className="merge-list">
            {groups.map((g) => (
              <li key={g.requests[0].id}>
                <div className="merge-who">
                  <strong>{g.requests[0].payee_name}</strong>
                  <span className="dim">{g.requests[0].submitter_email} · {g.requests[0].status}{g.requests[0].pastor_signed_at ? ' · signed' : ''}</span>
                </div>
                <ul className="merge-reqs">
                  {g.requests.map((r) => (
                    <li key={r.id}>
                      <Link to={`/admin/${r.id}`}>{new Date(r.created_at).toLocaleDateString()}</Link>
                      <span className="dim"> · {r.line_items.length} item{r.line_items.length === 1 ? '' : 's'} · ${total(r).toFixed(2)}</span>
                    </li>
                  ))}
                </ul>
                <div className="merge-fig">
                  <span className="merge-slots" aria-label={`${g.items} of ${FORM_ROWS} rows`}>
                    {Array.from({ length: FORM_ROWS }, (_, i) => <i key={i} className={i < g.items ? 'on' : ''} />)}
                  </span>
                  <strong className="num">${g.total.toFixed(2)}</strong>
                </div>
                <button type="button" disabled={busy} onClick={() => combine(g.requests[0], g.requests.slice(1))}>
                  Combine {g.requests.length}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card">
        <h2>Ministry expense trackers</h2>
        <p className="muted">Copied rows are pasted into the sheet for the year the money was spent.</p>
        <ul className="trackers">
          {trackerYears().map((y) => (
            <li key={y}>
              <a href={TRACKERS[y]} target="_blank" rel="noopener noreferrer">{y} ministry expenses</a>
              {y === tracker?.year && <span className="pill ok">current</span>}
            </li>
          ))}
        </ul>
      </div>

      {busy && rows.length === 0 ? <p className="muted">Loading…</p> : rows.length === 0 ? (
        <div className="card"><p className="muted">Nothing here.</p></div>
      ) : (
        <>
          <div className="card scroll">
            <table className="list">
              <thead>
                <tr>
                  <th>
                    <input type="checkbox" checked={allOnPage} onChange={toggleAll}
                      aria-label="Select all on this page" />
                  </th>
                  <th>Submitted</th><th>Paid to</th><th>From</th>
                  <th className="num">Items</th><th className="num">Total</th><th>Status</th><th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className={picked.has(r.id) ? 'picked' : ''}>
                    <td data-label="">
                      <input type="checkbox" checked={picked.has(r.id)} onChange={() => toggle(r.id)}
                        aria-label={`Select the request for ${r.payee_name}`} />
                    </td>
                    <td data-label="Submitted">{new Date(r.created_at).toLocaleDateString()}</td>
                    <td data-label="Paid to">
                      {r.payee_name}
                      {needsCategory(r) && <span className="pill warn">needs category</span>}
                      {r.pastor_signed_at && <span className="pill ok">signed</span>}
                    </td>
                    <td data-label="From" className="dim">{r.submitter_email}</td>
                    <td data-label="Items" className="num">{r.line_items.length}</td>
                    <td data-label="Total" className="num">${total(r).toFixed(2)}</td>
                    <td data-label="Status"><span className={`pill ${r.status}`}>{r.status}</span></td>
                    <td data-label=""><Link to={`/admin/${r.id}`}>Open</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination page={page} pageSize={PAGE_SIZE} total={count} onPage={setPage} busy={busy} />
          </div>

          <div className="card bulkbar">
            <span className="muted">{selected.length} selected</span>
            <div className="actions">
              <button type="button" className="sun"
                disabled={busy || !ids.length} onClick={copyRows}>Copy sheet rows</button>
              {tracker && (
                <a className="button secondary" href={tracker.url} target="_blank" rel="noopener noreferrer">
                  Open {tracker.year} tracker
                </a>
              )}
              <button type="button" className="secondary" disabled={busy || Boolean(combineWhyNot)}
                title={combineWhyNot ?? 'Fold these into the oldest one'}
                onClick={() => oldest && combine(oldest, selected.filter((r) => r.id !== oldest.id))}>
                Combine
              </button>
              <button type="button" className="calm" disabled={busy || !ids.length}
                onClick={() => act(`Marked ${ids.length} paid.`, () => bulkSetStatus(ids, 'paid'))}>
                Mark paid
              </button>
              <button type="button" className="button danger" disabled={busy || !ids.length}
                onClick={() => {
                  const reason = window.prompt(`Why are these ${ids.length} being turned down?`);
                  if (reason === null) return;
                  act(`Rejected ${ids.length}.`, () => bulkSetStatus(ids, 'rejected', reason));
                }}>
                Reject
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
