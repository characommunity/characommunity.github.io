import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { ROLE_LABELS } from '../lib/roles';

export default function Home() {
  const { me, can } = useAuth();
  const roles = me?.roles.map((r) => ROLE_LABELS[r]) ?? [];
  if (me?.lifeGroupIds.length) roles.push('Life group leader');

  return (
    <div className="stack">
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
          <h2>Finance queue</h2>
          <p className="muted">Review requests, fill the form, mark them paid.</p>
          <Link className="button secondary" to="/admin">Open queue</Link>
        </div>
      )}
      {can('logOfferings') && (
        <div className="card">
          <h2>Log offerings</h2>
          <p className="muted">Enter this Sunday's envelopes, one giver at a time.</p>
          <Link className="button secondary" to="/offerings/log">Start logging</Link>
        </div>
      )}
      {can('viewOfferingTotals') && !can('logOfferings') && (
        <div className="card">
          <h2>Offerings</h2>
          <p className="muted">Weekly totals, the average Sunday and the projection for the year.</p>
          <Link className="button secondary" to="/offerings">See offerings</Link>
        </div>
      )}
      {can('viewBudget') && (
        <div className="card">
          <h2>Budget</h2>
          <p className="muted">Spending against this year's budget, by category and life group.</p>
          <Link className="button secondary" to="/budget">See the budget</Link>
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
          <h2>Your life group</h2>
          <p className="muted">Your group's spending against its budget will show up here soon.</p>
        </div>
      )}
      <p className="muted small">
        Signed in as {me?.fullName ?? me?.email}{roles.length ? ` · ${roles.join(', ')}` : ''}.
      </p>
    </div>
  );
}
