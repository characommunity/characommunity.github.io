import test from 'node:test';
import assert from 'node:assert/strict';
import { cannotMerge, mergeKey, suggestMerges } from '../app/src/lib/mergeRequests.ts';
import { nextDue, recurringDue } from '../app/src/lib/sundays.ts';

const req = (id, items, over = {}) => ({
  id, submitter_email: 'grace@x.org', payee_name: 'Grace Kim', payee_address: null, status: 'requested',
  pastor_signed_at: null, created_at: `2026-12-0${id.length}T10:00:00Z`.replace('0' + id.length, String(10 + id.length)),
  line_items: Array.from({ length: items }, () => ({ amount: 10 })), ...over,
});

test('requests from the same person and payee fold onto as few forms as fit', () => {
  const rows = [req('a', 1), req('bb', 2), req('ccc', 1), req('dddd', 3), req('eeeee', 4)];
  const groups = suggestMerges(rows);
  // 4-item request already fills a form; 3+1 and 2+1 pack, never more than 4.
  assert.equal(groups.length, 2);
  for (const g of groups) assert.ok(g.items <= 4 && g.requests.length >= 2);
  assert.deepEqual(groups.map((g) => g.items).sort(), [3, 4]);
  assert.equal(groups.find((g) => g.items === 4).total, 40);
});

test('different people, payees, stages or signatures never mix', () => {
  const a = req('a', 1);
  assert.match(cannotMerge(a, req('b', 1, { submitter_email: 'sam@x.org' })), /someone else/);
  assert.match(cannotMerge(a, req('b', 1, { payee_name: 'Sam Cho' })), /someone else/);
  assert.match(cannotMerge(a, req('b', 1, { status: 'reviewed' })), /reviewed/);
  assert.match(cannotMerge(a, req('b', 1, { pastor_signed_at: '2026-12-01' })), /signed/);
  assert.match(cannotMerge(a, req('b', 4)), /holds 4/);
  assert.match(cannotMerge(a, req('b', 1, { status: 'paid' })), /open/);
  assert.equal(cannotMerge(a, req('b', 3, { payee_name: '  grace   KIM ', submitter_email: 'GRACE@x.org' })), null);
  assert.match(cannotMerge(req('a', 1, { payee_address: '1 Main St' }), req('b', 1, { payee_address: '2 Oak Ave' })), /address/);
  assert.equal(cannotMerge(req('a', 1, { payee_address: '1 Main St' }), req('b', 1)), null);
  assert.notEqual(mergeKey(a), mergeKey(req('b', 1, { status: 'reviewed' })));
  assert.equal(suggestMerges([a, req('bb', 1, { payee_name: 'Sam Cho' })]).length, 0);
});

test('weekly and every-other-week count from the start Sunday', () => {
  const w = { frequency: 'weekly', day_of_month: null, start_sunday: '2026-11-01', end_sunday: null };
  assert.deepEqual(recurringDue(w, '2026-11-15', '2026-11-29'), ['2026-11-15', '2026-11-22', '2026-11-29']);
  const b = { ...w, frequency: 'biweekly' };
  assert.deepEqual(recurringDue(b, '2026-10-01', '2026-12-01'), ['2026-11-01', '2026-11-15', '2026-11-29']);
  assert.deepEqual(recurringDue({ ...w, end_sunday: '2026-11-08' }, '2026-11-01', '2026-12-31'), ['2026-11-01', '2026-11-08']);
  assert.equal(nextDue(b, '2026-11-02'), '2026-11-15');
});

test('monthly counts toward the Sunday of the week its day falls in', () => {
  // Dec 1 2026 is a Tuesday -> Sunday Nov 29; Jan 1 2027 is a Friday -> Dec 27; Feb 1 a Monday -> Jan 31.
  const m = { frequency: 'monthly', day_of_month: 1, start_sunday: '2026-11-29', end_sunday: null };
  assert.deepEqual(recurringDue(m, '2026-11-01', '2027-02-28'), ['2026-11-29', '2026-12-27', '2027-01-31']);
  // a day before the start in the first month doesn't count
  const m15 = { ...m, day_of_month: 15, start_sunday: '2026-12-20' };
  assert.deepEqual(recurringDue(m15, '2026-12-01', '2027-01-31'), ['2027-01-10']);
});
