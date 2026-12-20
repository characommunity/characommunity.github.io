import { useEffect, useState } from 'react';
import { listCategories, type SavedItem, type SavedRequest } from '../lib/api.ts';
import { LIFE_GROUPS, type Category } from '../lib/types.ts';
import { listLifeGroups, type LifeGroup } from '../lib/people.ts';
import LifeGroupPicker, { pickOf } from './LifeGroupPicker.tsx';

const money = (n: number) => `$${n.toFixed(2)}`;
const day = (d: string) => new Date(`${d}T12:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/**
 * What's on the request, at a glance, with a quick way to fix it without
 * leaving the review session: who's paid, and each receipt's category, life
 * group, description, store, amount and date. Nothing saves until Save.
 */
export default function QuickEdit({ req, busy, onSave }: {
  req: SavedRequest; busy: boolean; onSave: (next: SavedRequest) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(req);
  const [categories, setCategories] = useState<Category[]>([]);
  const [groups, setGroups] = useState<LifeGroup[]>([]);

  useEffect(() => {
    listCategories().then(setCategories).catch(() => {});
    listLifeGroups().then(setGroups).catch(() => {});
  }, []);
  // A new request (or a fresh copy after saving) resets the editor.
  useEffect(() => { setDraft(req); setEditing(false); }, [req]);

  const groupName = (id: string | null) => groups.find((g) => g.id === id)?.name;
  const patch = (id: string, next: Partial<SavedItem>) =>
    setDraft({ ...draft, line_items: draft.line_items.map((x) => (x.id === id ? { ...x, ...next } : x)) });
  const changed = JSON.stringify(draft) !== JSON.stringify(req);

  if (!editing) {
    return (
      <div className="card stack-sm quick-edit">
        <div className="card-head">
          <div>
            <h2>Check the details</h2>
            <p className="muted small">Paid to <strong>{req.payee_name}</strong>{req.payee_address ? ` · ${req.payee_address}` : ''}</p>
          </div>
          <button type="button" className="secondary" disabled={busy} onClick={() => setEditing(true)}>Edit</button>
        </div>
        <ul className="qe-list">
          {req.line_items.map((it) => (
            <li key={it.id}>
              <div>
                <strong>{it.description || <span className="warn-text">No description</span>}</strong>
                <span className="dim">{[it.vendor, day(it.spend_date)].filter(Boolean).join(' · ')}</span>
              </div>
              <div className="qe-tags">
                {it.item_category ? <span className="pill">{it.item_category}</span> : <span className="pill warn">needs category</span>}
                {it.item_category === LIFE_GROUPS && (
                  <span className="pill">{groupName(it.life_group_id) ?? 'Shared / no group'}</span>
                )}
              </div>
              <strong className="num">{money(Number(it.amount))}</strong>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <form className="card stack-sm quick-edit editing" onSubmit={(e) => { e.preventDefault(); onSave(draft); }}>
      <div className="card-head">
        <div>
          <h2>Edit this request</h2>
          <p className="muted small">Fix anything that isn't right, then save. If the form was already made, make it again after saving.</p>
        </div>
      </div>
      <div className="pair">
        <label>Paid to
          <input value={draft.payee_name} onChange={(e) => setDraft({ ...draft, payee_name: e.target.value })} required />
        </label>
        <label>Address <span className="optional">optional</span>
          <input value={draft.payee_address ?? ''} onChange={(e) => setDraft({ ...draft, payee_address: e.target.value })} />
        </label>
      </div>

      {draft.line_items.map((it, n) => (
        <fieldset key={it.id} className="qe-item">
          <legend>Receipt {n + 1}</legend>
          <div className="qe-grid">
            <label>Category
              <select value={it.item_category ?? ''} onChange={(e) => {
                const name = e.target.value || null;
                const code = categories.find((c) => c.name === name)?.code ?? it.code;
                patch(it.id, { item_category: name, code, life_group_id: name === LIFE_GROUPS ? it.life_group_id : null });
              }}>
                <option value="">— pick one —</option>
                {categories.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
              </select>
            </label>
            <label>Amount
              <input type="number" step="0.01" min="0" inputMode="decimal" value={it.amount}
                onChange={(e) => patch(it.id, { amount: Number(e.target.value) })} />
            </label>
            <label>Date
              <input type="date" value={it.spend_date} onChange={(e) => patch(it.id, { spend_date: e.target.value })} />
            </label>
            <label>Description <span className="optional">{it.description.length}/40</span>
              <input value={it.description} maxLength={40} onChange={(e) => patch(it.id, { description: e.target.value })} />
            </label>
            <label>Store
              <input value={it.vendor ?? ''} onChange={(e) => patch(it.id, { vendor: e.target.value })} />
            </label>
          </div>
          {it.item_category === LIFE_GROUPS && (
            <LifeGroupPicker value={pickOf(it.life_group_id)} groups={groups}
              onChange={(v) => patch(it.id, { life_group_id: v === 'other' ? null : v })} />
          )}
        </fieldset>
      ))}

      <div className="actions">
        <button type="submit" disabled={busy || !changed}>Save changes</button>
        <button type="button" className="link" disabled={busy} onClick={() => { setDraft(req); setEditing(false); }}>Cancel</button>
      </div>
    </form>
  );
}
