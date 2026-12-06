import { supabase } from './supabase';
import { auditActor } from './operator';
import type { Role } from './roles';

export type Person = {
  id: string;
  email: string;
  fullName: string | null;
  createdAt: string;
  legacyShared: boolean;
  roles: Role[];
};

export type Leader = { id: string; displayName: string; userId: string | null };
export type LifeGroup = { id: string; name: string; active: boolean; leaders: Leader[] };

/** Every account, with its roles. Finance only — RLS returns just yourself to anyone else. */
export async function listPeople(): Promise<Person[]> {
  const [profiles, roles] = await Promise.all([
    supabase.from('profiles').select('id, email, full_name, created_at, legacy_shared').order('created_at', { ascending: false }),
    supabase.from('user_roles').select('user_id, role'),
  ]);
  if (profiles.error) throw profiles.error;
  if (roles.error) throw roles.error;
  const byUser = new Map<string, Role[]>();
  for (const r of roles.data ?? []) {
    byUser.set(r.user_id, [...(byUser.get(r.user_id) ?? []), r.role as Role]);
  }
  return (profiles.data ?? []).map((p) => ({
    id: p.id,
    email: p.email,
    fullName: p.full_name,
    createdAt: p.created_at,
    legacyShared: p.legacy_shared,
    roles: byUser.get(p.id) ?? [],
  }));
}

async function audit(action: string, payload: Record<string, unknown>) {
  await supabase.from('audit_log').insert({ actor: auditActor(), action, payload });
}

export async function setRole(person: Person, role: Role, granted: boolean) {
  const { error } = granted
    ? await supabase.from('user_roles').insert({ user_id: person.id, role })
    : await supabase.from('user_roles').delete().eq('user_id', person.id).eq('role', role);
  if (error) throw error;
  await audit(granted ? 'role.granted' : 'role.revoked', { user: person.email, role });
}

export async function listLifeGroups(): Promise<LifeGroup[]> {
  const { data, error } = await supabase
    .from('life_groups')
    .select('id, name, active, life_group_leaders(id, display_name, user_id)')
    .order('name');
  if (error) throw error;
  return (data ?? []).map((g) => ({
    id: g.id,
    name: g.name,
    active: g.active,
    leaders: (g.life_group_leaders ?? []).map((l) => ({ id: l.id, displayName: l.display_name, userId: l.user_id })),
  }));
}

export async function createLifeGroup(name: string) {
  const { error } = await supabase.from('life_groups').insert({ name: name.trim() });
  if (error) throw error;
  await audit('life_group.created', { name: name.trim() });
}

export async function setLifeGroupActive(group: LifeGroup, active: boolean) {
  const { error } = await supabase.from('life_groups').update({ active }).eq('id', group.id);
  if (error) throw error;
  await audit(active ? 'life_group.reopened' : 'life_group.closed', { name: group.name });
}

export async function addLeader(group: LifeGroup, displayName: string, userId: string | null) {
  const { error } = await supabase.from('life_group_leaders')
    .insert({ life_group_id: group.id, display_name: displayName.trim(), user_id: userId });
  if (error) throw error;
  await audit('life_group.leader_added', { group: group.name, leader: displayName.trim() });
}

/** Tie a named leader to their account, which is what lets them see the group's spending. */
export async function linkLeader(group: LifeGroup, leader: Leader, userId: string | null) {
  const { error } = await supabase.from('life_group_leaders').update({ user_id: userId }).eq('id', leader.id);
  if (error) throw error;
  await audit('life_group.leader_linked', { group: group.name, leader: leader.displayName, linked: Boolean(userId) });
}

export async function removeLeader(group: LifeGroup, leader: Leader) {
  const { error } = await supabase.from('life_group_leaders').delete().eq('id', leader.id);
  if (error) throw error;
  await audit('life_group.leader_removed', { group: group.name, leader: leader.displayName });
}
