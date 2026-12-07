/** Supabase Auth's minimum password length for this project. Keep the two in step. */
export const MIN_PASSWORD = 12;

/** Granted by finance on the Roles page. Mirrors public.user_roles.role. */
export type Role = 'finance' | 'pastor' | 'leader' | 'submitter';

export const ROLES: Role[] = ['finance', 'pastor', 'leader', 'submitter'];

export const ROLE_LABELS: Record<Role, string> = {
  finance: 'Admin – finance',
  pastor: 'Admin – pastor',
  leader: 'Leadership team',
  submitter: 'Submitter',
};

export const ROLE_HINTS: Record<Role, string> = {
  finance: 'Reviews and pays requests, assigns roles.',
  pastor: 'Signs off on requests.',
  leader: 'Sees all spending; cannot submit or change anything.',
  submitter: 'Files reimbursement requests and sees their own.',
};

// The three shared logins from before individual accounts. Still accepted until
// everyone has moved over; see "Use a shared login" on the sign-in page.
const DOMAIN = import.meta.env.VITE_LOGIN_DOMAIN ?? 'characommunity.org';

export type SharedLogin = 'user' | 'pastor' | 'admin';

export const SHARED_LOGINS: Record<SharedLogin, { email: string; label: string }> = {
  user: { email: `finance.user@${DOMAIN}`, label: 'Submitter' },
  pastor: { email: `finance.pastor@${DOMAIN}`, label: 'Pastor' },
  admin: { email: `finance.admin@${DOMAIN}`, label: 'Finance / Admin' },
};
