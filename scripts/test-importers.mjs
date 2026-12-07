import test from 'node:test';
import assert from 'node:assert/strict';
import { detect, isoDate, money, parseDetailedBudget, parseYearWorkbook, splitLinks } from '../app/src/lib/importers.ts';

const D = (s) => new Date(`${s}T00:00:00Z`);
const row = (...cells) => cells;

test('cells: money, dates and links', () => {
  assert.equal(money('$1,234.50'), 1234.5);
  assert.equal(money('37.84'), 37.84);
  assert.equal(money('n/a'), null);
  assert.equal(isoDate(D('2026-04-12')), '2026-04-12');
  assert.equal(isoDate('4/12/0206'), '0206-04-12');
  const l = splitLinks('https://drive.google.com/a\nIMG_1.HEIC https://x.supabase.co/storage/v1/object/sign/receipts/'
    + '533e1239-ff0d-4e44-be92-2afe5570a80d/f/0-a.jpg?token=SECRET');
  assert.deepEqual(l.notLinks, ['IMG_1.HEIC']);
  assert.equal(l.requestId, '533e1239-ff0d-4e44-be92-2afe5570a80d');
  assert.ok(l.links.includes('storage:533e1239-ff0d-4e44-be92-2afe5570a80d/f/0-a.jpg'));
  assert.ok(!l.links.join(' ').includes('SECRET'), 'signed-URL tokens are never kept');
});

const year = () => ({
  Expenses: [
    row('Name', 'Date', 'Amount', 'Item', 'Code', 'Description', 'Receipt Link', 'Expense Link', 'Check Received',
      null, null, null, 'No.', 'Item', 'Codes', 2026),
    row('A Person', D('2026-01-11'), 20, 'Life Groups', '104', 'G1', 'https://drive/x', '', 'yes',
      null, null, null, 1, 'Life Groups', '104', 600),
    row('B Person ', D('2026-02-01'), 30, 'Winter Retreat', '102', 'Hotel', '', '', '',
      null, null, null, 2, 'Winter Retreat', '109', 400),
    row('C Person', '4/12/0206', '9.50', 'Life Groups', '104', 'Other', '', '', 'Yes'),
    row('D Person', D('2026-03-01'), 'lots', 'Life Groups', '104', 'G1'),
    row(), row(null, null, null, null, null, null, null, null, null, null, null, null, 'Life Group', '2026 H1 Budget'),
    row(null, null, null, null, null, null, null, null, null, null, null, null, 'G1', 750),
  ],
  Income: [row('Description', 'Date', 'Amount', 'Category'), row('Bazaar', D('2026-05-02'), 100, 'Missions')],
  Offering: [row('Date', 'Amount', '2025 Offering'), row(D('2026-01-04'), 0, 1971)],
  'Offering Log': [
    row('Name', D('2026-01-04'), D('2026-01-11')),
    row('Giver One', 100, null), row('_Unmarked', 5, 7), row('Total', 105, 8),
  ],
});

test('year workbook: budgets, expenses, issues, offerings', () => {
  const s = year();
  assert.equal(detect(s), 'year');
  const p = parseYearWorkbook(s, ['G1']);
  assert.equal(p.year, 2026);
  assert.deepEqual(p.categories.map((c) => [c.name, c.code, c.budget]), [['Life Groups', '104', 600], ['Winter Retreat', '109', 400]]);
  assert.deepEqual(p.lifeGroupBudgets, [{ group: 'G1', half: 1, amount: 750 }]);
  assert.equal(p.expenses.length, 3);
  assert.deepEqual(p.skipped, [{ row: 5, reason: 'amount "lots" is not a number' }]);
  const [a, b, c] = p.expenses;
  assert.equal(a.lifeGroup, 'G1');
  assert.equal(a.checkReceived, true);
  assert.equal(b.payee, 'B Person');
  assert.ok(b.issues.includes('code 102, but Winter Retreat is 109'));
  assert.equal(c.spentOn, null);
  assert.ok(c.issues.some((i) => i.includes('mistyped')));
  assert.equal(c.lifeGroup, null, 'a description that is not a group name is not a group');
  assert.equal(parseYearWorkbook(year(), []).expenses[0].lifeGroup, 'G1', 'groups in the budget table count on a first import');
  assert.deepEqual(p.income, [{ receivedOn: '2026-05-02', description: 'Bazaar', category: 'Missions', amount: 100 }]);
  assert.deepEqual(p.offerings.map((o) => o.giver), ['Giver One', 'Unmarked', 'Unmarked']);
  assert.deepEqual(p.offeringCheck, [{ sunday: '2026-01-11', sheet: 8, counted: 7 }], 'sheet totals that disagree are reported');
  assert.deepEqual(p.priorYearWeeks, [{ sunday: '2025-01-05', total: 1971 }]);
});

