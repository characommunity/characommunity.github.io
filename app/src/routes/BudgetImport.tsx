import { useState } from 'react';
import { Link } from 'react-router-dom';
import { errMessage } from '../lib/api';
import { importDetailedBudget, importYearWorkbook } from '../lib/budget';
import {
  detect, parseDetailedBudget, parseYearWorkbook, type DetailedBudget, type Sheets, type YearWorkbook,
} from '../lib/importers';
import { listLifeGroups } from '../lib/people';
import { money } from '../lib/offerings';

const sum = (xs: number[]) => xs.reduce((s, v) => s + v, 0);

/**
 * Upload a workbook, see exactly what will be loaded and what looks wrong,
 * then confirm. The file is read in this browser; only the parsed rows are sent.
 */
export default function BudgetImport() {
  const [parsed, setParsed] = useState<YearWorkbook | DetailedBudget | null>(null);
  const [year, setYear] = useState<number>(new Date().getFullYear());
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function read(file: File) {
    setParsed(null); setError(null); setLog([]); setDone(false);
    try {
      const { default: readXlsxFile } = await import('read-excel-file/browser');
      const all = await readXlsxFile(file) as unknown as { sheet: string; data: Sheets[string] }[];
      const sheets: Sheets = Object.fromEntries(all.map((s) => [s.sheet, s.data]));
      const kind = detect(sheets);
      if (kind === 'year') {
        const groups = (await listLifeGroups()).map((g) => g.name);
        const p = parseYearWorkbook(sheets, groups);
        setParsed(p); setYear(p.year);
      } else if (kind === 'detailed') {
        const p = parseDetailedBudget(sheets, (await listLifeGroups()).map((g) => g.name));
        setParsed(p); setYear(p.year ?? new Date().getFullYear() + 1);
      } else {
        setError('This does not look like a year workbook (Expenses + Offering Log sheets) or a detailed budget (Summary + code sheets).');
      }
    } catch (e) {
      setError(errMessage(e, 'Could not read that file.'));
    }
  }

  async function run() {
    if (!parsed) return;
    setBusy(true); setError(null); setLog([]);
    const say = (m: string) => setLog((l) => [...l, m]);
    try {
      if (parsed.kind === 'year') await importYearWorkbook(parsed, year, say);
      else await importDetailedBudget(parsed, year, say);
      setDone(true);
    } catch (e) {
      setError(errMessage(e, 'The import stopped partway. Fix the problem and import again — it replaces what it loaded.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <h1>Import a spreadsheet</h1>
      <div className="card stack-sm">
        <p className="muted">
          Either a year workbook like <em>2026 Ministry Expenses</em> (expenses, budget table, income,
          offering log) or a detailed budget like <em>2027 Chara Detailed Budget</em>. Importing the same
          year again replaces what the last import loaded; anything entered in the app is kept.
        </p>
        <input type="file" accept=".xlsx" aria-label="Spreadsheet" onChange={(e) => e.target.files?.[0] && read(e.target.files[0])} />
      </div>
      {error && <div className="errors">{error}</div>}

      {parsed && (
        <div className="card stack-sm">
          <div className="row-head">
            <h2>{parsed.kind === 'year' ? 'Year workbook' : 'Detailed budget'}</h2>
            <label className="inline">Year <input type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} /></label>
          </div>
          {parsed.kind === 'year' ? <YearPreview p={parsed} /> : <DetailedPreview p={parsed} />}
          <div className="actions">
            <button disabled={busy || done} onClick={run}>{busy ? 'Importing…' : done ? 'Imported' : `Import ${year}`}</button>
            {done && <Link className="button secondary" to="/budget">See the budget</Link>}
          </div>
          {log.length > 0 && <p className="muted small">{log.join(' ')}</p>}
        </div>
      )}
    </div>
  );
}

function YearPreview({ p }: { p: YearWorkbook }) {
  const flagged = p.expenses.filter((e) => e.issues.length);
  return (
    <>
      <ul className="facts">
        <li>{p.categories.length} categories, budget {money(sum(p.categories.map((c) => c.budget)))}</li>
        <li>{p.lifeGroupBudgets.length} life group half-year budgets</li>
        <li>{p.expenses.length} expenses, {money(sum(p.expenses.map((e) => e.amount)))} —{' '}
          {p.expenses.filter((e) => e.requestId).length} were filed in the app and will not be counted twice;{' '}
          {p.expenses.filter((e) => e.lifeGroup).length} matched to a life group</li>
        <li>{p.income.length} other income, {money(sum(p.income.map((i) => i.amount)))}</li>
        <li>{p.offerings.length} offerings from {new Set(p.offerings.map((o) => o.giver)).size} givers,{' '}
          {money(sum(p.offerings.map((o) => o.amount)))}</li>
        {p.priorYearWeeks.length > 0 && <li>{p.priorYearWeeks.length} Sunday totals for the year before</li>}
      </ul>
      {p.offeringCheck.length > 0 && (
        <div className="warnbox">Offering Log totals that do not match the names above them:
          <ul>{p.offeringCheck.map((c) => <li key={c.sunday}>{c.sunday}: sheet says {money(c.sheet)}, names add to {money(c.counted)}</li>)}</ul>
        </div>
      )}
      {(flagged.length > 0 || p.skipped.length > 0) && (
        <div className="warnbox">
          {flagged.length} rows will be imported with a note, {p.skipped.length} skipped:
          <ul>
            {p.skipped.map((s) => <li key={`s${s.row}`}>Row {s.row}: skipped — {s.reason}</li>)}
            {flagged.map((e) => <li key={e.row}>Row {e.row} ({e.payee}): {e.issues.join('; ')}</li>)}
          </ul>
        </div>
      )}
    </>
  );
}

function DetailedPreview({ p }: { p: DetailedBudget }) {
  const lines = new Map<string, number>();
  const codeOf = new Map(p.categories.map((c) => [c.name, `${c.code} ${c.budgetLine ?? ''}`]));
  for (const i of p.items) {
    const k = codeOf.get(i.category) ?? i.category;
    lines.set(k, (lines.get(k) ?? 0) + i.unitCost * i.units);
  }
  return (
    <>
      <ul className="facts">
        <li>{p.categories.length} categories, {p.items.length} items, total {money(sum([...lines.values()]))}</li>
        {[...lines.entries()].sort().map(([k, v]) => <li key={k}>{k}: {money(v)}</li>)}
      </ul>
      {p.issues.length > 0 && <div className="warnbox"><ul>{p.issues.map((i) => <li key={i}>{i}</li>)}</ul></div>}
    </>
  );
}
