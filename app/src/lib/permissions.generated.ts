// Generated from policies/policies.cedar by scripts/gen-permissions.mjs. Do not edit.

export type PageAction =
  | 'submitRequest'
  | 'useFinanceQueue'
  | 'useApprovals'
  | 'manageRoles'
  | 'manageLifeGroups'
  | 'viewAuditLog'
  | 'viewAllRequests'
  | 'viewLifeGroupSpending'
  | 'viewGiving'
  | 'logOfferings'
  | 'viewOfferingTotals'
  | 'viewBudget'
  | 'manageBudget'
  | 'manageFinanceRole'
  | 'viewChangeLog'
  | 'downloadBackup';

export type AccessKind = 'finance' | 'pastor' | 'leader' | 'submitter' | 'lifeGroupLeader' | 'legacyShared';

export const PAGE_PERMISSIONS: Record<AccessKind, readonly PageAction[]> = {
  finance: [
    'submitRequest',
    'useFinanceQueue',
    'manageRoles',
    'manageLifeGroups',
    'viewAuditLog',
    'viewAllRequests',
    'viewLifeGroupSpending',
    'viewGiving',
    'logOfferings',
    'viewOfferingTotals',
    'viewBudget',
    'manageBudget',
    'manageFinanceRole',
    'viewChangeLog',
    'downloadBackup'
  ],
  pastor: [
    'submitRequest',
    'useApprovals',
    'manageRoles',
    'manageLifeGroups',
    'viewAuditLog',
    'viewAllRequests',
    'viewGiving',
    'logOfferings',
    'viewOfferingTotals',
    'viewBudget',
    'manageBudget'
  ],
  leader: [
    'manageLifeGroups',
    'viewAllRequests',
    'viewOfferingTotals',
    'viewBudget',
    'manageBudget'
  ],
  submitter: [
    'submitRequest'
  ],
  lifeGroupLeader: [
    'viewLifeGroupSpending'
  ],
  legacyShared: [
    'submitRequest',
    'viewAllRequests'
  ],
};
