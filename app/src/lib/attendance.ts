import { supabase } from './supabase';
import { auditActor } from './operator';
import type { Mark } from './attendanceSummary';

/** How someone relates to the church; the welcoming team changes it as people settle in. */
export type Classification = 'member' | 'regular' | 'college' | 'visitor' | 'other';
/** Also the order groups are listed in. */
export const CLASSIFICATIONS: Classification[] = ['member', 'regular', 'college', 'visitor', 'other'];
export const CLASS_LABELS: Record<Classification, string> = {
  member: 'Member', regular: 'Regular', college: 'College', visitor: 'Visitor', other: 'Other',
};
export const CLASS_GROUPS: Record<Classification, string> = {
  member: 'Members', regular: 'Regulars', college: 'College', visitor: 'Visitors', other: 'Other',
};
/** Members, regulars, college, visitors, other; A–Z within each. */
export const byGroup = (a: Attendee, b: Attendee) =>
  CLASSIFICATIONS.indexOf(a.classification) - CLASSIFICATIONS.indexOf(b.classification) || a.name.localeCompare(b.name);

/** What was attended: the Sunday service, or a members meeting on its own date. */
export type AttendanceEvent = 'sunday' | 'members_meeting';
export const EVENT_LABELS: Record<AttendanceEvent, string> = { sunday: 'Sunday service', members_meeting: 'Members meeting' };

/** Someone the welcoming team looks out for on Sundays. */
export type Attendee = {
  id: string; name: string; note: string | null; active: boolean; createdAt: string; classification: Classification;
};

const check = <T,>(r: { data: T | null; error: unknown }): T => { if (r.error) throw r.error; return r.data as T; };

const COLS = 'id, name, note, active, created_at, classification';
type Row = { id: string; name: string; note: string | null; active: boolean; created_at: string; classification: Classification };
const toAttendee = (r: Row): Attendee => ({
  id: r.id, name: r.name, note: r.note, active: r.active, createdAt: r.created_at, classification: r.classification,
});

export async function listAttendees(): Promise<Attendee[]> {
  const rows = check(await supabase.from('attendees').select(COLS).order('name')) as Row[];
  return rows.map(toAttendee);
}

export async function addAttendee(name: string, note?: string, classification: Classification = 'visitor'): Promise<Attendee> {
  const row = check(await supabase.from('attendees')
    .insert({ name: name.trim(), note: note?.trim() || null, classification })
    .select(COLS).single()) as Row;
  return toAttendee(row);
}

export async function updateAttendee(id: string, patch: Partial<Pick<Attendee, 'name' | 'note' | 'active' | 'classification'>>) {
  check(await supabase.from('attendees').update(patch).eq('id', id));
}

/** Who was checked in on one Sunday. */
export async function presentOn(date: string, event: AttendanceEvent = 'sunday'): Promise<Set<string>> {
  const rows = check(await supabase.from('attendance').select('attendee_id').eq('service_date', date).eq('event', event)) as { attendee_id: string }[];
  return new Set(rows.map((r) => r.attendee_id));
}

export async function checkIn(attendeeId: string, date: string, event: AttendanceEvent = 'sunday') {
  const { error } = await supabase.from('attendance')
    .insert({ attendee_id: attendeeId, service_date: date, event, recorded_name: auditActor() });
  // Two phones checking in the same person: already there is fine.
  if (error && (error as { code?: string }).code !== '23505') throw error;
}

export async function undoCheckIn(attendeeId: string, date: string, event: AttendanceEvent = 'sunday') {
  check(await supabase.from('attendance').delete().eq('attendee_id', attendeeId).eq('service_date', date).eq('event', event));
}

/** Every check-in between two dates, paged past the API's 1,000-row cap. */
export async function marksBetween(from: string, to: string, event: AttendanceEvent = 'sunday'): Promise<Mark[]> {
  const out: Mark[] = [];
  for (let page = 0; ; page++) {
    const rows = check(await supabase.from('attendance').select('attendee_id, service_date')
      .eq('event', event).gte('service_date', from).lte('service_date', to)
      .order('service_date').order('attendee_id')
      .range(page * 1000, page * 1000 + 999)) as { attendee_id: string; service_date: string }[];
    out.push(...rows.map((r) => ({ attendeeId: r.attendee_id, date: r.service_date })));
    if (rows.length < 1000) return out;
  }
}

/** Years with attendance, this year, and any opened ahead with addYear. Newest first. */
export async function attendanceYears(event: AttendanceEvent = 'sunday'): Promise<number[]> {
  const [first, added] = await Promise.all([
    supabase.from('attendance').select('service_date').eq('event', event).order('service_date').limit(1).then(check),
    supabase.from('attendance_years').select('year').then(check),
  ]) as [{ service_date: string }[], { year: number }[]];
  const now = new Date().getFullYear();
  const from = first[0] ? Number(first[0].service_date.slice(0, 4)) : now;
  const out = new Set(added.map((r) => r.year));
  for (let y = now; y >= Math.min(from, now); y--) out.add(y);
  return [...out].sort((a, b) => b - a);
}

/** Open a year ahead of time. Its Sundays are calculated, so the year is all there is to save. */
export async function addYear(year: number) {
  check(await supabase.from('attendance_years').upsert({ year }, { ignoreDuplicates: true }));
}

export async function removeYear(year: number) {
  check(await supabase.from('attendance_years').delete().eq('year', year));
}

/** Members meeting dates already recorded, newest first. */
export async function meetingDates(): Promise<string[]> {
  const rows = check(await supabase.from('attendance').select('service_date').eq('event', 'members_meeting')
    .order('service_date', { ascending: false }).limit(1000)) as { service_date: string }[];
  return [...new Set(rows.map((r) => r.service_date))];
}
