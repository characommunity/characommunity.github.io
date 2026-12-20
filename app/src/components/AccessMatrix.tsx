import { PAGE_PERMISSIONS, type AccessKind, type PageAction } from '../lib/permissions.generated';
import { ROLE_LABELS } from '../lib/roles';

// Every action needs a label here, or the build fails: a new permission cannot
// appear in the policy without showing up in this table.
const ACTIONS: Record<PageAction, string> = {
  submitRequest: 'File reimbursement requests',
  useFinanceQueue: 'Review requests, generate forms, mark paid',
  useApprovals: 'Approve and sign requests',
  viewAllRequests: 'See every request, with payee details',
  viewLifeGroupSpending: "See their own life group's spending",
  logOfferings: 'Log offerings',
  viewGiving: 'See who gave what',
  viewOfferingTotals: 'See offering totals (no names)',
  viewBudget: 'See budget, summary and dashboard',
  manageBudget: 'Set up budgets, record other income',
  manageRoles: 'Add people, assign roles, reset passwords',
  manageFinanceRole: 'Give or remove the finance role',
  manageLifeGroups: 'Manage life groups (Admin settings)',
  viewAuditLog: 'Read the activity log',
  viewChangeLog: 'See the full audit trail and sign-ins',
  downloadBackup: 'Download a full backup',
  viewMyBudget: 'See the budget and spending of categories given to them',
  takeAttendance: 'Check people in on Sunday, add and archive people',
  viewAttendance: 'See the attendance summary by quarter and year',
  combineRequests: 'Combine one person\'s open requests onto one form (up to 4 items)',
};

const KINDS: { kind: AccessKind; label: string }[] = [
  { kind: 'finance', label: ROLE_LABELS.finance },
  { kind: 'pastor', label: ROLE_LABELS.pastor },
  { kind: 'leader', label: ROLE_LABELS.leader },
  { kind: 'submitter', label: ROLE_LABELS.submitter },
  { kind: 'welcomer', label: ROLE_LABELS.welcomer },
  { kind: 'lifeGroupLeader', label: 'Life group leader' },
  { kind: 'budgetViewer', label: 'Category viewer' },
  { kind: 'legacyShared', label: 'Shared login' },
];

/**
 * Who may do what, straight from the Cedar policy (policies/policies.cedar) —
 * the same source the menus use and the database rules are tested against.
 */
export default function AccessMatrix({ counts }: { counts: Record<AccessKind, number> }) {
  return (
    <div className="card scroll">
      <h2>What each kind of access allows</h2>
      <p className="muted small">
        Generated from the access policy, so it always matches what the app and database enforce.
        People with several roles get everything their roles allow.
      </p>
      <table className="list matrix">
        <thead>
          <tr>
            <th>Permission</th>
            {KINDS.map(({ kind, label }) => (
              <th key={kind} className="num">{label}<span className="dim">{counts[kind]} {counts[kind] === 1 ? 'person' : 'people'}</span></th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(Object.keys(ACTIONS) as PageAction[]).map((a) => (
            <tr key={a}>
              <td data-label="">{ACTIONS[a]}</td>
              {KINDS.map(({ kind, label }) => {
                const ok = PAGE_PERMISSIONS[kind].includes(a);
                return (
                  <td key={kind} data-label={label} className={`num${ok ? ' yes' : ''}`}>
                    {ok ? <span aria-label="allowed">✓</span> : <span className="faint" aria-label="not allowed">—</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="facts muted small">
        <li>Everyone sees the requests they filed, and can edit them until finance picks them up.</li>
        <li>Life group leaders see only the group chosen for them under Leads life group.</li>
        <li>Category viewers see only the categories given to them under Budget access, in every year, including who was paid but never their address.</li>
        <li>Shared logins also get the role they were moved onto (finance, pastor or submitter).</li>
        <li>An account with no role, group or category sees nothing.</li>
      </ul>
    </div>
  );
}
