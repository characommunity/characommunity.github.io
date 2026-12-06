// Generated from policies/policies.cedar by scripts/gen-permissions.mjs. Do not edit.

export type PageAction =
  | 'submitRequest'
  | 'useFinanceQueue'
  | 'useApprovals'
  | 'manageRoles'
  | 'manageLifeGroups'
  | 'viewAuditLog'
  | 'viewAllRequests'
  | 'viewLifeGroupSpending';

export type AccessKind = 'finance' | 'pastor' | 'leader' | 'submitter' | 'lifeGroupLeader' | 'legacyShared';

export const PAGE_PERMISSIONS: Record<AccessKind, readonly PageAction[]> = {
  finance: [
    'submitRequest',
    'useFinanceQueue',
    'manageRoles',
    'manageLifeGroups',
    'viewAuditLog',
    'viewAllRequests',
    'viewLifeGroupSpending'
  ],
  pastor: [
    'submitRequest',
    'useApprovals',
    'viewAuditLog',
    'viewAllRequests'
  ],
  leader: [
    'viewAllRequests'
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
