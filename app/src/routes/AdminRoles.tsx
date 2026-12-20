import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { errMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  createAccount, listLifeGroups, listPeople, resetPassword, setLeadsGroup, setRole, tempPassword,
  welcomeMessage, type LifeGroup, type Person,
} from '../lib/people';
import { ROLES, ROLE_HINTS, ROLE_LABELS, type Role } from '../lib/roles';
import AccessMatrix from '../components/AccessMatrix.tsx';
import { BudgetAccessCard } from '../components/BudgetAccess.tsx';
import { listGrants } from '../lib/budgetAccess';

const nameOf = (p: Person) => p.fullName ?? p.email;

export default function AdminRoles() {
  const { me, refresh, can } = useAuth();
  // Pastors manage people too, but the finance role stays with finance (the database insists).
  const financeOk = can('manageFinanceRole');
  const [people, setPeople] = useState<Person[] | null>(null);
  const [groups, setGroups] = useState<LifeGroup[]>([]);
  const [viewers, setViewers] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [message, setMessage] = useState<{ title: string; text: string } | null>(null);

  async function load() {
    try {
      const [p, g, v] = await Promise.all([listPeople(), listLifeGroups(), listGrants()]);
      setPeople(p);
      setGroups(g);
      setViewers(new Set(v.map((x) => x.userId)));
    } catch (e) {
      setError(errMessage(e, 'Could not load people.'));
    }
  }
  useEffect(() => { load(); }, []);

  async function run(key: string, fn: () => Promise<void>) {
    setSaving(key);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setSaving(null);
    }
  }

  function toggle(person: Person, role: Role, granted: boolean) {
    if (granted && role === 'finance' &&
        !window.confirm(`Give ${nameOf(person)} finance access? They will be able to pay requests and assign roles.`)) return;
    if (!granted && person.id === me?.id && role === 'finance' &&
        !window.confirm('Remove your own finance access? You will lose this page.')) return;
    run(`${person.id}:${role}`, async () => {
      await setRole(person, role, granted);
      if (person.id === me?.id) await refresh();
    });
  }

  function reset(person: Person) {
    if (!window.confirm(`Give ${nameOf(person)} a new temporary password? Their current one stops working.`)) return;
    const pw = tempPassword();
    run(`${person.id}:reset`, async () => {
      await resetPassword(person, pw);
      setMessage({ title: `New password for ${nameOf(person)}`, text: welcomeMessage(nameOf(person), person.email, pw, true) });
    });
  }

  function lead(person: Person, groupId: string | null) {
    run(`${person.id}:lead`, () => setLeadsGroup(person, groups, groupId));
  }

  const leadsOf = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const g of groups) for (const l of g.leaders) {
      if (l.userId) m.set(l.userId, [...(m.get(l.userId) ?? []), g.name]);
    }
    return m;
  }, [groups]);

  if (!people) return <p className="muted">{error ?? 'Loading…'}</p>;

  const q = filter.trim().toLowerCase();
  const shown = people.filter((p) => !q || p.email.includes(q) || (p.fullName ?? '').toLowerCase().includes(q));
  const waiting = shown.filter((p) => !p.roles.length && !leadsOf.has(p.id) && !viewers.has(p.id));
  const rest = shown.filter((p) => !waiting.includes(p));

  return (
    <div className="stack">
      <div className="row-head">
        <h1>People &amp; roles</h1>
      </div>
      <p className="muted">
        New accounts can see nothing until they are given a role here. Choosing a group under
        <em> Leads life group</em> lets that person see their group's spending, and <em>Budget access</em> below
        shows ministry leads the categories they run. Groups and leader
        names are managed in <Link to="/admin/settings">Admin settings</Link>.
      </p>
      {error && <div className="errors">{error}</div>}

      <label>
        Find someone
        <input value={filter} placeholder="Name or email" onChange={(e) => setFilter(e.target.value)} />
      </label>

      {message && <SendThis {...message} onClose={() => setMessage(null)} />}
      <AddPerson busy={saving !== null} financeOk={financeOk} onCreate={(email, name, roles) => {
        const pw = tempPassword();
        run('new-person', async () => {
          await createAccount(email, name, pw, roles);
          setMessage({ title: `Account created for ${name}`, text: welcomeMessage(name, email.trim().toLowerCase(), pw) });
        });
      }} />

      {waiting.length > 0 && (
        <PeopleTable title={`Waiting for access (${waiting.length})`} highlight
          people={waiting} groups={groups} saving={saving} onToggle={toggle} onReset={reset} onLead={lead} financeOk={financeOk} />
      )}
      <PeopleTable title="Everyone with access" people={rest} groups={groups} saving={saving} onToggle={toggle} onReset={reset} onLead={lead} financeOk={financeOk} />

      <BudgetAccessCard people={people} onChange={load} />

      <AccessMatrix counts={{
        finance: people.filter((p) => p.roles.includes('finance')).length,
        pastor: people.filter((p) => p.roles.includes('pastor')).length,
        leader: people.filter((p) => p.roles.includes('leader')).length,
        submitter: people.filter((p) => p.roles.includes('submitter')).length,
        welcomer: people.filter((p) => p.roles.includes('welcomer')).length,
        lifeGroupLeader: leadsOf.size,
        budgetViewer: viewers.size,
        legacyShared: people.filter((p) => p.legacyShared).length,
      }} />

    </div>
  );
}

