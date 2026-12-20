import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { isSharedEmail, type Role } from './roles';
import { setOperator } from './operator';
import { PAGE_PERMISSIONS, type AccessKind, type PageAction } from './permissions.generated';

export type Me = {
  id: string;
  email: string;
  fullName: string | null;
  roles: Role[];
  lifeGroupIds: string[];
  /** Budget categories this person was given to view, by year. */
  budgetGrants: { year: number; category: string }[];
  /** One of the three pre-RBAC shared logins. */
  legacyShared: boolean;
  /** Any account several people share (the legacy three, or welcome@). */
  sharedLogin: boolean;
  /** Signed in with a temporary password finance sent them. */
  mustChangePassword: boolean;
};

type AuthState = {
  session: Session | null;
  me: Me | null;
  loading: boolean;
  /** Page-level permission, from the Cedar policies. The database enforces the real thing. */
  can: (action: PageAction) => boolean;
  /** Signed in, but finance has not granted anything yet. */
  pending: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, fullName: string) => Promise<{ confirmEmail: boolean }>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
};

const Ctx = createContext<AuthState | null>(null);

async function loadMe(session: Session): Promise<Me> {
  const uid = session.user.id;
  // Roles come from the database, not the client: editing local state can
  // reveal a page, but every read and write behind it is checked by RLS.
  const [profile, roles, groups, grants] = await Promise.all([
    supabase.from('profiles').select('email, full_name, legacy_shared, must_change_password').eq('id', uid).maybeSingle(),
    supabase.from('user_roles').select('role').eq('user_id', uid),
    supabase.from('life_group_leaders').select('life_group_id').eq('user_id', uid),
    supabase.from('budget_viewers').select('year, category').eq('user_id', uid),
  ]);
  return {
    id: uid,
    email: (profile.data?.email ?? session.user.email ?? '').toLowerCase(),
    fullName: profile.data?.full_name ?? null,
    roles: (roles.data ?? []).map((r) => r.role as Role),
    lifeGroupIds: (groups.data ?? []).map((g) => g.life_group_id as string),
    budgetGrants: (grants.data ?? []).map((g) => ({ year: g.year as number, category: g.category as string })),
    legacyShared: Boolean(profile.data?.legacy_shared),
    sharedLogin: Boolean(profile.data?.legacy_shared) || isSharedEmail(String(profile.data?.email ?? '')),
    mustChangePassword: Boolean(profile.data?.must_change_password),
  };
}

function kindsOf(me: Me): AccessKind[] {
  return [
    ...me.roles,
    ...(me.lifeGroupIds.length ? ['lifeGroupLeader' as const] : []),
    ...(me.budgetGrants.length ? ['budgetViewer' as const] : []),
    ...(me.legacyShared ? ['legacyShared' as const] : []),
  ];
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (!data.session) setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  // Signed out is only known once getSession() has answered (it sets loading
  // false itself then). Deciding it here, on the first render before the saved
  // session has loaded, sent every page reload to /login and then home.
  const refresh = useCallback(async () => {
    if (!session) { setMe(null); return; }
    try {
      const loaded = await loadMe(session);
      // Audit rows name whoever acted. A personal account already knows that;
      // only the shared logins have to ask (OperatorGate).
      if (!loaded.sharedLogin) setOperator(loaded.fullName ?? loaded.email);
      setMe(loaded);
    } finally {
      setLoading(false);
    }
  }, [session]);

  // Keyed on the user, not the session object: token refreshes swap the session
  // every hour and should not reload roles or flash the loading screen.
  const uid = session?.user.id;
  useEffect(() => { refresh(); }, [uid]); // eslint-disable-line react-hooks/exhaustive-deps

  const value = useMemo<AuthState>(() => {
    const allowed = new Set(me ? kindsOf(me).flatMap((k) => PAGE_PERMISSIONS[k]) : []);
    return {
      session,
      me,
      loading: loading || Boolean(session && !me),
      can: (action) => allowed.has(action),
      pending: Boolean(me && kindsOf(me).length === 0),
      async signIn(email, password) {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
      },
      async signUp(email, password, fullName) {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { full_name: fullName.trim() },
            emailRedirectTo: window.location.origin,
          },
        });
        if (error) throw error;
        // With email confirmation on, there is no session until they click the link.
        return { confirmEmail: !data.session };
      },
      async signOut() {
        await supabase.auth.signOut();
        setMe(null);
      },
      refresh,
    };
  }, [session, me, loading, refresh]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used inside <AuthProvider>');
  return v;
}
