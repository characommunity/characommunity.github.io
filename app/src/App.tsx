import { Suspense, lazy, useEffect, useState } from 'react';
import { supabase } from './lib/supabase.ts';
import { Navigate, NavLink, Outlet, Route, Routes, Link, useLocation, useNavigate } from 'react-router-dom';
import logoMark from './assets/logo-mark.png';
import { AuthProvider, useAuth } from './lib/auth.tsx';
import OperatorGate from './components/OperatorGate.tsx';
import { clearOperator, getOperator, setOperator } from './lib/operator.ts';
import type { PageAction } from './lib/permissions.generated.ts';
import { MIN_PASSWORD } from './lib/roles.ts';
import Login from './routes/Login.tsx';
import Home from './routes/Home.tsx';
import NewRequest from './routes/NewRequest.tsx';
import ViewExisting from './routes/ViewExisting.tsx';
import RequestDetail from './routes/RequestDetail.tsx';

// The admin screens pull in pdf-lib and the blank form; keep that off the
// critical path for submitters, who never generate a PDF.
const AdminQueue = lazy(() => import('./routes/AdminQueue.tsx'));
const AdminDetail = lazy(() => import('./routes/AdminDetail.tsx'));
const PastorQueue = lazy(() => import('./routes/PastorQueue.tsx'));
const ReviewSession = lazy(() => import('./routes/ReviewSession.tsx'));
const AdminRoles = lazy(() => import('./routes/AdminRoles.tsx'));
const AdminSettings = lazy(() => import('./routes/AdminSettings.tsx'));
const FinanceTeam = lazy(() => import('./routes/FinanceTeam.tsx'));
const Income = lazy(() => import('./routes/Income.tsx'));
const LifeGroup = lazy(() => import('./routes/LifeGroup.tsx'));
const Activity = lazy(() => import('./routes/Activity.tsx'));
const AuditTrail = lazy(() => import('./routes/AuditTrail.tsx'));
const Backup = lazy(() => import('./routes/Backup.tsx'));
const OfferingsLog = lazy(() => import('./routes/OfferingsLog.tsx'));
const OfferingsSummary = lazy(() => import('./routes/OfferingsSummary.tsx'));
const RecurringGiving = lazy(() => import('./routes/RecurringGiving.tsx'));
const Budget = lazy(() => import('./routes/Budget.tsx'));
const Ledger = lazy(() => import('./routes/Ledger.tsx'));
const BudgetSetup = lazy(() => import('./routes/BudgetSetup.tsx'));
const YearCompare = lazy(() => import('./routes/YearCompare.tsx'));
const MyBudget = lazy(() => import('./routes/MyBudget.tsx'));
const Attendance = lazy(() => import('./routes/Attendance.tsx'));
const AttendanceSummary = lazy(() => import('./routes/AttendanceSummary.tsx'));

function SideNav({ open }: { open: boolean }) {
  const { can, me } = useAuth();
  // Finance can open anything, but "My budgets" only means something to someone given categories.
  const hasGrants = Boolean(me?.budgetGrants.length);
  const item = ({ isActive }: { isActive: boolean }) => `navlink${isActive ? ' on' : ''}`;
  // Sections appear only when they have something in them for this person.
  const sections: { title?: string; links: [boolean, string, string, boolean?][] }[] = [
    { links: [[true, '/', 'Home', true]] },
    { title: 'Requests', links: [
      [can('submitRequest'), '/new', 'New request'],
      [can('submitRequest') || can('viewAllRequests'), '/view', can('submitRequest') ? 'My requests' : 'Requests'],
      [can('useApprovals'), '/approvals', 'Approvals'],
    ] },
    { title: 'Finance', links: [
      [can('useFinanceQueue'), '/finance', 'Finance team', true],
      [can('useFinanceQueue'), '/admin', 'Finance queue', true],
      [can('viewBudget'), '/summary', 'Summary'],
      [can('viewBudget'), '/dashboard', 'Dashboard'],
    ] },
    { title: 'Budget', links: [
      [can('viewBudget'), '/budget', 'Budget overview', true],
      [can('viewMyBudget') && hasGrants, '/my-budget', 'My budgets'],
      [can('manageBudget'), '/budget/setup', 'Budget setup'],
      [can('viewBudget') || can('viewLifeGroupSpending'), '/life-group', can('viewBudget') ? 'Life groups' : 'My life group'],
    ] },
    { title: 'Offerings', links: [
      [can('viewOfferingTotals'), '/offerings', 'Offering summary', true],
      [can('logOfferings'), '/offerings/log', 'Log offerings'],
      [can('logOfferings'), '/offerings/recurring', 'Recurring giving'],
      [can('viewBudget'), '/income', 'Other income'],
    ] },
    { title: 'Welcoming', links: [
      [can('takeAttendance'), '/attendance', 'Sunday check-in', true],
      [can('viewAttendance'), '/attendance/summary', 'Attendance summary'],
    ] },
    { title: 'Admin', links: [
      [can('manageRoles'), '/admin/roles', 'People & roles'],
      [can('manageLifeGroups'), '/admin/settings', 'Admin settings'],
      [can('viewAuditLog'), '/activity', 'Activity'],
      [can('viewChangeLog'), '/admin/audit', 'Audit trail'],
      [can('downloadBackup'), '/admin/backup', 'Backup'],
    ] },
  ];
  return (
    <nav id="sidenav" className={`sidenav${open ? ' open' : ''}`} aria-label="Sections">
      {sections.map(({ title, links }) => {
        const shown = links.filter(([ok]) => ok);
        if (!shown.length) return null;
        return (
          <div key={title ?? 'top'} role="group" aria-label={title}>
            {title && <div className="nav-section">{title}</div>}
            {shown.map(([, to, label, end]) => (
              <NavLink key={to} to={to} end={end} className={item}>{label}</NavLink>
            ))}
          </div>
        );
      })}
    </nav>
  );
}

