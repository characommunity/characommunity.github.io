import { useEffect, useMemo, useState } from 'react';
import { errMessage } from '../lib/api';
import { budgetYears, listCategoryYears, type CategoryYear } from '../lib/budget';
import { grantCategories, listGrants, revokeCategory, type BudgetGrant } from '../lib/budgetAccess';
import type { Person } from '../lib/people';

const nameOf = (p: Person) => p.fullName ?? p.email;

/**
 * People & roles → Budget access. Give someone view access to one or more
 * categories; it covers every year each category has a budget. They then get
 * "My budgets" with just those.
 */
export function BudgetAccessCard({ people, onChange }: { people: Person[]; onChange?: () => void }) {
  const [grants, setGrants] = useState<BudgetGrant[] | null>(null);
  const [latest, setLatest] = useState<{ year: number; cats: CategoryYear[] } | null>(null);
  const [older, setOlder] = useState<string[]>([]);
  const [who, setWho] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try { setGrants(await listGrants()); } catch (e) { setError(errMessage(e)); }
  }
  useEffect(() => {
    load();
    // Group by the newest year's budget lines; names only used in earlier years go last.
    (async () => {
      const ys = await budgetYears();
      const y = ys[0];
      const cats = y ? await listCategoryYears(y) : [];
      setLatest(y ? { year: y, cats } : null);
      const now = new Set(cats.map((c) => c.category));
      const seen = new Set<string>();
      for (const yy of ys.slice(1)) for (const c of await listCategoryYears(yy)) if (!now.has(c.category)) seen.add(c.category);
      setOlder([...seen].sort());
    })().catch(() => {});
  }, []);

  const byPerson = useMemo(() => {
    const m = new Map<string, BudgetGrant[]>();
    for (const g of grants ?? []) m.set(g.userId, [...(m.get(g.userId) ?? []), g]);
    return m;
  }, [grants]);
  const person = people.find((p) => p.id === who);
  const already = new Set((byPerson.get(who) ?? []).map((g) => g.category));
  const lines = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const c of latest?.cats ?? []) m.set(c.budget_line ?? '', [...(m.get(c.budget_line ?? '') ?? []), c.category]);
    const out = [...m.entries()];
    if (older.length) out.push([`Earlier years only`, older]);
    return out;
  }, [latest, older]);

  async function act(fn: () => Promise<void>) {
    setBusy(true); setError(null);
    try { await fn(); await load(); onChange?.(); } catch (e) { setError(errMessage(e)); } finally { setBusy(false); }
  }

  const toggle = (c: string) => setPicked((s) => { const n = new Set(s); n.has(c) ? n.delete(c) : n.add(c); return n; });

  return (
    <div className="card stack-sm">
      <div>
        <h2>Budget access</h2>
        <p className="muted small">
          Let a ministry lead see the budget and spending for the categories they run — as many as they lead.
          Access covers every year the category has a budget. They see only those, under <em>My budgets</em>,
          and nothing else unless they also have a role.
        </p>
      </div>
      {error && <div className="errors">{error}</div>}

      {grants === null ? <p className="muted">Loading…</p> : byPerson.size === 0 ? (
        <p className="muted small">Nobody has budget access yet.</p>
      ) : (
        <ul className="access-list">
          {[...byPerson.entries()].map(([uid, gs]) => {
            const p = people.find((x) => x.id === uid);
            return (
              <li key={uid}>
                <div className="who">
                  <strong>{p ? nameOf(p) : 'Unknown account'}</strong>
                  {p?.fullName && <span className="dim">{p.email}</span>}
                </div>
                <ul className="chips">
                  {gs.sort((a, b) => a.category.localeCompare(b.category)).map((g) => (
                    <li key={g.category} className="chip">
                      {g.category}
                      <button type="button" className="chip-x" disabled={busy} aria-label={`Remove ${g.category} from ${p ? nameOf(p) : 'this person'}`}
                        onClick={() => act(() => revokeCategory(g, p?.email ?? uid))}>×</button>
                    </li>
                  ))}
                </ul>
                <button type="button" className="link small" onClick={() => {
                  setWho(uid); setPicked(new Set());
                  document.getElementById('give-access')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }}>Add more</button>
              </li>
            );
          })}
        </ul>
      )}

      <form id="give-access" className="formwell" onSubmit={(e) => {
        e.preventDefault();
        if (!person || !picked.size) return;
        act(async () => { await grantCategories(person.id, [...picked], person.email); setPicked(new Set()); });
      }}>
        <span className="formwell-title">Give access</span>
        <label>Person
          <select value={who} onChange={(e) => { setWho(e.target.value); setPicked(new Set()); }}>
            <option value="">Choose someone…</option>
            {people.filter((p) => !p.legacyShared).map((p) => <option key={p.id} value={p.id}>{nameOf(p)}{p.fullName ? ` (${p.email})` : ''}</option>)}
          </select>
        </label>
        {lines.length === 0 ? <p className="muted small">No categories yet. Set them up under Budget setup first.</p> : (
          <fieldset className="cat-picks" disabled={!person}>
            <legend className="field-label">Categories {person ? `${nameOf(person)} can see` : ''}{latest ? ` (grouped as in ${latest.year})` : ''}</legend>
            {lines.map(([line, cs]) => (
              <div key={line} className="cat-pick-group">
                {line && (
                  <button type="button" className="link small" onClick={() => setPicked((s) => {
                    const n = new Set(s); const open = cs.filter((c) => !already.has(c));
                    const all = open.every((c) => n.has(c));
                    for (const c of open) all ? n.delete(c) : n.add(c);
                    return n;
                  })}>{line}</button>
                )}
                {cs.map((c) => (
                  <label key={c} className={`pick${already.has(c) ? ' has' : ''}${picked.has(c) ? ' on' : ''}`}>
                    <input type="checkbox" checked={already.has(c) || picked.has(c)}
                      disabled={already.has(c)} onChange={() => toggle(c)} />
                    {c}
                  </label>
                ))}
              </div>
            ))}
          </fieldset>
        )}
        <div className="actions">
          <button disabled={busy || !person || !picked.size}>
            {picked.size > 1 ? `Give access to ${picked.size} categories` : 'Give access'}
          </button>
          {picked.size > 0 && <button type="button" className="secondary" onClick={() => setPicked(new Set())}>Clear</button>}
        </div>
      </form>
    </div>
  );
}

