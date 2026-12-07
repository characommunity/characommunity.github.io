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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Finance sets each year's budget: which categories exist and their codes,
 * the planned lines under each, and the life groups' half-year amounts.
 * Every field saves when you leave it.
 */
export default function BudgetSetup() {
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
    } catch (e) {
      setError(errMessage(e));
    }
  }, [year]);

  useEffect(() => { setCats(null); load(); }, [load]);
  useEffect(() => {
    listLifeGroups().then(setGroups).catch(() => {});
    allCategoryNames().then(setNames).catch(() => {});
  }, []);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true); setError(null);
    try { await fn(); await load(); } catch (e) { setError(errMessage(e)); } finally { setBusy(false); }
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
      <div className="row-head">
        <h1>Budget setup</h1>
        <select value={year} aria-label="Year" onChange={(e) => setYear(Number(e.target.value))}>
          {choices.map((y) => <option key={y} value={y}>{y}{years.includes(y) ? '' : ' (new)'}</option>)}
        </select>
      </div>
      {error && <div className="errors">{error}</div>}

      {cats !== null && cats.length === 0 && (
        <div className="card stack-sm">
          <h2>Start {year}</h2>
          {source ? (
            <>
              <p className="muted">Copy {source}'s categories, codes, budget lines and owners, then adjust them below.</p>
              <div className="actions">
                <button disabled={busy} onClick={() => act(() => copyYear(source, year, false))}>Copy categories from {source}</button>
                <button className="secondary" disabled={busy} onClick={() => act(() => copyYear(source, year, true))}>
                  Copy categories and amounts
                </button>
              </div>
            </>
          ) : <p className="muted">Add the first category below.</p>}
        </div>
      )}

      {cats && cats.length > 0 && (
        <div className="card scroll">
          <div className="row-head">
            <h2>{year} categories</h2>
            <span className="total">{money(grand)}</span>
          </div>
          <table className="list setup">
            <thead><tr><th>Category</th><th>Code</th><th>Budget line</th><th>Owners</th><th className="num">Planned</th><th /></tr></thead>
            <tbody>
              {cats.map((c) => (
                <CategoryRow key={c.category} c={c} total={totalOf.get(c.category) ?? 0} busy={busy}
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
                </CategoryRow>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {cats !== null && <AddCategory names={names} taken={new Set((cats ?? []).map((c) => c.category))} busy={busy}
        onAdd={(name, code, line) => act(() => saveCategoryYear({ year, category: name, code, budget_line: line || null, owners: null }))} />}

      {cats && cats.length > 0 && groups.length > 0 && (
        <div className="card scroll">
          <h2>Life group budgets</h2>
          <p className="muted small">Each group's allowance for January–July and August–December.</p>
          <table className="list">
            <thead><tr><th>Group</th><th className="num">Jan–Jul</th><th className="num">Aug–Dec</th></tr></thead>
            <tbody>
              {groups.filter((g) => g.active).map((g) => (
                <tr key={g.id}>
                  <td data-label="Group">{g.name}</td>
                  {([1, 2] as const).map((h) => {
                    const cur = lg.find((r) => r.life_group_id === g.id && r.half === h)?.amount;
                    return (
                      <td key={h} data-label={h === 1 ? 'Jan–Jul' : 'Aug–Dec'} className="num">
                        <input className="amount-edit" type="number" step="0.01" min="0" defaultValue={cur ?? ''} key={`${year}-${cur}`}
                          aria-label={`${g.name} ${h === 1 ? 'January to July' : 'August to December'}`}
                          onBlur={(e) => {
                            const v = e.target.value === '' ? null : Number(e.target.value);
                            if (v !== (cur ?? null)) act(() => setLifeGroupBudget(year, h, g.id, v));
                          }} />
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

function CategoryRow({ c, total, busy, open, onToggle, onSave, onRemove, children }: {
  c: CategoryYear; total: number; busy: boolean; open: boolean;
  onToggle: () => void; onSave: (patch: Partial<CategoryYear>) => void; onRemove: () => void;
  children: React.ReactNode;
}) {
  const field = (key: 'code' | 'budget_line' | 'owners', label: string) => (
    <input defaultValue={c[key] ?? ''} key={`${key}-${c[key]}`} aria-label={`${label} for ${c.category}`}
      onBlur={(e) => {
        const v = e.target.value.trim();
        if (v !== (c[key] ?? '') && (key !== 'code' || v)) onSave({ [key]: v || null });
      }} />
  );
  return (
    <>
      <tr>
        <td data-label="Category"><button type="button" className="link" onClick={onToggle} aria-expanded={open}>
          {open ? '▾' : '▸'} {c.category}</button></td>
        <td data-label="Code" className="code-cell">{field('code', 'Code')}</td>
        <td data-label="Budget line">{field('budget_line', 'Budget line')}</td>
        <td data-label="Owners">{field('owners', 'Owners')}</td>
        <td data-label="Planned" className="num">{money(total)}</td>
        <td data-label=""><button type="button" className="link" disabled={busy} onClick={onRemove}>Remove</button></td>
      </tr>
      {open && <tr className="expanded"><td colSpan={6} data-label="">{children}</td></tr>}
    </>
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
    <div className="items stack-sm">
      {items.length === 0 && <p className="muted small">No planned lines yet.</p>}
      {items.map((i) => (
        <div key={i.id} className={`item-row${isLg ? ' lg' : ''}`}>
          {monthSelect(i.month, (m) => act(() => updateBudgetItem(i.id, { month: m })), 'Month')}
          <input defaultValue={i.item ?? ''} placeholder="Item" aria-label="Item"
            onBlur={(e) => e.target.value !== (i.item ?? '') && act(() => updateBudgetItem(i.id, { item: e.target.value || null }))} />
          <input type="number" step="0.01" defaultValue={i.unit_cost} aria-label="Cost each"
            onBlur={(e) => Number(e.target.value) !== i.unit_cost && act(() => updateBudgetItem(i.id, { unit_cost: Number(e.target.value) }))} />
          <input type="number" step="0.5" defaultValue={i.units} aria-label="Units"
            onBlur={(e) => Number(e.target.value) !== i.units && act(() => updateBudgetItem(i.id, { units: Number(e.target.value) }))} />
          <span className="num">{money(i.total)}</span>
          {isLg && groupSelect(i.life_group_id, (g) => act(() => updateBudgetItem(i.id, { life_group_id: g })), 'Life group')}
          <input defaultValue={i.justification ?? ''} placeholder="Why" aria-label="Justification"
            onBlur={(e) => e.target.value !== (i.justification ?? '') && act(() => updateBudgetItem(i.id, { justification: e.target.value || null }))} />
          <button type="button" className="link" disabled={busy} onClick={() => act(() => deleteBudgetItem(i.id))}>Remove</button>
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
        <span className="num">{money((Number(draft.cost) || 0) * (Number(draft.units) || 1))}</span>
        {isLg && groupSelect(draft.group || null, (g) => setDraft({ ...draft, group: g ?? '' }), 'New line life group')}
        <input value={draft.why} placeholder="Why" aria-label="New line justification" onChange={(e) => setDraft({ ...draft, why: e.target.value })} />
        <button className="secondary" disabled={busy || !(Number(draft.cost) > 0)}>Add line</button>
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
      <h2>Add a category</h2>
      <div className="add-category">
        <input list="category-names" value={name} placeholder="Category" aria-label="Category" onChange={(e) => setName(e.target.value)} />
        <datalist id="category-names">{names.filter((n) => !taken.has(n)).map((n) => <option key={n} value={n} />)}</datalist>
        <input value={code} placeholder="Code" aria-label="Code" onChange={(e) => setCode(e.target.value)} />
        <input value={line} placeholder="Budget line (optional)" aria-label="Budget line" onChange={(e) => setLine(e.target.value)} />
        <button disabled={busy || !ok}>Add</button>
      </div>
      {taken.has(name.trim()) && <p className="error small">That category is already in this year.</p>}
    </form>
  );
}
