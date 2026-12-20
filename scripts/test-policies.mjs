// Cedar checks that need no database. The RLS side is scripts/test-rbac.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pageMatrix, validatePolicies } from './cedar.mjs';
import { OUT, render } from './gen-permissions.mjs';

test('policies validate against the schema', () => {
  assert.deepEqual(validatePolicies(), []);
});

test('the generated UI permissions are up to date', () => {
  assert.equal(readFileSync(OUT, 'utf8'), render(), 'run `node scripts/gen-permissions.mjs`');
});

test('the rules people asked for', () => {
  const m = pageMatrix();
  assert.ok(!m.leader.includes('submitRequest'), 'leaders do not submit');
  assert.ok(m.leader.includes('viewAllRequests'), 'leaders see all spending');
  assert.ok(!m.finance.includes('useApprovals'), 'finance does not sign');
  assert.ok(m.pastor.includes('useApprovals'));
  assert.deepEqual(m.lifeGroupLeader, ['viewLifeGroupSpending'], 'life group leaders see their group only');
  assert.deepEqual(m.budgetViewer, ['viewMyBudget'], 'category viewers see their categories only');
  assert.deepEqual(m.welcomer, ['takeAttendance', 'viewAttendance'], 'the welcoming team sees attendance and nothing about money');
  assert.ok(m.leader.includes('viewAttendance') && !m.leader.includes('takeAttendance'), 'leadership reads attendance only');
  assert.ok(m.pastor.includes('takeAttendance'), 'pastors can take attendance');
  for (const kind of ['submitter', 'lifeGroupLeader', 'budgetViewer', 'legacyShared']) {
    assert.ok(!m[kind].includes('viewAttendance'), `${kind} does not see attendance`);
  }
  for (const [kind, acts] of Object.entries(m)) {
    assert.equal(acts.includes('combineRequests'), kind === 'finance', `only finance combines requests (${kind})`);
  }
  assert.ok(m.pastor.includes('manageRoles'), 'pastors add people and assign roles');
  for (const kind of ['leader', 'submitter', 'lifeGroupLeader', 'budgetViewer', 'legacyShared']) {
    assert.ok(!m[kind].includes('manageRoles'), `${kind} cannot assign roles`);
  }
  for (const kind of ['pastor', 'leader', 'submitter', 'lifeGroupLeader', 'budgetViewer', 'legacyShared']) {
    assert.ok(!m[kind].includes('manageFinanceRole'), `${kind} cannot give out finance`);
  }
  assert.ok(m.leader.includes('manageLifeGroups') && m.pastor.includes('manageLifeGroups'), 'pastors and leaders manage life groups');
});

test('category viewers read only the categories they were given', async () => {
  const { baseEntities, decide, ref, userEntity } = await import('./cedar.mjs');
  const scoped = (category) => ({ uid: { type: 'GroupScoped', id: 'x' },
    attrs: category ? { category: ref('BudgetCategory', category) } : {}, parents: [] });
  const ask = (category) => decide({
    principal: { type: 'User', id: 'u' }, action: 'readGroupSpending', resource: { type: 'GroupScoped', id: 'x' },
    entities: [...baseEntities([], ['2027/Praise Team', '2027/Missions', '2026/Praise Team']),
      userEntity({ id: 'u', email: 'u@x', budgetCategories: ['2027/Praise Team', '2027/Missions'] }), scoped(category)],
  });
  assert.equal(ask('2027/Praise Team'), 'allow');
  assert.equal(ask('2027/Missions'), 'allow', 'several categories at once');
  assert.equal(ask('2026/Praise Team'), 'deny', 'another year is a separate grant');
  assert.equal(ask(null), 'deny');
});
