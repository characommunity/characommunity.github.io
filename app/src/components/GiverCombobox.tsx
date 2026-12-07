import { forwardRef, useEffect, useId, useMemo, useRef, useState } from 'react';
import { matchGivers, type Giver } from '../lib/sundays';

type Option = { kind: 'giver'; giver: Giver } | { kind: 'new'; name: string };

/**
 * A dropdown you can type into: focus shows every giver, typing narrows it,
 * arrows and Enter pick. "Add … as a new giver" is offered only when nothing
 * matches the name exactly, so a typo does not quietly become a second person.
 */
const GiverCombobox = forwardRef<HTMLInputElement, {
  givers: Giver[];
  value: Giver | null;
  onPick: (g: Giver) => void;
  onClear: () => void;
  onCreate: (name: string) => void;
}>(function GiverCombobox({ givers, value, onPick, onClear, onCreate }, ref) {
  const [typed, setTyped] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => { setTyped(value?.name ?? ''); }, [value]);

  const options = useMemo<Option[]>(() => {
    const q = typed.trim();
    const found = q && typed !== value?.name
      ? matchGivers(givers, q, 50)
      : givers.filter((g) => g.active).sort((a, b) => Number(b.unmarked) - Number(a.unmarked) || a.name.localeCompare(b.name));
    const exact = found.some((g) => g.name.toLowerCase() === q.toLowerCase());
    return [
      ...found.map((giver) => ({ kind: 'giver' as const, giver })),
      ...(q.length >= 2 && !exact && typed !== value?.name ? [{ kind: 'new' as const, name: q }] : []),
    ];
  }, [givers, typed, value]);

  useEffect(() => { setActive(0); }, [typed]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  function choose(o: Option) {
    setOpen(false);
    if (o.kind === 'giver') onPick(o.giver);
    else onCreate(o.name);
  }

  return (
    <div className="combo">
      <input
        ref={ref}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && options[active] ? `${listId}-${active}` : undefined}
        aria-autocomplete="list"
        autoComplete="off"
        value={typed}
        placeholder="Pick or type a name"
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onChange={(e) => { setTyped(e.target.value); setOpen(true); if (value) onClear(); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, options.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === 'Enter' && open && options[active]) { e.preventDefault(); choose(options[active]); }
          else if (e.key === 'Escape') setOpen(false);
        }}
      />
      {open && options.length > 0 && (
        <ul className="combo-list" id={listId} role="listbox" ref={listRef}>
          {options.map((o, i) => (
            <li
              key={o.kind === 'giver' ? o.giver.id : `new:${o.name}`}
              id={`${listId}-${i}`}
              data-i={i}
              role="option"
              aria-selected={i === active}
              className={`${i === active ? 'active' : ''}${o.kind === 'new' ? ' new' : ''}`}
              onMouseDown={(e) => { e.preventDefault(); choose(o); }}
              onMouseEnter={() => setActive(i)}
            >
              {o.kind === 'giver' ? o.giver.name : <>Add “{o.name}” as a new giver</>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});

export default GiverCombobox;
