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
  | 'downloadBackup'
  | 'viewMyBudget'
  | 'takeAttendance'
  | 'viewAttendance'
  | 'combineRequests';

export type AccessKind = 'finance' | 'pastor' | 'leader' | 'submitter' | 'welcomer' | 'lifeGroupLeader' | 'budgetViewer' | 'legacyShared';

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
    'downloadBackup',
    'viewMyBudget',
    'takeAttendance',
    'viewAttendance',
    'combineRequests'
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
    'manageBudget',
    'takeAttendance',
    'viewAttendance'
  ],
  leader: [
    'manageLifeGroups',
    'viewAllRequests',
    'viewOfferingTotals',
    'viewBudget',
    'manageBudget',
    'takeAttendance',
    'viewAttendance'
  ],
  submitter: [
    'submitRequest'
  ],
  welcomer: [
    'takeAttendance',
    'viewAttendance'
  ],
  lifeGroupLeader: [
    'viewLifeGroupSpending'
  ],
  budgetViewer: [
    'viewMyBudget'
  ],
  legacyShared: [
    'submitRequest',
    'viewAllRequests'
  ],
};
