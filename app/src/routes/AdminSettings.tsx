import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { errMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  addLeader, createLifeGroup, listLifeGroups, removeLeader, setLifeGroupActive, type LifeGroup,
} from '../lib/people';
import BudgetYearCard from '../components/BudgetYearCard.tsx';

/**
 * Settings finance looks after: when each budget year starts, and the life
 * groups and their leaders' names, which are what people choose from when they file a Life Groups
 * receipt. Who may *see* a group's spending is set on People & roles.
 */
export default function AdminSettings() {
  const { can } = useAuth();
  const [groups, setGroups] = useState<LifeGroup[] | null>(null);
  const [newGroup, setNewGroup] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => listLifeGroups().then(setGroups).catch((e) => setError(errMessage(e)));
  useEffect(() => { load(); }, []);

  async function run(fn: () => Promise<void>) {
    setBusy(true); setError(null);
    try { await fn(); await load(); } catch (e) { setError(errMessage(e)); } finally { setBusy(false); }
  }

  return (
    <div className="stack">
      <h1>Admin settings</h1>
      {error && <div className="errors">{error}</div>}

      <BudgetYearCard />

      <div className="card stack-sm">
        <h2>Life groups</h2>
        <p className="muted">
          When someone files a Life Groups receipt they pick their group by these leaders' names.
          Closed groups stop appearing there but keep their history.
          {can('manageRoles') && <> To let a leader see their group's spending, use <Link to="/admin/roles">People &amp; roles</Link>.</>}
        </p>

        {groups === null ? <p className="muted">Loading…</p> : groups.map((g) => (
          <div key={g.id} className={`group${g.active ? '' : ' closed'}`}>
            <div className="row-head">
              <strong>{g.name}</strong>
              <button type="button" className="link" disabled={busy}
                onClick={() => run(() => setLifeGroupActive(g, !g.active))}>
                {g.active ? 'Close group' : 'Reopen group'}
              </button>
            </div>
            <ul className="leader-chips">
              {g.leaders.map((l) => (
                <li key={l.id}>
                  {l.displayName}
                  <button type="button" className="link" disabled={busy} aria-label={`Remove ${l.displayName}`}
                    onClick={() => window.confirm(`Remove ${l.displayName} as a leader of ${g.name}?`) && run(() => removeLeader(g, l))}>×</button>
                </li>
              ))}
              {g.leaders.length === 0 && <li className="faint">No leaders yet</li>}
            </ul>
            <form className="add-row" onSubmit={(e) => {
              e.preventDefault();
              const name = (drafts[g.id] ?? '').trim();
              if (name.length < 2) return;
              run(async () => { await addLeader(g, name, null); setDrafts((d) => ({ ...d, [g.id]: '' })); });
            }}>
              <input value={drafts[g.id] ?? ''} placeholder="Leader's name" aria-label={`New leader of ${g.name}`}
                onChange={(e) => setDrafts((d) => ({ ...d, [g.id]: e.target.value }))} />
              <button className="secondary" disabled={busy || (drafts[g.id] ?? '').trim().length < 2}>Add leader</button>
            </form>
          </div>
        ))}

        <form className="add-row" onSubmit={(e) => {
          e.preventDefault();
          if (newGroup.trim().length < 2) return;
          run(async () => { await createLifeGroup(newGroup); setNewGroup(''); });
        }}>
          <input value={newGroup} placeholder="New group, e.g. Samm/Sarah" aria-label="New life group name"
            onChange={(e) => setNewGroup(e.target.value)} />
          <button disabled={busy || newGroup.trim().length < 2}>Add group</button>
        </form>
      </div>
    </div>
  );
}
