import type { Session } from '@supabase/supabase-js';
import type { Database } from '@awrad/supabase-client';
import { useCallback, useEffect, useRef, useState } from 'react';

import { clearDrafts } from '../lib/drafts';
import { unregisterThisDevice } from '../lib/notifications';
import { supabase } from '../lib/supabase';
import { isOneSiteWeb } from '../lib/web';
import { DASHBOARD_LOGIN } from '../lib/webGate';

export type Profile = Database['public']['Tables']['profiles']['Row'];

export interface SessionState {
  session: Session | null;
  profile: Profile | null;
  /** True until we know who the user is AND (when signed in) their profile has loaded. */
  loading: boolean;
  error: unknown;
}

export interface UseSession extends SessionState {
  signOut(): Promise<void>;
  refreshProfile(): Promise<void>;
}

const INITIAL: SessionState = { session: null, profile: null, loading: true, error: null };

/** Auth session + the signed-in user's `profiles` row. Call once near the root. */
export function useSession(): UseSession {
  const [state, setState] = useState<SessionState>(INITIAL);
  const userId = useRef<string | null>(null);
  const mounted = useRef(true);
  /** One-site web: this page signed out and is leaving for the dashboard's /login (see signOut). */
  const leaving = useRef(false);

  const loadProfile = useCallback(async (uid: string) => {
    let data: Profile | null = null;
    let error: unknown = null;
    try {
      ({ data, error } = await supabase.from('profiles').select('*').eq('id', uid).single());
    } catch (thrown) {
      error = thrown; // a network failure must not leave `loading` stuck
    }
    // Ignore a result for a user who has since signed out or been replaced.
    if (!mounted.current || userId.current !== uid) return;
    setState((s) => ({ ...s, profile: error ? null : data, error: error ?? null, loading: false }));
  }, []);

  useEffect(() => {
    mounted.current = true;
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      if (!next) {
        // This page's own sign-out on the one-site web: it is leaving for /login, so the gate is not told — it would
        // leave first, for /login?next=<this page>. Any other end of the session (another tab) reaches the gate.
        if (leaving.current) return;
        userId.current = null;
        setState({ session: null, profile: null, loading: false, error: null });
        return;
      }
      const uid = next.user.id;
      if (uid === userId.current) {
        // USER_UPDATED, TOKEN_REFRESHED or a repeated SIGNED_IN (a password change's re-check) for the same user: keep
        // the profile and stay out of the loading state, so the screen is not swapped for the splash; swap the session.
        setState((s) => ({ ...s, session: next }));
        return;
      }
      userId.current = uid;
      setState({ session: next, profile: null, loading: true, error: null });
      // Never call supabase from inside this callback synchronously (it can deadlock auth).
      setTimeout(() => void loadProfile(uid), 0);
    });
    return () => {
      mounted.current = false;
      data.subscription.unsubscribe();
    };
  }, [loadProfile]);

  const refreshProfile = useCallback(async () => {
    if (!userId.current) return;
    // Retrying after a failed load shows the loading state again; a quiet refresh does not.
    setState((s) => (s.error ? { ...s, loading: true, error: null } : s));
    await loadProfile(userId.current);
  }, [loadProfile]);

  /**
   * Final review mobile I1 + I3 (a shared family phone): before the session goes, this device stops receiving the
   * student's reminders (its own push_tokens row, deletable under RLS only while signed in) and their unsaved drafts
   * leave with them. Both are best effort: a failure (offline) never keeps the student signed in.
   * auth-js keeps the session when the server cannot be told (offline: an error result, or a throw); this device signs
   * out anyway, with the local scope, which removes the session before it asks the server (findings r1 F3).
   * One-site web (spec §7.4): signing out clears the shared cookies, then lands on the dashboard's /login, in the
   * signed-in page's place in the history, so Back cannot show it to whoever uses the browser next.
   */
  const signOut = useCallback(async () => {
    const uid = userId.current;
    try {
      await unregisterThisDevice(uid);
    } catch {
      // The row stays until Expo reports the token dead; signing out still goes ahead.
    }
    await clearDrafts(uid);
    const toLogin = isOneSiteWeb();
    leaving.current = toLogin;
    try {
      let ended = false;
      try {
        ended = !(await supabase.auth.signOut()).error;
      } catch {
        // Unreachable: sign out of this device below.
      }
      if (!ended) await supabase.auth.signOut({ scope: 'local' });
    } finally {
      if (toLogin) window.location.replace(DASHBOARD_LOGIN);
    }
  }, []);

  return { ...state, signOut, refreshProfile };
}
