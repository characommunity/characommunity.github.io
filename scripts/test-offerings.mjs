import test from 'node:test';
import assert from 'node:assert/strict';
import { addWeeks, isSunday, matchGivers, sundayOf, sundaysIn } from '../app/src/lib/sundays.ts';

test('sundayOf snaps back to the Sunday on or before', () => {
  assert.equal(sundayOf('2026-12-06'), '2026-12-06');   // a Sunday
  assert.equal(sundayOf('2026-12-12'), '2026-12-06');   // the Saturday after
  assert.equal(sundayOf('2027-01-02'), '2026-12-27');   // across the year
  assert.ok(isSunday('2026-01-04') && !isSunday('2026-01-05'));
  assert.equal(addWeeks('2026-12-27', 1), '2027-01-03');
});

test('a year has 52 or 53 Sundays, all inside it', () => {
  const s26 = sundaysIn(2026);
  assert.equal(s26.length, 52);
  assert.equal(s26[0], '2026-01-04');                  // matches the offering log's first column
  assert.equal(s26.at(-1), '2026-12-27');
  assert.ok(s26.every(isSunday));
});

test('giver search matches word prefixes, exact first', () => {
  const g = (name, active = true) => ({ id: name, name, unmarked: false, active });
  const givers = [g('Jonathan Bae'), g('Jae Bae'), g('YJ & Amy Lee'), g('Joseph Kim'), g('Old Name', false)];
  assert.deepEqual(matchGivers(givers, 'jon bae').map((x) => x.name), ['Jonathan Bae']);
  assert.deepEqual(matchGivers(givers, 'bae').map((x) => x.name), ['Jae Bae', 'Jonathan Bae']);
  assert.deepEqual(matchGivers(givers, 'yj').map((x) => x.name), ['YJ & Amy Lee']);
  assert.deepEqual(matchGivers(givers, 'old').map((x) => x.name), [], 'inactive givers are not offered');
  assert.deepEqual(matchGivers([g('Jae'), g('Jae Bae')], 'jae').map((x) => x.name), ['Jae', 'Jae Bae']);
});