/** Budget setup: who can see one category (in every year), with add and remove for those who manage people. */
export function CategoryViewers({ category, grants, people, canEdit, onChange }: {
  category: string; grants: BudgetGrant[]; people: Person[]; canEdit: boolean; onChange: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const here = grants.filter((g) => g.category === category);
  const label = (uid: string) => { const p = people.find((x) => x.id === uid); return p ? nameOf(p) : 'Someone'; };
  const emailOf = (uid: string) => people.find((x) => x.id === uid)?.email ?? uid;

  async function act(fn: () => Promise<void>) {
    setBusy(true); setError(null);
    try { await fn(); onChange(); } catch (e) { setError(errMessage(e)); } finally { setBusy(false); }
  }

  return (
    <div className="viewers">
      <span className="field-label">Who else can see this category (every year)</span>
      <div className="viewers-row">
        {here.length === 0 && <span className="dim">Only budget roles.</span>}
        <ul className="chips">
          {here.map((g) => (
            <li key={g.userId} className="chip">{label(g.userId)}
              {canEdit && <button type="button" className="chip-x" disabled={busy} aria-label={`Remove ${label(g.userId)}`}
                onClick={() => act(() => revokeCategory(g, emailOf(g.userId)))}>×</button>}
            </li>
          ))}
        </ul>
        {canEdit && (
          <select value="" aria-label={`Give someone access to ${category}`} disabled={busy}
            onChange={(e) => { const uid = e.target.value; if (uid) act(() => grantCategories(uid, [category], emailOf(uid))); }}>
            <option value="">+ Add a person</option>
            {people.filter((p) => !p.legacyShared && !here.some((g) => g.userId === p.id))
              .map((p) => <option key={p.id} value={p.id}>{nameOf(p)}</option>)}
          </select>
        )}
      </div>
      {error && <p className="error small">{error}</p>}
    </div>
  );
}
