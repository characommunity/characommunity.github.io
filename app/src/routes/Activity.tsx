import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { errMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';

type Entry = { id: number; actor: string; action: string; request_id: string | null; payload: Record<string, unknown> | null; at: string };

const PAGE = 100;

/** What each logged action means, in words. Unknown actions show as logged. */
const ACTIONS: Record<string, string> = {
  'request.submitted': 'filed a request',
  'request.edited': 'edited their request',
  'request.admin_edited': 'edited a request',
  'request.pastor_signed': 'approved and signed a request',
  'request.reviewed': 'generated the form (reviewed)',
  'request.paid': 'marked a request paid',
  'request.rejected': 'turned down a request',
  'request.requested': 'moved a request back to requested',
  'request.sent_back': 'sent a request back for changes',
  'role.granted': 'gave a role',
  'role.revoked': 'removed a role',
  'account.created': 'created an account',
  'account.password_reset': 'reset a password',
  'life_group.created': 'added a life group',
  'life_group.closed': 'closed a life group',
  'life_group.reopened': 'reopened a life group',
  'life_group.leader_added': 'added a life group leader',
  'life_group.leader_removed': 'removed a life group leader',
  'life_group.leader_linked': 'changed who leads a life group',
  'budget.copied': 'started a budget year',
  'import.workbooks': 'loaded spreadsheet history',
  'backup.downloaded': 'downloaded a full backup',
};

/** The useful part of the payload, briefly. */
function detail(e: Entry): string {
  const p = e.payload ?? {};
  const bits = [p.role && `${p.role}`, p.user && `${p.user}`, p.email && `${p.email}`, p.group && `${p.group}`,
    p.leader && `${p.leader}`, p.name && `${p.name}`, p.reason && `“${p.reason}”`,
    p.from && p.to && `${p.from} → ${p.to}`].filter(Boolean);
  return bits.join(' · ');
}

/** Everything people have done in the app, newest first. Finance and pastors only. */
export default function Activity() {
  const { can } = useAuth();
  const [rows, setRows] = useState<Entry[]>([]);
  const [more, setMore] = useState(true);
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function load(from: number) {
    const { data, error: err } = await supabase.from('audit_log')
      .select('id, actor, action, request_id, payload, at')
      .order('at', { ascending: false }).range(from, from + PAGE - 1);
    if (err) throw err;
    setRows((rs) => (from ? [...rs, ...(data as Entry[])] : (data as Entry[])));
    setMore((data ?? []).length === PAGE);
  }
  useEffect(() => { load(0).catch((e) => setError(errMessage(e))); }, []);

  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = rows.filter((r) => {
    const hay = `${r.actor} ${ACTIONS[r.action] ?? r.action} ${detail(r)}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });

  return (
    <div className="stack">
      <h1>Activity</h1>
      <p className="muted">Who did what, and when. Entries cannot be edited or deleted.</p>
      {error && <div className="errors">{error}</div>}
      <input value={q} placeholder="Filter by person or action" aria-label="Filter" onChange={(e) => setQ(e.target.value)} />
      <div className="card scroll">
        <table className="list">
          <thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th><th /></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td data-label="When">{new Date(r.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</td>
                <td data-label="Who">{r.actor}</td>
                <td data-label="What">{ACTIONS[r.action] ?? r.action}</td>
                <td data-label="Details" className="dim">{detail(r)}</td>
                <td data-label="">
                  {r.request_id && (
                    <Link to={can('useFinanceQueue') ? `/admin/${r.request_id}` : `/request/${r.request_id}`}>Request</Link>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {more && <button type="button" className="secondary" onClick={() => load(rows.length).catch((e) => setError(errMessage(e)))}>Load older</button>}
      </div>
    </div>
  );
}
