// Evaluates policies/policies.cedar. Shared by the permissions generator and the
// tests; never shipped to the browser.
import { readFileSync } from 'node:fs';
import * as cedar from '@cedar-policy/cedar-wasm/nodejs';

const dir = new URL('../policies/', import.meta.url);
export const POLICIES = readFileSync(new URL('policies.cedar', dir), 'utf8');
export const SCHEMA = readFileSync(new URL('schema.cedarschema', dir), 'utf8');

/** Page-level actions, in the order the generated file lists them. */
export const APP_ACTIONS = [
  'submitRequest', 'useFinanceQueue', 'useApprovals', 'manageRoles', 'manageLifeGroups',
  'viewAuditLog', 'viewAllRequests', 'viewLifeGroupSpending',
  'viewGiving', 'logOfferings', 'viewOfferingTotals', 'viewBudget', 'manageBudget',
  'manageFinanceRole', 'viewChangeLog', 'downloadBackup', 'viewMyBudget', 'takeAttendance', 'viewAttendance',
  'combineRequests',
];

export const ROLES = ['finance', 'pastor', 'leader', 'submitter', 'welcomer'];

const uid = (type, id) => ({ type, id });
export const ref = (type, id) => ({ __entity: uid(type, id) });

/** Roles, life groups (inside Role::"lg_leader"), budget categories (inside Role::"budget_viewer") and the App. */
export function baseEntities(lifeGroupIds = [], categoryIds = []) {
  return [
    ...[...ROLES, 'lg_leader', 'budget_viewer'].map((r) => ({ uid: uid('Role', r), attrs: {}, parents: [] })),
    ...lifeGroupIds.map((g) => ({ uid: uid('LifeGroup', g), attrs: {}, parents: [uid('Role', 'lg_leader')] })),
    ...categoryIds.map((c) => ({ uid: uid('BudgetCategory', c), attrs: {}, parents: [uid('Role', 'budget_viewer')] })),
    { uid: uid('App', 'chara'), attrs: {}, parents: [] },
  ];
}

export function userEntity({ id, email, roles = [], lifeGroups = [], budgetCategories = [], legacyShared = false }) {
  return {
    uid: uid('User', id),
    attrs: { email: email.toLowerCase(), legacyShared },
    parents: [...roles.map((r) => uid('Role', r)), ...lifeGroups.map((g) => uid('LifeGroup', g)),
              ...budgetCategories.map((c) => uid('BudgetCategory', c))],
  };
}

export function requestEntity({ id, owner, status, submitterEmail }) {
  return {
    uid: uid('Request', id),
    attrs: {
      ...(owner ? { owner: ref('User', owner) } : {}),
      status,
      submitterEmail: submitterEmail.toLowerCase(),
    },
    parents: [],
  };
}

export function lineItemEntity({ id, request, lifeGroup }) {
  return {
    uid: uid('LineItem', id),
    attrs: { request: ref('Request', request), ...(lifeGroup ? { lifeGroup: ref('LifeGroup', lifeGroup) } : {}) },
    parents: [],
  };
}

/** Schema and policy problems, as strings. Empty means the policy set is sound. */
export function validatePolicies() {
  const ans = cedar.validate({ schema: SCHEMA, policies: { staticPolicies: POLICIES } });
  if (ans.type === 'failure') return ans.errors.map((e) => e.message);
  return [...ans.validationErrors, ...ans.validationWarnings].map((e) => `${e.policyId}: ${e.error.message}`);
}

/** 'allow' or 'deny'. Throws if the request itself is malformed for the schema. */
export function decide({ principal, action, resource, entities }) {
  const ans = cedar.isAuthorized({
    principal, action: uid('Action', action), resource,
    context: {}, schema: SCHEMA, validateRequest: true,
    policies: { staticPolicies: POLICIES }, entities,
  });
  if (ans.type === 'failure') throw new Error(ans.errors.map((e) => e.message).join('; '));
  return ans.response.decision;
}

/**
 * What each kind of account may do at page level. Keys are roles plus the two
 * scopes that are not granted roles: leading a life group, viewing a budget
 * category, and being a legacy
 * shared login. The UI unions the entries that apply to the signed-in person.
 *
 * Union is exact here only because every forbid is of the form "unless in
 * role X" — a second role can only add permissions, never remove them.
 */
export function pageMatrix() {
  const kinds = {
    ...Object.fromEntries(ROLES.map((r) => [r, { roles: [r] }])),
    lifeGroupLeader: { lifeGroups: ['g'] },
    budgetViewer: { budgetCategories: ['2027/c'] },
    legacyShared: { legacyShared: true },
  };
  const matrix = {};
  for (const [kind, spec] of Object.entries(kinds)) {
    const entities = [...baseEntities(['g'], ['2027/c']), userEntity({ id: kind, email: `${kind}@x`, ...spec })];
    matrix[kind] = APP_ACTIONS.filter((action) =>
      decide({ principal: uid('User', kind), action, resource: uid('App', 'chara'), entities }) === 'allow');
  }
  return matrix;
}
