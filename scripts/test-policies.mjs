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
  for (const kind of ['pastor', 'leader', 'submitter', 'lifeGroupLeader', 'legacyShared']) {
    assert.ok(!m[kind].includes('manageRoles'), `${kind} cannot assign roles`);
  }
});
