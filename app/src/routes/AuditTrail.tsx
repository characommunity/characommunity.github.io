import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { errMessage } from '../lib/api';
import { supabase } from '../lib/supabase';

type Change = {
  id: number; at: string; actor_id: string | null; actor_email: string | null; actor_roles: string[] | null;
  table_name: string; op: 'insert' | 'update' | 'delete'; row_key: string | null; changes: Record<string, unknown>;
};
type SignIn = { at: string; email: string | null; action: string; ip: string | null };

const PAGE = 100;

const TABLES: Record<string, string> = {
  requests: 'Request', line_items: 'Receipt line', receipts: 'Receipt file', submitters: 'Payee details',
  profiles: 'Account', user_roles: 'Role', life_groups: 'Life group', life_group_leaders: 'Life group leader',
  categories: 'Category', category_years: 'Category for a year', budget_items: 'Budget line',
  life_group_budgets: 'Life group budget', other_income: 'Other income', historical_expenses: 'Imported expense',
  givers: 'Giver', offerings: 'Offering', offering_week_totals: 'Sunday total',
};
const OPS = { insert: 'Added', update: 'Changed', delete: 'Removed' } as const;
const SIGN_INS: Record<string, string> = {
  login: 'Signed in', logout: 'Signed out', user_signedup: 'Signed up', user_updated_password: 'Changed password',
  user_recovery_requested: 'Asked for a password reset', user_deleted: 'Account deleted', user_invited: 'Invited',
};

const show = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return '—';
  const t = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return t.length > 60 ? `${t.slice(0, 57)}…` : t;
};
// Fields that are just plumbing on an added/removed row.
const QUIET = new Set(['id', 'created_at', 'updated_at', 'created_by', 'entered_by', 'granted_by', 'granted_at', 'request_id', 'line_item_id']);

function Details({ c }: { c: Change }) {
  if (c.op === 'update') {
    return <>{Object.entries(c.changes).map(([k, v]) => {
      const [before, after] = v as [unknown, unknown];
      return <div key={k}><span className="dim">{k}:</span> {show(before)} → <strong>{show(after)}</strong></div>;
    })}</>;
  }
  const fields = Object.entries(c.changes).filter(([k, v]) => !QUIET.has(k) && v !== null && v !== '' && !(Array.isArray(v) && !v.length));
  return <>{fields.slice(0, 5).map(([k, v]) => <div key={k}><span className="dim">{k}:</span> {show(v)}</div>)}
    {fields.length > 5 && <div className="dim">and {fields.length - 5} more</div>}</>;
}

/**
 * Everything that changed in the database, recorded by the database itself —
 * so it includes anything done around the app — plus sign-ins. Finance only;
 * nobody can edit or delete entries.
 */
export default function AuditTrail() {
  const [tab, setTab] = useState<'changes' | 'signins'>('changes');
  const [rows, setRows] = useState<Change[]>([]);
  const [more, setMore] = useState(true);
  const [signIns, setSignIns] = useState<SignIn[] | null>(null);
  const [who, setWho] = useState('');
  const [table, setTable] = useState('');
  const [op, setOp] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function load(from: number) {
    let q = supabase.from('change_log')
      .select('id, at, actor_id, actor_email, actor_roles, table_name, op, row_key, changes')
      .order('id', { ascending: false }).range(from, from + PAGE - 1);
    if (table) q = q.eq('table_name', table);
    if (op) q = q.eq('op', op);
    if (who === '(database)') q = q.is('actor_id', null);
    else if (who.trim()) q = q.ilike('actor_email', `%${who.trim().replace(/[%_,()]/g, '')}%`);
    const { data, error: err } = await q;
    if (err) throw err;
    setRows((rs) => (from ? [...rs, ...(data as Change[])] : (data as Change[])));
    setMore((data ?? []).length === PAGE);
  }

  useEffect(() => { load(0).catch((e) => setError(errMessage(e))); }, [table, op, who]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (tab !== 'signins' || signIns) return;
    supabase.rpc('sign_in_history', { max_rows: 500 }).then(({ data, error: err }) => {
      if (err) setError(errMessage(err)); else setSignIns(data as SignIn[]);
    });
  }, [tab, signIns]);

  return (
    <div className="stack">
      <h1>Audit trail</h1>
      <p className="muted">
        Every change to the data, recorded by the database itself — including anything done outside the app —
        and every sign-in. Nobody, finance included, can edit or delete these entries.
      </p>
      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'changes'} className={`tab${tab === 'changes' ? ' on' : ''}`} onClick={() => setTab('changes')}>Changes</button>
        <button type="button" role="tab" aria-selected={tab === 'signins'} className={`tab${tab === 'signins' ? ' on' : ''}`} onClick={() => setTab('signins')}>Sign-ins</button>
      </div>
      {error && <div className="errors">{error}</div>}

      {tab === 'changes' ? (
        <>
          <div className="filters">
            <input value={who} placeholder="Person's email, or (database)" aria-label="Who" onChange={(e) => setWho(e.target.value)} />
            <select value={table} aria-label="Kind of record" onChange={(e) => setTable(e.target.value)}>
              <option value="">Every kind of record</option>
              {Object.entries(TABLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <select value={op} aria-label="Action" onChange={(e) => setOp(e.target.value)}>
              <option value="">Added, changed or removed</option>
              {Object.entries(OPS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <div className="card scroll">
            <table className="list audit">
              <thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td data-label="When">{new Date(c.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })}</td>
                    <td data-label="Who">
                      {c.actor_id ? (c.actor_email ?? c.actor_id) : <span className="faint">Database (SQL or import)</span>}
                      {c.actor_roles?.length ? <div className="dim">{c.actor_roles.join(', ')}</div> : null}
                    </td>
                    <td data-label="What">
                      {OPS[c.op]} {(TABLES[c.table_name] ?? c.table_name).toLowerCase()}
                      {c.table_name === 'requests' && c.op !== 'delete' && c.row_key && (
                        <div><Link to={`/admin/${c.row_key}`}>Open request</Link></div>
                      )}
                    </td>
                    <td data-label="Details" className="audit-details"><Details c={c} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 && <p className="muted">Nothing matches.</p>}
            {more && rows.length > 0 && (
              <button type="button" className="secondary" onClick={() => load(rows.length).catch((e) => setError(errMessage(e)))}>Load older</button>
            )}
          </div>
        </>
      ) : (
        <div className="card scroll">
          {signIns === null ? <p className="muted">Loading…</p> : signIns.length === 0 ? (
            <p className="muted">No sign-in events recorded.</p>
          ) : (
            <table className="list">
              <thead><tr><th>When</th><th>Account</th><th>What</th><th>From</th></tr></thead>
              <tbody>
                {signIns.map((s, i) => (
                  <tr key={i}>
                    <td data-label="When">{new Date(s.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })}</td>
                    <td data-label="Account">{s.email ?? '—'}</td>
                    <td data-label="What">{SIGN_INS[s.action] ?? s.action}</td>
                    <td data-label="From" className="dim">{s.ip ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