function Header({ menuOpen, onToggleMenu }: { menuOpen: boolean; onToggleMenu: () => void }) {
  const { signOut, me } = useAuth();
  const nav = useNavigate();
  const operator = getOperator();

  function rename() {
    const next = window.prompt('Who is using this login?', operator ?? '');
    if (next && next.trim().length >= 2) { setOperator(next); nav(0); }
  }

  return (
    <header className="bar">
      <div className="bar-left">
        {/* The logo doubles as the menu button on narrow screens. */}
        <button
          type="button"
          className="hamburger"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen}
          aria-controls="sidenav"
          onClick={onToggleMenu}
        >
          <img src={logoMark} alt="" />
          <svg viewBox="0 0 20 14" width="18" height="13" aria-hidden="true">
            {menuOpen
              ? <><line x1="3" y1="2" x2="17" y2="12" /><line x1="17" y1="2" x2="3" y2="12" /></>
              : <><line x1="1" y1="2" x2="19" y2="2" /><line x1="1" y1="7" x2="19" y2="7" />
                 <line x1="1" y1="12" x2="19" y2="12" /></>}
          </svg>
        </button>
        <Link to="/" className="brand">
          <img src={logoMark} alt="Chara Community" />
          <span>Chara Community</span>
        </Link>
      </div>
      <div className="bar-right">
        {me?.sharedLogin && operator
          ? <button className="link" onClick={rename} title="Change who is using this login">{operator}</button>
          : me && <span className="dim">{me.fullName ?? me.email}</span>}
        <button
          className="link"
          onClick={async () => { clearOperator(); await signOut(); nav('/login', { replace: true }); }}
        >
          Sign out
        </button>
      </div>
    </header>
  );
}

function Shell() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();

  // Navigating closes the drawer, so a tap on a link does not leave it hanging open.
  useEffect(() => { setMenuOpen(false); }, [pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <Header menuOpen={menuOpen} onToggleMenu={() => setMenuOpen((o) => !o)} />
      <div className="layout">
        {menuOpen && <div className="nav-backdrop" onClick={() => setMenuOpen(false)} />}
        <SideNav open={menuOpen} />
        <main className="wrap">
          <Suspense fallback={<p className="muted">Loading…</p>}><Outlet /></Suspense>
        </main>
      </div>
    </>
  );
}

/** Signed in, but finance has not given this account any access yet. */
function PendingAccess() {
  const { me, refresh, signOut } = useAuth();
  const nav = useNavigate();
  return (
    <div className="center">
      <div className="card login">
        <h1>Almost there</h1>
        <p className="muted">
          Your account is set up. The finance team needs to give it access before you
          can submit or view anything — let them know you have signed up.
        </p>
        <p className="muted small">Signed in as <code>{me?.email}</code></p>
        <button onClick={() => refresh()}>Check again</button>
        <button className="link" onClick={async () => { await signOut(); nav('/login', { replace: true }); }}>
          Sign out
        </button>
      </div>
    </div>
  );
}

/** First sign-in with a password finance sent: replace it before anything else. */
function ChoosePassword() {
  const { me, refresh } = useAuth();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ok = password.length >= MIN_PASSWORD && password === again;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.updateUser({ password });
    if (err) { setError(err.message); setBusy(false); return; }
    await supabase.rpc('password_changed');
    await refresh();
  }

  return (
    <div className="center">
      <form className="card login" onSubmit={save}>
        <h1>Choose your password</h1>
        <p className="muted">You signed in with a temporary password. Pick one only you know.</p>
        <p className="muted small">Account: <code>{me?.email}</code></p>
        <label>New password
          <input type="password" autoComplete="new-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
          <span className="hint">At least {MIN_PASSWORD} characters.</span>
        </label>
        <label>Type it again
          <input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
        </label>
        {again && password !== again && <p className="error">The two passwords do not match.</p>}
        {error && <p className="error">{error}</p>}
        <button disabled={!ok || busy}>{busy ? 'Saving…' : 'Save password'}</button>
      </form>
    </div>
  );
}

