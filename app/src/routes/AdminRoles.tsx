import { useEffect, useMemo, useState } from 'react';
import { errMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  addLeader, createAccount, createLifeGroup, linkLeader, listLifeGroups, listPeople, removeLeader,
  resetPassword, setLifeGroupActive, setRole, tempPassword, welcomeMessage, type LifeGroup, type Person,
} from '../lib/people';
import { ROLES, ROLE_HINTS, ROLE_LABELS, type Role } from '../lib/roles';

const nameOf = (p: Person) => p.fullName ?? p.email;

export default function AdminRoles() {
  const { me, refresh } = useAuth();
  const [people, setPeople] = useState<Person[] | null>(null);
  const [groups, setGroups] = useState<LifeGroup[]>([]);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [message, setMessage] = useState<{ title: string; text: string } | null>(null);

  async function load() {
    try {
      const [p, g] = await Promise.all([listPeople(), listLifeGroups()]);
      setPeople(p);
      setGroups(g);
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
  const waiting = shown.filter((p) => !p.roles.length && !leadsOf.has(p.id));
  const rest = shown.filter((p) => !waiting.includes(p));

  return (
    <div className="stack">
      <div className="row-head">
        <h1>People &amp; roles</h1>
      </div>
      <p className="muted">
        New accounts can see nothing until they are given a role here. Life group leaders
        are set under <a href="#life-groups">Life groups</a> below.
      </p>
      {error && <div className="errors">{error}</div>}

      <label>
        Find someone
        <input value={filter} placeholder="Name or email" onChange={(e) => setFilter(e.target.value)} />
      </label>

      {message && <SendThis {...message} onClose={() => setMessage(null)} />}
      <AddPerson busy={saving !== null} onCreate={(email, name, roles) => {
        const pw = tempPassword();
        run('new-person', async () => {
          await createAccount(email, name, pw, roles);
          setMessage({ title: `Account created for ${name}`, text: welcomeMessage(name, email.trim().toLowerCase(), pw) });
        });
      }} />

      {waiting.length > 0 && (
        <PeopleTable title={`Waiting for access (${waiting.length})`} highlight
          people={waiting} leadsOf={leadsOf} saving={saving} onToggle={toggle} onReset={reset} />
      )}
      <PeopleTable title="Everyone with access" people={rest} leadsOf={leadsOf} saving={saving} onToggle={toggle} onReset={reset} />

      <LifeGroups groups={groups} people={people} saving={saving} run={run} />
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

function AddPerson({ busy, onCreate }: { busy: boolean; onCreate: (email: string, name: string, roles: Role[]) => void }) {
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
            <input type="checkbox" checked={roles.includes(r)}
              onChange={(e) => setRoles((rs) => (e.target.checked ? [...rs, r] : rs.filter((x) => x !== r)))} />
            {ROLE_LABELS[r]}
          </label>
        ))}
      </fieldset>
      <button disabled={busy || !ok}>Create account</button>
    </form>
  );
}

function PeopleTable({ title, people, leadsOf, saving, onToggle, onReset, highlight = false }: {
  title: string;
  people: Person[];
  leadsOf: Map<string, string[]>;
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
            <tr><th>Person</th>{ROLES.map((r) => <th key={r} title={ROLE_HINTS[r]}>{ROLE_LABELS[r]}</th>)}</tr>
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
                    {leadsOf.has(p.id) && <span className="dim">Leads {leadsOf.get(p.id)!.join(', ')}</span>}
                    {!p.legacyShared && (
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
                      disabled={saving !== null}
                      onChange={(e) => onToggle(p, r, e.target.checked)}
                    />
                    {saving === `${p.id}:${r}` && <span className="dim">Saving…</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function LifeGroups({ groups, people, saving, run }: {
  groups: LifeGroup[];
  people: Person[];
  saving: string | null;
  run: (key: string, fn: () => Promise<void>) => void;
}) {
  const [newGroup, setNewGroup] = useState('');
  const [drafts, setDrafts] = useState<Record<string, { name: string; userId: string }>>({});
  const draft = (id: string) => drafts[id] ?? { name: '', userId: '' };
  const setDraft = (id: string, next: Partial<{ name: string; userId: string }>) =>
    setDrafts((d) => ({ ...d, [id]: { ...draft(id), ...next } }));

  // Picking an account fills in the name, so the common case is one choice.
  function pickAccount(groupId: string, userId: string) {
    const p = people.find((x) => x.id === userId);
    setDraft(groupId, { userId, ...(p && !draft(groupId).name ? { name: nameOf(p) } : {}) });
  }

  const busy = saving !== null;

  return (
    <div className="card stack-sm" id="life-groups">
      <h2>Life groups</h2>
      <p className="muted">
        Leaders show up as choices when someone files a Life Groups receipt. A leader linked
        to an account can see their group's spending, and nothing else.
      </p>

      {groups.map((g) => (
        <div key={g.id} className={`group${g.active ? '' : ' closed'}`}>
          <div className="row-head">
            <strong>{g.name}</strong>
            <button type="button" className="link" disabled={busy}
              onClick={() => run(`group:${g.id}`, () => setLifeGroupActive(g, !g.active))}>
              {g.active ? 'Close group' : 'Reopen group'}
            </button>
          </div>
          <ul className="leaders">
            {g.leaders.map((l) => (
              <li key={l.id}>
                <span>{l.displayName}</span>
                <select value={l.userId ?? ''} disabled={busy} aria-label={`Account for ${l.displayName}`}
                  onChange={(e) => run(`leader:${l.id}`, () => linkLeader(g, l, e.target.value || null))}>
                  <option value="">No account linked</option>
                  {people.map((p) => <option key={p.id} value={p.id}>{nameOf(p)}</option>)}
                </select>
                <button type="button" className="link" disabled={busy}
                  onClick={() => run(`leader:${l.id}`, () => removeLeader(g, l))}>Remove</button>
              </li>
            ))}
          </ul>
          <form className="add-leader" onSubmit={(e) => {
            e.preventDefault();
            const d = draft(g.id);
            if (d.name.trim().length < 2) return;
            run(`group:${g.id}`, async () => {
              await addLeader(g, d.name, d.userId || null);
              setDraft(g.id, { name: '', userId: '' });
            });
          }}>
            <select value={draft(g.id).userId} disabled={busy} aria-label={`Account for new leader of ${g.name}`}
              onChange={(e) => pickAccount(g.id, e.target.value)}>
              <option value="">No account yet</option>
              {people.map((p) => <option key={p.id} value={p.id}>{nameOf(p)}</option>)}
            </select>
            <input value={draft(g.id).name} placeholder="Leader's name" aria-label={`New leader of ${g.name}`}
              onChange={(e) => setDraft(g.id, { name: e.target.value })} />
            <button className="secondary" disabled={busy || draft(g.id).name.trim().length < 2}>Add leader</button>
          </form>
        </div>
      ))}

      <form className="add-leader" onSubmit={(e) => {
        e.preventDefault();
        if (newGroup.trim().length < 2) return;
        run('group:new', async () => { await createLifeGroup(newGroup); setNewGroup(''); });
      }}>
        <input value={newGroup} placeholder="New group, e.g. Samm/Sarah" aria-label="New life group name"
          onChange={(e) => setNewGroup(e.target.value)} />
        <button disabled={busy || newGroup.trim().length < 2}>Add group</button>
      </form>
    </div>
  );
}
