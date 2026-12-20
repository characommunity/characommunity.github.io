import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { ROLE_LABELS } from '../lib/roles';

export default function Home() {
  const { me, can } = useAuth();
  const roles = me?.roles.map((r) => ROLE_LABELS[r]) ?? [];
  if (me?.lifeGroupIds.length) roles.push('Life group leader');
  if (me?.budgetGrants.length) roles.push('Category viewer');

  return (
    <div className="stack">
      <h1>Home</h1>
      {can('submitRequest') && (
        <div className="card">
          <h2>New request</h2>
          <p className="muted">Submit receipts for reimbursement. You can add several at once.</p>
          <Link className="button" to="/new">Start a request</Link>
        </div>
      )}
      {can('submitRequest') && (
        <div className="card">
          <h2>My requests</h2>
          <p className="muted">Check on requests you already submitted, or fix one before finance picks it up.</p>
          <Link className="button secondary" to="/view">See my requests</Link>
        </div>
      )}
      {!can('submitRequest') && can('viewAllRequests') && (
        <div className="card">
          <h2>Requests</h2>
          <p className="muted">Look up any reimbursement request by the submitter's email.</p>
          <Link className="button secondary" to="/view">Find requests</Link>
        </div>
      )}
      {can('useApprovals') && (
        <div className="card">
          <h2>Approvals</h2>
          <p className="muted">Sign off on requests waiting for a pastor.</p>
          <Link className="button secondary" to="/approvals">Open approvals</Link>
        </div>
      )}
      {can('useFinanceQueue') && (
        <div className="card">
          <h2>Finance team</h2>
          <p className="muted">This week's jobs: do expense reports, mark any paid, log offerings.</p>
          <Link className="button" to="/finance">Open this week</Link>
        </div>
      )}
      {can('viewOfferingTotals') && !can('useFinanceQueue') && (
        <div className="card">
          <h2>Offerings</h2>
          <p className="muted">Weekly totals, the average Sunday and the projection for the year.</p>
          <div className="actions">
            {can('logOfferings') && <Link className="button" to="/offerings/log">Log offerings</Link>}
            <Link className="button secondary" to="/offerings">See offerings</Link>
          </div>
        </div>
      )}
      {can('viewBudget') && (
        <div className="card">
          <h2>Budget</h2>
          <p className="muted">Spending against this year's budget, by category and life group.</p>
          <Link className="button secondary" to="/budget">See the budget</Link>
        </div>
      )}
      {can('viewMyBudget') && Boolean(me?.budgetGrants.length) && (
        <div className="card">
          <h2>My budgets</h2>
          <p className="muted">How your {me!.budgetGrants.length === 1 ? 'category is' : 'categories are'} tracking against the budget, and every receipt filed against {me!.budgetGrants.length === 1 ? 'it' : 'them'}.</p>
          <Link className="button" to="/my-budget">See my budgets</Link>
        </div>
      )}
      {can('takeAttendance') && (
        <div className="card">
          <h2>Check-in</h2>
          <p className="muted">Check people off as they arrive at the Sunday service or a members meeting. It saves as you tap.</p>
          <Link className="button" to="/attendance">Start check-in</Link>
        </div>
      )}
      {can('viewAttendance') && (
        <div className="card">
          <h2>Attendance summary</h2>
          <p className="muted">Who has been coming, by quarter and by year.</p>
          <Link className="button secondary" to="/attendance/summary">See the summary</Link>
        </div>
      )}
      {can('manageRoles') && (
        <div className="card">
          <h2>People &amp; roles</h2>
          <p className="muted">Give new accounts access and choose life group leaders.</p>
          <Link className="button secondary" to="/admin/roles">Manage access</Link>
        </div>
      )}
      {can('viewLifeGroupSpending') && !can('viewAllRequests') && (
        <div className="card">
          <h2>My life group</h2>
          <p className="muted">Your group's spending against its budget for each half of the year.</p>
          <Link className="button" to="/life-group">See my life group</Link>
        </div>
      )}
      <p className="muted small">
        Signed in as {me?.fullName ?? me?.email}{roles.length ? ` · ${roles.join(', ')}` : ''}.
      </p>
    </div>
  );
}
