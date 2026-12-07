import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import logoFull from '../assets/logo-full.png';
import { useAuth } from '../lib/auth';
import { MIN_PASSWORD, SHARED_LOGINS, type SharedLogin } from '../lib/roles';

const EXPLAIN: Record<string, string> = {
  invalid_credentials: 'That email and password do not match an account.',
  email_not_confirmed: 'Check your email for the confirmation link first.',
  user_already_exists: 'There is already an account with that email. Sign in instead.',
  weak_password: `Choose a longer password (at least ${MIN_PASSWORD} characters).`,
  over_request_rate_limit: 'Too many attempts. Wait a minute and try again.',
  over_email_send_rate_limit: 'Too many emails sent. Wait a few minutes and try again.',
  signup_disabled: 'New accounts are not open yet. Ask the finance team to create one for you.',
};

type Mode = 'signin' | 'signup' | 'shared';

// People sign in with the shared logins for now; personal accounts are created
// by finance on People & roles. Set to true to let people sign themselves up
// (and turn on "Allow new users to sign up" in Supabase).
const ALLOW_SIGNUP = false;

export default function Login() {
  const { signIn, signUp } = useAuth();
  const nav = useNavigate();
  const [mode, setMode] = useState<Mode>('shared');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [shared, setShared] = useState<SharedLogin>('user');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function switchTo(next: Mode) {
    setMode(next);
    setError(null);
    setNotice(null);
    setPassword('');
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'signup') {
        const { confirmEmail } = await signUp(email, password, name);
        if (confirmEmail) {
          setNotice(`We sent a confirmation link to ${email.trim()}. Open it, then sign in here.`);
          switchTo('signin');
          return;
        }
      } else {
        await signIn(mode === 'shared' ? SHARED_LOGINS[shared].email : email, password);
      }
      nav('/', { replace: true });
    } catch (err) {
      const e = err as { code?: string; message?: string };
      console.error('auth failed', e);
      setError(EXPLAIN[e.code ?? ''] ?? e.message ?? 'Something went wrong.');
      setPassword('');
    } finally {
      setBusy(false);
    }
  }

  const ready = password.length > 0
    && (mode === 'shared' || /^\S+@\S+\.\S+$/.test(email.trim()))
    && (mode !== 'signup' || (name.trim().length >= 2 && password.length >= MIN_PASSWORD));

  return (
    <div className="center">
      <form className="card login" onSubmit={submit}>
        <img className="login-logo" src={logoFull} alt="Chara Community" />
        <h1>{mode === 'signup' ? 'Create an account' : 'Reimbursement'}</h1>
        <p className="muted">
          {mode === 'signup'
            ? 'The finance team will give you access once your account exists.'
            : 'Sign in to submit or review a reimbursement request.'}
        </p>

        {notice && <p className="notice small">{notice}</p>}

        {mode === 'shared' ? (
          <label>
            Shared login
            <select value={shared} onChange={(e) => setShared(e.target.value as SharedLogin)}>
              {(Object.keys(SHARED_LOGINS) as SharedLogin[]).map((k) => (
                <option key={k} value={k}>{SHARED_LOGINS[k].label}</option>
              ))}
            </select>
          </label>
        ) : (
          <>
            {mode === 'signup' && (
              <label>
                Your name
                <input value={name} autoComplete="name" onChange={(e) => setName(e.target.value)} />
              </label>
            )}
            <label>
              Email
              <input type="email" value={email} autoFocus autoComplete="email"
                onChange={(e) => setEmail(e.target.value)} />
            </label>
          </>
        )}

        <label>
          Password
          <input
            type="password"
            value={password}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            onChange={(e) => setPassword(e.target.value)}
          />
          {mode === 'signup' && <span className="hint">At least {MIN_PASSWORD} characters.</span>}
        </label>

        {error && <p className="error">{error}</p>}
        <button disabled={busy || !ready}>
          {busy ? 'One moment…' : mode === 'signup' ? 'Create account' : 'Sign in'}
        </button>

        <div className="login-switch small">
          {mode !== 'signin' && (
            <button type="button" className="link" onClick={() => switchTo('signin')}>Sign in with your own account</button>
          )}
          {mode !== 'shared' && (
            <button type="button" className="link" onClick={() => switchTo('shared')}>Use a shared login</button>
          )}
          {ALLOW_SIGNUP && mode === 'signin' && (
            <button type="button" className="link" onClick={() => switchTo('signup')}>New here? Create an account</button>
          )}
        </div>
      </form>
    </div>
  );
}
