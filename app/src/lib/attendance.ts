import { supabase } from './supabase';
import { auditActor } from './operator';
import type { Mark } from './attendanceSummary';

/** Someone the welcoming team looks out for on Sundays. */
export type Attendee = { id: string; name: string; note: string | null; active: boolean; createdAt: string };

const check = <T,>(r: { data: T | null; error: unknown }): T => { if (r.error) throw r.error; return r.data as T; };

type Row = { id: string; name: string; note: string | null; active: boolean; created_at: string };
const toAttendee = (r: Row): Attendee => ({ id: r.id, name: r.name, note: r.note, active: r.active, createdAt: r.created_at });

export async function listAttendees(): Promise<Attendee[]> {
  const rows = check(await supabase.from('attendees').select('id, name, note, active, created_at').order('name')) as Row[];
  return rows.map(toAttendee);
}

export async function addAttendee(name: string, note?: string): Promise<Attendee> {
  const row = check(await supabase.from('attendees')
    .insert({ name: name.trim(), note: note?.trim() || null })
    .select('id, name, note, active, created_at').single()) as Row;
  return toAttendee(row);
}

export async function updateAttendee(id: string, patch: Partial<Pick<Attendee, 'name' | 'note' | 'active'>>) {
  check(await supabase.from('attendees').update(patch).eq('id', id));
}

/** Who was checked in on one Sunday. */
export async function presentOn(date: string): Promise<Set<string>> {
  const rows = check(await supabase.from('attendance').select('attendee_id').eq('service_date', date)) as { attendee_id: string }[];
  return new Set(rows.map((r) => r.attendee_id));
}

export async function checkIn(attendeeId: string, date: string) {
  const { error } = await supabase.from('attendance')
    .insert({ attendee_id: attendeeId, service_date: date, recorded_name: auditActor() });
  // Two phones checking in the same person: already there is fine.
  if (error && (error as { code?: string }).code !== '23505') throw error;
}

export async function undoCheckIn(attendeeId: string, date: string) {
  check(await supabase.from('attendance').delete().eq('attendee_id', attendeeId).eq('service_date', date));
}

/** Every check-in between two dates, paged past the API's 1,000-row cap. */
export async function marksBetween(from: string, to: string): Promise<Mark[]> {
  const out: Mark[] = [];
  for (let page = 0; ; page++) {
    const rows = check(await supabase.from('attendance').select('attendee_id, service_date')
      .gte('service_date', from).lte('service_date', to)
      .order('service_date').order('attendee_id')
      .range(page * 1000, page * 1000 + 999)) as { attendee_id: string; service_date: string }[];
    out.push(...rows.map((r) => ({ attendeeId: r.attendee_id, date: r.service_date })));
    if (rows.length < 1000) return out;
  }
}

/** Years that have any attendance, newest first, always including this one. */
export async function attendanceYears(): Promise<number[]> {
  const first = check(await supabase.from('attendance').select('service_date').order('service_date').limit(1)) as { service_date: string }[];
  const now = new Date().getFullYear();
  const from = first[0] ? Number(first[0].service_date.slice(0, 4)) : now;
  const out: number[] = [];
  for (let y = now; y >= Math.min(from, now); y--) out.push(y);
  return out;
}