/** The temporary password is shown once, here, ready to paste into a text or email. */
function SendThis({ title, text, onClose }: { title: string; text: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="card notice stack-sm" role="status">
      <strong>{title}</strong>
      <p className="muted small">Send this to them now — the password is not shown again.</p>
      <textarea readOnly rows={9} value={text} onFocus={(e) => e.target.select()} />
      <div className="actions">
        <button type="button" onClick={async () => { await navigator.clipboard.writeText(text); setCopied(true); }}>
          {copied ? 'Copied' : 'Copy message'}
        </button>
        <button type="button" className="secondary" onClick={onClose}>Done</button>
      </div>
    </div>
  );
}

function AddPerson({ busy, financeOk, onCreate }: {
  busy: boolean; financeOk: boolean; onCreate: (email: string, name: string, roles: Role[]) => void;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [roles, setRoles] = useState<Role[]>(['submitter']);
  const ok = name.trim().length >= 2 && /^\S+@\S+\.\S+$/.test(email.trim());
  return (
    <form className="card stack-sm" onSubmit={(e) => {
      e.preventDefault();
      if (!ok) return;
      onCreate(email, name.trim(), roles);
      setName(''); setEmail(''); setRoles(['submitter']);
    }}>
      <h2>Add a person</h2>
      <p className="muted small">Creates their account with a temporary password for you to send them.</p>
      <div className="pair">
        <label>Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      </div>
      <fieldset className="role-picks">
        <legend className="field-label">Access</legend>
        {ROLES.map((r) => (
          <label key={r} className="radio" title={ROLE_HINTS[r]}>
            <input type="checkbox" checked={roles.includes(r)} disabled={r === 'finance' && !financeOk}
              onChange={(e) => setRoles((rs) => (e.target.checked ? [...rs, r] : rs.filter((x) => x !== r)))} />
            {ROLE_LABELS[r]}
          </label>
        ))}
      </fieldset>
      <button disabled={busy || !ok}>Create account</button>
    </form>
  );
}

function PeopleTable({ title, people, groups, saving, onToggle, onReset, onLead, financeOk, highlight = false }: {
  financeOk: boolean;
  title: string;
  people: Person[];
  groups: LifeGroup[];
  onLead: (p: Person, groupId: string | null) => void;
  saving: string | null;
  onToggle: (p: Person, r: Role, granted: boolean) => void;
  onReset: (p: Person) => void;
  highlight?: boolean;
}) {
  return (
    <div className={`card scroll${highlight ? ' waiting' : ''}`}>
      <h2>{title}</h2>
      {people.length === 0 ? <p className="muted">Nobody here.</p> : (
        <table className="list people">
          <thead>
            <tr><th>Person</th>{ROLES.map((r) => <th key={r} title={ROLE_HINTS[r]}>{ROLE_LABELS[r]}</th>)}
              <th title="Sees only that group's spending">Leads life group</th></tr>
          </thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.id}>
                <td data-label="">
                  <div className="who">
                    <strong>{nameOf(p)}</strong>
                    {p.fullName && <span className="dim">{p.email}</span>}
                    <span className="dim">
                      Joined {new Date(p.createdAt).toLocaleDateString()}
                      {p.legacyShared && <span className="pill ok">shared login</span>}
                    </span>
                    {!p.legacyShared && (financeOk || !p.roles.includes('finance')) && (
                      <button type="button" className="link small" disabled={saving !== null} onClick={() => onReset(p)}>
                        Reset password
                      </button>
                    )}
                  </div>
                </td>
                {ROLES.map((r) => (
                  <td key={r} data-label={ROLE_LABELS[r]} className="role-cell">
                    <input
                      type="checkbox"
                      aria-label={`${ROLE_LABELS[r]} for ${nameOf(p)}`}
                      checked={p.roles.includes(r)}
                      disabled={saving !== null || (r === 'finance' && !financeOk)}
                      title={r === 'finance' && !financeOk ? 'Only finance can give or remove the finance role' : undefined}
                      onChange={(e) => onToggle(p, r, e.target.checked)}
                    />
                    {saving === `${p.id}:${r}` && <span className="dim">Saving…</span>}
                  </td>
                ))}
                <td data-label="Leads life group">
                  <select value={groups.find((g) => g.leaders.some((l) => l.userId === p.id))?.id ?? ''}
                    disabled={saving !== null} aria-label={`Life group ${nameOf(p)} leads`}
                    onChange={(e) => onLead(p, e.target.value || null)}>
                    <option value="">—</option>
                    {groups.filter((g) => g.active).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