test('detailed budget: categories, lines, month items, life groups', () => {
  const s = {
    Summary: [
      row(null, 'Category', 'Code', '2026 Budget', '2027 Estimated Budget', 'Owner'),
      row(1, 'Life Groups', 104, null, null, 'Someone'),
      row(2, 'Missions', '109', null, null, null),
      row(), row(null, 'New Category Code and Allocations!'),
      row(null, 'EM College & Life Group', '104', 'College Ministry, Life Groups'),
      row(null, 'EM Missions', 109, 'Mission Trip'),
    ],
    104: [row('Item', 'Jan'), row('Life Groups', 'Jan', 'G1', 15, 12, null, 'dinner'), row('Old Thing', 'Feb', 'x', 0, 1),
          row('Life Groups', 'Jun', 'LG Olympics', 300, 1)],
    109: [row('Missions', 'Aug', 'Trip', 2000, '1'), row('Typo', 'Aug', 'x', 5, 1)],
  };
  assert.equal(detect(s), 'detailed');
  const p = parseDetailedBudget(s, ['G1']);
  assert.equal(p.year, 2027);
  assert.deepEqual(p.categories.map((c) => [c.name, c.code, c.budgetLine]),
    [['Life Groups', '104', 'EM College & Life Group'], ['Missions', '109', 'EM Missions']]);
  assert.deepEqual(p.items.map((i) => [i.category, i.month, i.unitCost * i.units, i.lifeGroup]),
    [['Life Groups', 1, 180, 'G1'], ['Life Groups', 6, 300, null], ['Missions', 8, 2000, null]]);
  assert.equal(p.issues.length, 2, 'unknown categories with money, and non-group Life Groups items, are reported');
});

test('2024 layout: category by its number in the budget table, Item as description, unnamed rows kept', () => {
  const s = {
    Expenses: [
      row(null, 'Date', 'Amount', 'Item', 'Code', 'No', null, null, null, 'No.', 'Item', 2024, 'Total', '%', 'Codes'),
      row('A Person', D('2024-01-07'), 150, 'Guest Speaker', 109, 3, null, null, null, 1, 'College Ministry', 2500, 0, 0, '104'),
      row(null, D('2024-11-17'), 8.87, 'Life Groups', 104, 2, null, null, null, 2, 'Life Groups', 2000, 0, 0, '104'),
      row(null, null, null, null, null, null, null, null, null, 3, 'Winter Retreat', 4000, 0, 0, '109'),
    ],
    'Offering Log': [row('Name')],
  };
  const p = parseYearWorkbook(s);
  assert.deepEqual(p.categories.map((c) => [c.name, c.code, c.budget]),
    [['College Ministry', '104', 2500], ['Life Groups', '104', 2000], ['Winter Retreat', '109', 4000]]);
  assert.deepEqual(p.expenses.map((e) => [e.payee, e.category, e.description, e.amount]),
    [['A Person', 'Winter Retreat', 'Guest Speaker', 150], ['No name given', 'Life Groups', null, 8.87]]);
  assert.ok(p.expenses[1].issues.includes('no name'));
});
