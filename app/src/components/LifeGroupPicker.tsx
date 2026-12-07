import type { LifeGroup } from '../lib/people';

/**
 * Which life group a Life Groups receipt was for, picked by its leaders' names.
 * `value` is a group id, 'other' for spending that belongs to no one group, or
 * '' when nothing has been chosen yet (new receipts only — the form insists).
 */
export default function LifeGroupPicker({ value, groups, onChange, disabled = false }: {
  value: string;
  groups: LifeGroup[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  // A closed group stays visible on the receipts that already point at it.
  const shown = groups.filter((g) => g.active || g.id === value);
  const label = (g: LifeGroup) =>
    g.leaders.length ? `${g.leaders.map((l) => l.displayName).join(' & ')} (${g.name})` : g.name;

  return (
    <label>
      Whose life group?
      <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {value === '' && <option value="">Choose the leader…</option>}
        {shown.map((g) => <option key={g.id} value={g.id}>{label(g)}</option>)}
        <option value="other">Other — for all life groups</option>
      </select>
      <span className="hint">Counts against that group's budget.</span>
    </label>
  );
}

/** How a saved receipt's group shows in the picker: no group means group-wide. */
export const pickOf = (lifeGroupId: string | null) => lifeGroupId ?? 'other';
