import type { Session } from '@supabase/supabase-js';
import * as Linking from 'expo-linking';
import { Redirect } from 'expo-router';
import { useEffect, type ReactNode } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';

import { useTheme } from '../lib/theme';
import { isOneSiteWeb } from '../lib/web';
import { DASHBOARD_HOME, webGateTarget, type WebGateProfile, type WebGateTarget } from '../lib/webGate';
import { ar } from '../messages/ar';
import { AuthScreen } from './AuthScreen';
import { Button } from './Button';

/** The profile fields the guard decides on. */
export type GateProfile = WebGateProfile;

export interface SessionGateProps {
  session: Session | null;
  profile: GateProfile | null;
  loading: boolean;
  /** Set when the profile row could not be loaded for a signed-in user. */
  error?: unknown;
  onRetry?: () => void;
  onSignOut?: () => void;
  children: ReactNode;
}

export function AccountInactiveScreen({ onSignOut }: { onSignOut: () => void }) {
  return (
    <AuthScreen brand={false} title={ar.auth.inactiveTitle} subtitle={ar.auth.inactiveBody}>
      <Button variant="secondary" label={ar.auth.signOut} onPress={onSignOut} />
    </AuthScreen>
  );
}

/** The dashboard for an untracked account: native opens the configured site; on web it is this site's root (spec §7.6). */
export function StaffOnWebScreen({ onSignOut }: { onSignOut: () => void }) {
  // Read literally so Expo inlines it at build time.
  const adminUrl = process.env.EXPO_PUBLIC_ADMIN_URL;
  const openDashboard =
    Platform.OS === 'web'
      ? () => window.location.assign(DASHBOARD_HOME)
      : adminUrl
        ? () => void Linking.openURL(adminUrl)
        : null;
  return (
    <AuthScreen brand={false} title={ar.auth.staffTitle} subtitle={ar.auth.staffBody}>
      {openDashboard ? <Button role="link" label={ar.auth.openDashboard} onPress={openDashboard} /> : null}
      <Button variant="secondary" label={ar.auth.signOut} onPress={onSignOut} />
    </AuthScreen>
  );
}

/** Spec §7.3: a student whose tracking is paused stays in the student app, told why, with sign-out (one-site web). */
export function TrackingPausedScreen({ onSignOut }: { onSignOut: () => void }) {
  return (
    <AuthScreen brand={false} title={ar.auth.trackingPaused}>
      <Button variant="secondary" label={ar.auth.signOut} onPress={onSignOut} />
    </AuthScreen>
  );
}

function ProfileErrorScreen({ onRetry, onSignOut }: { onRetry: () => void; onSignOut: () => void }) {
  return (
    <AuthScreen brand={false} title={ar.auth.profileLoadFailed}>
      <Button label={ar.auth.retry} onPress={onRetry} />
      <Button variant="secondary" label={ar.auth.signOut} onPress={onSignOut} />
    </AuthScreen>
  );
}

export function Splash() {
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bgBrand }}>
      <ActivityIndicator accessible accessibilityRole="progressbar" accessibilityLabel={ar.auth.loading} size="large" color={colors.textOnBrand} />
    </View>
  );
}

const noop = () => {};

/**
 * The pages that have handed off, by their Location (one per document). A page leaves once: a deep link (/app/log/…)
 * mounts the tabs' gate under the page's own (the root stack's anchor) and both decide alike, and a second navigation
 * to the same /login would load it again over a form already being filled in (findings r1 I2, Task 6). A decision that
 * changes after the hand-off (the session arriving late) is moot: the page is already on its way out.
 */
const handedOff = new WeakSet<object>();

/**
 * The one-site web's decision for this page (spec §7.3), or null on native and in preview, which keep their in-app
 * screens. A `navigate` target is followed with a full navigation (the dashboard is another app on the same host) that
 * takes this page's place in the history (findings r1 F2): Back never returns to a spinner that would hand off again.
 * One hand-off per page, however many gates it mounts (handedOff).
 * Meanwhile the gate shows the splash. The browser path is read here, so the decision itself stays pure. `expo export`
 * renders each route in Node, without a window: there the session is still loading, so no decision is due (null).
 */
function useWebGate(props: Pick<SessionGateProps, 'session' | 'profile' | 'loading' | 'error'>): WebGateTarget | null {
  const oneSite = isOneSiteWeb() && typeof window !== 'undefined';
  const target = oneSite
    ? webGateTarget({ ...props, pathname: window.location.pathname, search: window.location.search })
    : null;
  const leaveFor = target?.kind === 'navigate' ? target.to : null;
  useEffect(() => {
    if (!leaveFor || handedOff.has(window.location)) return;
    handedOff.add(window.location);
    window.location.replace(leaveFor);
  }, [leaveFor]);
  // A page restored from the back-forward cache runs no effect again: it would keep what it showed when it was left —
  // a spinner whose hand-off already happened, or the signed-in screen of someone who has since signed out (a shared
  // device). Reload it, so the session is read and the gate decides afresh.
  useEffect(() => {
    if (!oneSite) return;
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, [oneSite]);
  return target;
}

/**
 * Wraps the `(auth)` routes: a signed-in visitor has no business on the login screens (loop-free: tabs bounce to login
 * only when `!session`). On the one-site web the login route itself hands over to the dashboard's /login (login.tsx),
 * and a signed-in visitor goes on to the tabs, where SessionGate decides by role.
 */
export function AuthRouteGuard({
  session,
  loading,
  children,
}: Pick<SessionGateProps, 'session' | 'loading' | 'children'> & { profile?: unknown }) {
  if (loading) return <Splash />;
  // Any session leaves the login screens; SessionGate then shows splash, notice or the retry screen.
  if (session) return <Redirect href="/(tabs)/today" />;
  return <>{children}</>;
}

/**
 * Guards the signed-in app (`(tabs)`); mount it inside a navigator so its Redirect can fire.
 * Decides what a signed-in/out visitor may see. Nothing from the app renders until the profile is
 * known: signed in without a profile (and no error) is still "loading", so tabs never flash.
 * On the one-site web the role decides first (useWebGate): signed out → the dashboard's /login, untracked staff → the
 * dashboard, a paused student → the notice; loading, a failed profile and an inactive account stay in place as below.
 */
export function SessionGate({ session, profile, loading, error, onRetry, onSignOut, children }: SessionGateProps) {
  const signOut = onSignOut ?? noop;
  const web = useWebGate({ session, profile, loading, error });
  if (web?.kind === 'navigate') return <Splash />;
  if (web?.kind === 'notice') return <TrackingPausedScreen onSignOut={signOut} />;
  if (loading) return <Splash />;
  if (!session) return <Redirect href="/(auth)/login" />;
  if (!profile) {
    return error ? <ProfileErrorScreen onRetry={onRetry ?? noop} onSignOut={signOut} /> : <Splash />;
  }
  if (!profile.is_active) return <AccountInactiveScreen onSignOut={signOut} />;
  if (!profile.is_tracked) return <StaffOnWebScreen onSignOut={signOut} />;
  return <>{children}</>;
}