/**
 * Nothing below this renders without a session. `need` hides pages the Cedar
 * policy does not grant; the data behind them is guarded by RLS regardless.
 */
function Protected({ need }: { need?: PageAction | PageAction[] }) {
  const { session, me, loading, pending, can } = useAuth();
  if (loading) return <p className="center muted">Loading…</p>;
  if (!session) return <Navigate to="/login" replace />;
  if (me?.mustChangePassword) return <ChoosePassword />;
  if (pending) return <PendingAccess />;
  const needs = need === undefined ? [] : Array.isArray(need) ? need : [need];
  if (needs.length && !needs.some(can)) return <Navigate to="/" replace />;
  // A shared staff login must say who is using it so the audit log names a person.
  const needsName = me?.sharedLogin && (me.roles.includes('finance') || me.roles.includes('pastor') || me.roles.includes('welcomer'));
  return needsName ? <OperatorGate><Shell /></OperatorGate> : <Shell />;
}

function LoginGate() {
  const { session, loading } = useAuth();
  if (loading) return <p className="center muted">Loading…</p>;
  return session ? <Navigate to="/" replace /> : <Login />;
}

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<LoginGate />} />
        <Route element={<Protected />}>
          <Route path="/" element={<Home />} />
          <Route path="/request/:id" element={<RequestDetail />} />
        </Route>
        <Route element={<Protected need="submitRequest" />}>
          <Route path="/new" element={<NewRequest />} />
        </Route>
        <Route element={<Protected need={['submitRequest', 'viewAllRequests']} />}>
          <Route path="/view" element={<ViewExisting />} />
        </Route>
        <Route element={<Protected need="useApprovals" />}>
          <Route path="/approvals" element={<PastorQueue />} />
        </Route>
        <Route element={<Protected need="useFinanceQueue" />}>
          <Route path="/finance" element={<FinanceTeam />} />
          <Route path="/admin" element={<AdminQueue />} />
          <Route path="/admin/review" element={<ReviewSession />} />
          <Route path="/admin/:id" element={<AdminDetail />} />
        </Route>
        <Route element={<Protected need="logOfferings" />}>
          <Route path="/offerings/log" element={<OfferingsLog />} />
          <Route path="/offerings/recurring" element={<RecurringGiving />} />
        </Route>
        <Route element={<Protected need="viewOfferingTotals" />}>
          <Route path="/offerings" element={<OfferingsSummary />} />
        </Route>
        <Route element={<Protected need="viewBudget" />}>
          <Route path="/budget" element={<Budget />} />
          <Route path="/summary" element={<Ledger />} />
          <Route path="/dashboard" element={<YearCompare />} />
          {/* Old addresses, kept so saved links still work. */}
          <Route path="/ledger" element={<Navigate to="/summary" replace />} />
          <Route path="/compare" element={<Navigate to="/dashboard" replace />} />
          <Route path="/income" element={<Income />} />
        </Route>
        <Route element={<Protected need="manageBudget" />}>
          <Route path="/budget/setup" element={<BudgetSetup />} />
        </Route>
        <Route element={<Protected need="takeAttendance" />}>
          <Route path="/attendance" element={<Attendance />} />
        </Route>
        <Route element={<Protected need="viewAttendance" />}>
          <Route path="/attendance/summary" element={<AttendanceSummary />} />
        </Route>
        <Route element={<Protected need="viewMyBudget" />}>
          <Route path="/my-budget" element={<MyBudget />} />
        </Route>
        <Route element={<Protected need={['viewBudget', 'viewLifeGroupSpending']} />}>
          <Route path="/life-group" element={<LifeGroup />} />
        </Route>
        <Route element={<Protected need="downloadBackup" />}>
          <Route path="/admin/backup" element={<Backup />} />
        </Route>
        <Route element={<Protected need="viewChangeLog" />}>
          <Route path="/admin/audit" element={<AuditTrail />} />
        </Route>
        <Route element={<Protected need="viewAuditLog" />}>
          <Route path="/activity" element={<Activity />} />
        </Route>
        <Route element={<Protected need="manageRoles" />}>
          <Route path="/admin/roles" element={<AdminRoles />} />
        </Route>
        <Route element={<Protected need="manageLifeGroups" />}>
          <Route path="/admin/settings" element={<AdminSettings />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  );
}
