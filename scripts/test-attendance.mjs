import { sundaysIn, upcomingSunday } from '../app/src/lib/sundays.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { matches, quarterOf, rate, summarise } from '../app/src/lib/attendanceSummary.ts';

test('quarters follow the calendar', () => {
  assert.deepEqual(['2026-01-04', '2026-03-29', '2026-04-05', '2026-09-27', '2026-10-04', '2026-12-27'].map(quarterOf), [0, 0, 1, 2, 3, 3]);
});

test('per person, per quarter and per year, against Sundays actually recorded', () => {
  const marks = [
    { attendeeId: 'a', date: '2026-01-04' }, { attendeeId: 'b', date: '2026-01-04' },
    { attendeeId: 'a', date: '2026-01-11' },
    { attendeeId: 'a', date: '2026-04-05' }, { attendeeId: 'b', date: '2026-04-05' },
    { attendeeId: 'b', date: '2026-12-27' },
    { attendeeId: 'a', date: '2025-12-28' },   // last year: ignored
  ];
  const s = summarise(marks, 2026);
  assert.deepEqual(s.services, { quarters: [2, 1, 0, 1], year: 4 });
  assert.deepEqual(s.weekly.map((w) => w.count), [2, 1, 2, 1]);
  assert.deepEqual(s.people.get('a'), { attendeeId: 'a', quarters: [2, 1, 0, 0], year: 3, first: '2026-01-04', last: '2026-04-05' });
  assert.deepEqual(s.people.get('b').quarters, [1, 1, 0, 1]);
  assert.equal(rate(3, 4), '75%');
  assert.equal(rate(0, 0), '—');
});

test('check-in search matches word starts, ignoring case and accents', () => {
  assert.ok(matches('Esther Lee', 'lee'));
  assert.ok(matches('José Park', 'jose'));
  assert.ok(matches('Grace Kim', 'gr k'));
  assert.ok(!matches('Grace Kim', 'sam'));
  assert.ok(matches('Anyone', '  '));
});

test('a year opens with every one of its Sundays', () => {
  assert.equal(sundaysIn(2027).length, 52);
  assert.deepEqual([sundaysIn(2027)[0], sundaysIn(2027).at(-1)], ['2027-01-03', '2027-12-26']);
  assert.equal(sundaysIn(2028).length, 53);
  assert.ok(sundaysIn(2028).every((d) => new Date(`${d}T12:00`).getDay() === 0));
});

test('the coming Sunday can be opened early, and a Sunday is its own', () => {
  assert.equal(upcomingSunday('2027-01-01'), '2027-01-03');
  assert.equal(upcomingSunday('2027-01-03'), '2027-01-03');
  assert.equal(upcomingSunday('2027-01-04'), '2027-01-10');
});
