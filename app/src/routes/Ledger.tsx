import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { errMessage, signedReceiptUrl } from '../lib/api';
import { useAuth } from '../lib/auth';
import { budgetYears } from '../lib/budget';
import { loadLedger, type LedgerRow } from '../lib/ledger';
import { money } from '../lib/offerings';
import YearCutoffNote from '../components/YearCutoffNote.tsx';

const PAGE = 100;

/** Every expense in a year, from the app and the imported sheets, in one searchable list. */
export default function Ledger() {
  const { can } = useAuth();
  const [years, setYears] = useState<number[]>([]);
  const [year, setYear] = useState(new Date().getFullYear());
  const [rows, setRows] = useState<LedgerRow[] | null>(null);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [source, setSource] = useState<'' | 'app' | 'sheet' | 'flagged'>('');
  const [shown, setShown] = useState(PAGE);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { budgetYears().then(setYears).catch(() => {}); }, []);
  useEffect(() => {
    setRows(null); setShown(PAGE);
    loadLedger(year).then(setRows).catch((e) => setError(errMessage(e)));
  }, [year]);

  const categories = useMemo(() => [...new Set((rows ?? []).map((r) => r.category ?? ''))].sort(), [rows]);
  const filtered = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (rows ?? []).filter((r) => {
      if (category && (r.category ?? '') !== category) return false;
      if (source === 'flagged' ? !r.issues.length : source && r.source !== source) return false;
      const hay = `${r.payee} ${r.description ?? ''} ${r.lifeGroup ?? ''} ${r.category ?? ''}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [rows, q, category, source]);
  const total = filtered.reduce((s, r) => s + r.amount, 0);

  // What is on screen, as a spreadsheet: the current year, search and filters.
  function download() {
    const cell = (v: string | number | null) => {
      const t = v === null ? '' : String(v);
      return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    };
    const lines = [['Date', 'Paid to', 'Category', 'Code', 'For', 'Life group', 'Amount', 'Source'],
      ...filtered.map((r) => [r.date, r.payee, r.category, r.code, r.description, r.lifeGroup, r.amount.toFixed(2),
        r.source === 'app' ? 'Filed in the app' : 'Imported from the sheet'])];
    const blob = new Blob([lines.map((l) => l.map(cell).join(',')).join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `chara-spending-${year}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function open(link: string) {
    if (!link.startsWith('storage:')) return window.open(link, '_blank', 'noopener');
    const url = await signedReceiptUrl(link.slice('storage:'.length));
    if (url) window.open(url, '_blank', 'noopener');
  }

  const yearChoices = [...new Set([new Date().getFullYear(), ...years])].sort((a, b) => b - a);

  return (
    <div className="stack">
      <div className="row-head">
        <h1>Summary</h1>
        <select value={year} aria-label="Year" onChange={(e) => setYear(Number(e.target.value))}>
          {yearChoices.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
      </div>
      <YearCutoffNote year={year} />
      {error && <div className="errors">{error}</div>}

      <div className="filters">
        <input value={q} placeholder="Search payee, description, group" aria-label="Search" onChange={(e) => { setQ(e.target.value); setShown(PAGE); }} />
        <select value={category} aria-label="Category" onChange={(e) => { setCategory(e.target.value); setShown(PAGE); }}>
          <option value="">All categories</option>
          {categories.map((c) => <option key={c} value={c}>{c || 'No category'}</option>)}
        </select>
        <select value={source} aria-label="Source" onChange={(e) => { setSource(e.target.value as typeof source); setShown(PAGE); }}>
          <option value="">App and sheet</option>
          <option value="app">Filed in the app</option>
          <option value="sheet">Imported from the sheet</option>
          <option value="flagged">Flagged on import</option>
        </select>
      </div>

      <div className="card scroll">
        <div className="row-head">
          <span className="muted small">{filtered.length} expenses</span>
          <div className="actions">
            <button type="button" className="secondary" disabled={!filtered.length} onClick={download}>Download CSV</button>
            <span className="total">{money(total)}</span>
          </div>
        </div>
        {rows === null ? <p className="muted">Loading…</p> : (
          <table className="list">
            <thead><tr><th>Date</th><th>Paid to</th><th>Category</th><th>For</th><th className="num">Amount</th><th>Source</th></tr></thead>
            <tbody>
              {filtered.slice(0, shown).map((r) => (
                <tr key={r.key}>
                  <td data-label="Date">{r.date ?? <span className="faint">no date</span>}</td>
                  <td data-label="Paid to">{r.payee}</td>
                  <td data-label="Category">{r.category ?? <span className="faint">—</span>}{r.code && <span className="dim"> · {r.code}</span>}</td>
                  <td data-label="For">
                    {r.description}{r.lifeGroup && <span className="dim"> · {r.lifeGroup}</span>}
                    {r.issues.length > 0 && <span className="pill warn" title={r.issues.join('\n')}>flagged</span>}
                  </td>
                  <td data-label="Amount" className="num">{money(r.amount)}</td>
                  <td data-label="Source">
                    {r.source === 'app'
                      ? <Link to={can('useFinanceQueue') ? `/admin/${r.requestId}` : `/request/${r.requestId}`}>Request</Link>
                      : r.links.length
                        ? <button type="button" className="link" onClick={() => open(r.links[0])}>Receipt</button>
                        : <span className="faint">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {filtered.length > shown && (
          <button type="button" className="secondary" onClick={() => setShown((n) => n + PAGE)}>Show more</button>
        )}
      </div>
    </div>
  );
}
