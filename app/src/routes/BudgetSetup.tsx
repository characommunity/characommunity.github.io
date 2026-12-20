import { useCallback, useEffect, useMemo, useState } from 'react';
import { errMessage } from '../lib/api';
import {
  addBudgetItem, allCategoryNames, budgetYears, copyYear, deleteBudgetItem, listBudgetItems, listCategoryYears,
  listLifeGroupBudgets, removeCategoryYear, saveCategoryYear, setLifeGroupBudget, updateBudgetItem,
  type BudgetItem, type CategoryYear,
} from '../lib/budget';
import { listLifeGroups, type LifeGroup } from '../lib/people';
import { money } from '../lib/offerings';
import { LIFE_GROUPS } from '../lib/types';
import { useAuth } from '../lib/auth';
import { copyGrants, listGrants, type BudgetGrant } from '../lib/budgetAccess';
import { listPeople, type Person } from '../lib/people';
import { CategoryViewers } from '../components/BudgetAccess.tsx';
import { dollars } from '../components/BudgetUI.tsx';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Finance sets each year's budget: which categories exist and their codes,
 * the planned lines under each, and the life groups' half-year amounts.
 * Every field saves when you leave it.
 */
export default function BudgetSetup() {
  const { can } = useAuth();
  const managesPeople = can('manageRoles');
  const [grants, setGrants] = useState<BudgetGrant[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const next = new Date().getFullYear() + 1;
  const [years, setYears] = useState<number[]>([]);
  const [year, setYear] = useState(next - 1);
  const [cats, setCats] = useState<CategoryYear[] | null>(null);
  const [items, setItems] = useState<BudgetItem[]>([]);
  const [groups, setGroups] = useState<LifeGroup[]>([]);
  const [lg, setLg] = useState<{ half: 1 | 2; life_group_id: string; amount: number }[]>([]);
  const [names, setNames] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [c, i, l, ys] = await Promise.all([listCategoryYears(year), listBudgetItems(year), listLifeGroupBudgets(year), budgetYears()]);
      setCats(c); setItems(i); setLg(l); setYears(ys);
      listGrants({ year }).then(setGrants).catch(() => setGrants([]));
    } catch (e) {
      setError(errMessage(e));
    }
  }, [year]);

  useEffect(() => { setCats(null); load(); }, [load]);
  useEffect(() => {
    listLifeGroups().then(setGroups).catch(() => {});
    allCategoryNames().then(setNames).catch(() => {});
    if (managesPeople) listPeople().then(setPeople).catch(() => {});
  }, [managesPeople]);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true); setError(null);
    try { await fn(); await load(); } catch (e) { setError(errMessage(e)); } finally { setBusy(false); }
  }

  // Budget access carries over with the categories, for those who may grant it.
  async function startFrom(from: number, withAmounts: boolean) {
    await copyYear(from, year, withAmounts);
    if (managesPeople) await copyGrants(from, year, new Set((await listCategoryYears(from)).map((c) => c.category)));
  }

  const totalOf = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) m.set(i.category, (m.get(i.category) ?? 0) + i.total);
    return m;
  }, [items]);
  const grand = [...totalOf.values()].reduce((s, v) => s + v, 0);
  const choices = [...new Set([...years, year, next])].sort((a, b) => b - a);
  const source = years.filter((y) => y < year)[0] ?? years.find((y) => y !== year);

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Budget setup</h1>
          <p className="muted">Categories, what each plans to spend, and life group allowances. Every field saves when you leave it.</p>
        </div>
        <div className="seg" role="tablist" aria-label="Year">
          {choices.map((y) => (
            <button key={y} type="button" role="tab" aria-selected={y === year} className={y === year ? 'on' : ''}
              onClick={() => setYear(y)}>{y}{years.includes(y) ? '' : ' · new'}</button>
          ))}
        </div>
      </div>
      {cats && cats.length > 0 && (
        <div className="kpis">
          <div className="card kpi"><span className="kpi-label">Planned for {year}</span><strong className="kpi-value">{dollars(grand)}</strong>
            <span className="kpi-sub">{items.length} planned line{items.length === 1 ? '' : 's'}</span></div>
          <div className="card kpi"><span className="kpi-label">Categories</span><strong className="kpi-value">{cats.length}</strong>
            <span className="kpi-sub">{cats.filter((c) => !totalOf.get(c.category)).length} with nothing planned yet</span></div>
          <div className="card kpi"><span className="kpi-label">Life groups</span><strong className="kpi-value">{dollars(lg.reduce((s, r) => s + r.amount, 0))}</strong>
            <span className="kpi-sub">Half-year allowances</span></div>
          <div className="card kpi"><span className="kpi-label">Budget access</span><strong className="kpi-value">{new Set(grants.map((g) => g.userId)).size}</strong>
            <span className="kpi-sub">{new Set(grants.map((g) => g.userId)).size === 1 ? 'person sees' : 'people see'} {new Set(grants.map((g) => g.category)).size} categories</span></div>
        </div>
      )}
      {error && <div className="errors">{error}</div>}

      {cats !== null && cats.length === 0 && (
        <div className="card stack-sm">
          <h2>Start {year}</h2>
          {source ? (
            <>
              <p className="muted">Copy {source}'s categories, codes, budget lines and owners{managesPeople ? ', and who can see each one' : ''}, then adjust them below.</p>
              <div className="actions">
                <button disabled={busy} onClick={() => act(() => startFrom(source, false))}>Copy categories from {source}</button>
                <button className="secondary" disabled={busy} onClick={() => act(() => startFrom(source, true))}>
                  Copy categories and amounts
                </button>
              </div>
            </>
          ) : <p className="muted">Add the first category below.</p>}
        </div>
      )}

      {cats && cats.length > 0 && (
        <div className="card">
          <div className="card-head">
            <div>
              <h2>{year} categories</h2>
              <p className="muted small">Open a category to edit its details and planned lines.</p>
            </div>
            <span className="total">{money(grand)}</span>
          </div>
          <ul className="acc">
            {cats.map((c) => (
              <CategoryRow key={c.category} c={c} total={totalOf.get(c.category) ?? 0} busy={busy}
                viewers={grants.filter((g) => g.category === c.category).length}
                open={open === c.category} onToggle={() => setOpen(open === c.category ? null : c.category)}
                onSave={(patch) => act(() => saveCategoryYear({ ...c, ...patch }))}
                onRemove={() => {
                  const lines = items.filter((i) => i.category === c.category).length;
                  if (window.confirm(`Remove ${c.category} from ${year}${lines ? ` and its ${lines} planned lines` : ''}?`)) {
                    act(() => removeCategoryYear(year, c.category));
                  }
                }}>
                <Items year={year} category={c.category} items={items.filter((i) => i.category === c.category)}
                  groups={groups} busy={busy} act={act} />
                {(managesPeople || grants.some((g) => g.category === c.category)) && (
                  <CategoryViewers year={year} category={c.category} grants={grants} people={people}
                    canEdit={managesPeople} onChange={() => listGrants({ year }).then(setGrants)} />
                )}
              </CategoryRow>
            ))}
          </ul>
        </div>
      )}

      {cats !== null && <AddCategory names={names} taken={new Set((cats ?? []).map((c) => c.category))} busy={busy}
        onAdd={(name, code, line) => act(() => saveCategoryYear({ year, category: name, code, budget_line: line || null, owners: null }))} />}

      {cats && cats.length > 0 && groups.length > 0 && (
        <div className="card scroll">
          <div className="card-head">
            <div>
              <h2>Life group budgets</h2>
              <p className="muted small">Each group's allowance for January–July and August–December.</p>
            </div>
            <span className="total">{money(lg.reduce((s, r) => s + r.amount, 0))}</span>
          </div>
          <table className="list lg-setup">
            <thead><tr><th>Group</th><th className="num">Jan–Jul</th><th className="num">Aug–Dec</th></tr></thead>
            <tbody>
              {groups.filter((g) => g.active).map((g) => (
                <tr key={g.id}>
                  <td data-label="Group">{g.name}</td>
                  {([1, 2] as const).map((h) => {
                    const cur = lg.find((r) => r.life_group_id === g.id && r.half === h)?.amount;
                    return (
                      <td key={h} data-label={h === 1 ? 'Jan–Jul' : 'Aug–Dec'} className="num">
                        <div className="money-input"><span>$</span><input className="amount-edit" type="number" step="0.01" min="0" defaultValue={cur ?? ''} key={`${year}-${cur}`}
                          aria-label={`${g.name} ${h === 1 ? 'January to July' : 'August to December'}`}
                          onBlur={(e) => {
                            const v = e.target.value === '' ? null : Number(e.target.value);
                            if (v !== (cur ?? null)) act(() => setLifeGroupBudget(year, h, g.id, v));
                          }} /></div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function CategoryRow({ c, total, viewers, busy, open, onToggle, onSave, onRemove, children }: {
  c: CategoryYear; total: number; viewers: number; busy: boolean; open: boolean;
  onToggle: () => void; onSave: (patch: Partial<CategoryYear>) => void; onRemove: () => void;
  children: React.ReactNode;
}) {
  const field = (key: 'code' | 'budget_line' | 'owners', label: string, placeholder: string) => (
    <label>{label}
      <input defaultValue={c[key] ?? ''} key={`${key}-${c[key]}`} placeholder={placeholder}
        onBlur={(e) => {
          const v = e.target.value.trim();
          if (v !== (c[key] ?? '') && (key !== 'code' || v)) onSave({ [key]: v || null });
        }} />
    </label>
  );
  return (
    <li className={`acc-item${open ? ' open' : ''}`}>
      <button type="button" className="acc-head" onClick={onToggle} aria-expanded={open}>
        <span className="chev" aria-hidden="true">{open ? '▾' : '▸'}</span>
        <span className="acc-title">
          <strong>{c.category}</strong>
          <span className="dim">{[c.budget_line, c.owners].filter(Boolean).join(' · ') || 'No budget line or owners yet'}</span>
        </span>
        <span className="code-pill">{c.code}</span>
        <span className="acc-viewers">{viewers > 0 && <span className="pill info" title="People given budget access to this category">{viewers} viewer{viewers === 1 ? '' : 's'}</span>}</span>
        <span className={`acc-total num${total ? '' : ' faint'}`}>{money(total)}</span>
      </button>
      {open && (
        <div className="acc-body">
          <div className="cat-fields">
            {field('code', 'Code', '103')}
            {field('budget_line', 'Budget line', 'EM Admin & Supplies')}
            {field('owners', 'Owners', 'Who runs it')}
          </div>
          {children}
          <div className="acc-foot">
            <button type="button" className="link danger-link" disabled={busy} onClick={onRemove}>Remove {c.category} from this year</button>
          </div>
        </div>
      )}
    </li>
  );
}

function Items({ year, category, items, groups, busy, act }: {
  year: number; category: string; items: BudgetItem[]; groups: LifeGroup[]; busy: boolean;
  act: (fn: () => Promise<unknown>) => void;
}) {
  const isLg = category === LIFE_GROUPS;
  const blank = { month: '', item: '', cost: '', units: '1', why: '', group: '' };
  const [draft, setDraft] = useState(blank);
  const month = (v: string) => (v ? Number(v) : null);

  const monthSelect = (value: number | null, onChange: (m: number | null) => void, label: string) => (
    <select value={value ?? ''} aria-label={label} onChange={(e) => onChange(month(e.target.value))}>
      <option value="">Whole year</option>
      {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
    </select>
  );
  const groupSelect = (value: string | null, onChange: (g: string | null) => void, label: string) => (
    <select value={value ?? ''} aria-label={label} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">All groups</option>
      {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
    </select>
  );

  return (
    <div className="items">
      <span className="field-label">Planned lines</span>
      <div className={`item-row head${isLg ? ' lg' : ''}`} aria-hidden="true">
        <span>When</span><span>Item</span><span className="num">Cost each</span><span className="num">Units</span>
        <span className="num">Total</span>{isLg && <span>Group</span>}<span>Why</span><span />
      </div>
      {items.length === 0 && <p className="muted small empty-line">No planned lines yet. Add the first one below.</p>}
      {items.map((i) => (
        <div key={i.id} className={`item-row${isLg ? ' lg' : ''}`}>
          {monthSelect(i.month, (m) => act(() => updateBudgetItem(i.id, { month: m })), 'Month')}
          <input defaultValue={i.item ?? ''} placeholder="Item" aria-label="Item"
            onBlur={(e) => e.target.value !== (i.item ?? '') && act(() => updateBudgetItem(i.id, { item: e.target.value || null }))} />
          <input type="number" step="0.01" defaultValue={i.unit_cost} aria-label="Cost each"
            onBlur={(e) => Number(e.target.value) !== i.unit_cost && act(() => updateBudgetItem(i.id, { unit_cost: Number(e.target.value) }))} />
          <input type="number" step="0.5" defaultValue={i.units} aria-label="Units"
            onBlur={(e) => Number(e.target.value) !== i.units && act(() => updateBudgetItem(i.id, { units: Number(e.target.value) }))} />
          <span className="num line-total">{money(i.total)}</span>
          {isLg && groupSelect(i.life_group_id, (g) => act(() => updateBudgetItem(i.id, { life_group_id: g })), 'Life group')}
          <input defaultValue={i.justification ?? ''} placeholder="Why" aria-label="Justification"
            onBlur={(e) => e.target.value !== (i.justification ?? '') && act(() => updateBudgetItem(i.id, { justification: e.target.value || null }))} />
          <button type="button" className="icon-x" disabled={busy} aria-label={`Remove ${i.item ?? 'line'}`} title="Remove line"
            onClick={() => act(() => deleteBudgetItem(i.id))}>×</button>
        </div>
      ))}
      <form className={`item-row add${isLg ? ' lg' : ''}`} onSubmit={(e) => {
        e.preventDefault();
        if (!(Number(draft.cost) > 0)) return;
        act(async () => {
          await addBudgetItem({
            year, category, month: month(draft.month), item: draft.item.trim() || null,
            unit_cost: Number(draft.cost), units: Number(draft.units) || 1, justification: draft.why.trim() || null,
            life_group_id: isLg ? draft.group || null : null,
          });
          setDraft(blank);
        });
      }}>
        {monthSelect(month(draft.month), (m) => setDraft({ ...draft, month: m ? String(m) : '' }), 'New line month')}
        <input value={draft.item} placeholder="Item" aria-label="New line item" onChange={(e) => setDraft({ ...draft, item: e.target.value })} />
        <input type="number" step="0.01" value={draft.cost} placeholder="Cost each" aria-label="New line cost"
          onChange={(e) => setDraft({ ...draft, cost: e.target.value })} />
        <input type="number" step="0.5" value={draft.units} aria-label="New line units" onChange={(e) => setDraft({ ...draft, units: e.target.value })} />
        <span className="num line-total">{money((Number(draft.cost) || 0) * (Number(draft.units) || 1))}</span>
        {isLg && groupSelect(draft.group || null, (g) => setDraft({ ...draft, group: g ?? '' }), 'New line life group')}
        <input value={draft.why} placeholder="Why" aria-label="New line justification" onChange={(e) => setDraft({ ...draft, why: e.target.value })} />
        <button className="icon-add" disabled={busy || !(Number(draft.cost) > 0)} aria-label="Add line" title="Add line">+</button>
      </form>
    </div>
  );
}

function AddCategory({ names, taken, busy, onAdd }: {
  names: string[]; taken: Set<string>; busy: boolean; onAdd: (name: string, code: string, line: string) => void;
}) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [line, setLine] = useState('');
  const ok = name.trim().length >= 2 && code.trim() && !taken.has(name.trim());
  return (
    <form className="card stack-sm" onSubmit={(e) => {
      e.preventDefault();
      if (!ok) return;
      onAdd(name.trim(), code.trim(), line.trim());
      setName(''); setCode(''); setLine('');
    }}>
      <div>
        <h2>Add a category</h2>
        <p className="muted small">Pick a name used before or type a new one.</p>
      </div>
      <div className="add-category">
        <label>Category
          <input list="category-names" value={name} placeholder="e.g. Praise Team" onChange={(e) => setName(e.target.value)} />
        </label>
        <datalist id="category-names">{names.filter((n) => !taken.has(n)).map((n) => <option key={n} value={n} />)}</datalist>
        <label>Code<input value={code} placeholder="103" onChange={(e) => setCode(e.target.value)} /></label>
        <label>Budget line <span className="optional">optional</span>
          <input value={line} placeholder="EM Admin & Supplies" onChange={(e) => setLine(e.target.value)} /></label>
        <button disabled={busy || !ok}>Add category</button>
      </div>
      {taken.has(name.trim()) && <p className="error small">That category is already in this year.</p>}
    </form>
  );
}
