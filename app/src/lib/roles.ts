/** Supabase Auth's minimum password length for this project. Keep the two in step. */
export const MIN_PASSWORD = 12;

/** Granted by finance on the Roles page. Mirrors public.user_roles.role. */
export type Role = 'finance' | 'pastor' | 'leader' | 'submitter' | 'welcomer';

export const ROLES: Role[] = ['finance', 'pastor', 'leader', 'submitter', 'welcomer'];

export const ROLE_LABELS: Record<Role, string> = {
  finance: 'Admin – finance',
  pastor: 'Admin – pastor',
  leader: 'Leadership team',
  submitter: 'Submitter',
  welcomer: 'Welcoming team',
};

export const ROLE_HINTS: Record<Role, string> = {
  finance: 'Reviews and pays requests, assigns roles.',
  pastor: 'Signs off on requests.',
  leader: 'Sees all spending; cannot submit or change anything.',
  submitter: 'Files reimbursement requests and sees their own.',
  welcomer: 'Takes Sunday attendance and sees the attendance summary. Nothing about money.',
};

// The three shared logins from before individual accounts. Still accepted until
// everyone has moved over; see "Use a shared login" on the sign-in page.
const DOMAIN = import.meta.env.VITE_LOGIN_DOMAIN ?? 'characommunity.org';

export type SharedLogin = 'user' | 'pastor' | 'admin' | 'welcome';

export const SHARED_LOGINS: Record<SharedLogin, { email: string; label: string }> = {
  user: { email: `finance.user@${DOMAIN}`, label: 'Submitter' },
  pastor: { email: `finance.pastor@${DOMAIN}`, label: 'Pastor' },
  admin: { email: `finance.admin@${DOMAIN}`, label: 'Finance / Admin' },
  // Not a legacy login: an ordinary account with only the welcomer role, shared
  // by the welcoming team. Finance creates it on People & roles.
  welcome: { email: `welcoming@${DOMAIN}`, label: 'Welcoming team' },
};

/** Accounts several people sign in to, so the app asks who is at the keyboard. */
export const isSharedEmail = (email: string) =>
  Object.values(SHARED_LOGINS).some((l) => l.email.toLowerCase() === email.toLowerCase());
