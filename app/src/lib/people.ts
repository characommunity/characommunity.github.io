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

/**
 * A temporary password that survives being read out or retyped: no 0/O or 1/l,
 * grouped so it is easy to copy by eye.
 */
export function tempPassword(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8)}`;
}

export const SITE_URL = 'https://characommunity.github.io';

export function welcomeMessage(name: string, email: string, password: string, reset = false) {
  return [
    `Hi ${name.split(' ')[0] || 'there'},`,
    '',
    reset
      ? 'Your password for Chara Reimbursement has been reset.'
      : 'You now have an account for Chara Reimbursement.',
    '',
    `Sign in at ${SITE_URL}`,
    `Email: ${email}`,
    `Temporary password: ${password}`,
    '',
    'You will be asked to choose your own password when you sign in.',
  ].join('\n');
}

/** Finance only (the database checks). Returns the new account's id. */
export async function createAccount(email: string, name: string, password: string, roles: Role[]) {
  const { data, error } = await supabase.rpc('create_account',
    { new_email: email, new_name: name, temp_password: password, new_roles: roles });
  if (error) throw error;
  return data as string;
}

export async function resetPassword(person: Person, password: string) {
  const { error } = await supabase.rpc('reset_account_password', { target: person.id, temp_password: password });
  if (error) throw error;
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

/**
 * Make `person` the account behind a leader of `group` (or of none). This is
 * what lets them see that group's spending. Reuses a leader entry with their
 * name if the group has one; otherwise adds them as a leader.
 */
export async function setLeadsGroup(person: Person, groups: LifeGroup[], groupId: string | null) {
  for (const g of groups) for (const l of g.leaders) {
    if (l.userId === person.id && g.id !== groupId) await linkLeader(g, l, null);
  }
  if (!groupId) return;
  const g = groups.find((x) => x.id === groupId)!;
  if (g.leaders.some((l) => l.userId === person.id)) return;
  const name = (person.fullName ?? '').trim().toLowerCase();
  const match = g.leaders.find((l) => !l.userId && name && l.displayName.trim().toLowerCase() === name);
  if (match) await linkLeader(g, match, person.id);
  else await addLeader(g, person.fullName ?? person.email, person.id);
}
