// The one site (spec §7.3): where the student web's session gate sends a visitor. Pure — the gate passes in the browser
// path (window.location, which keeps the /app prefix that expo-router's usePathname drops) — so every row of the
// routing table is unit-tested, and the no-loop rule with it.
import type { Database } from '@awrad/supabase-client';

import { STUDENT_BASE } from '../pwa/assets';

/** The profile fields the gate decides on. */
export interface WebGateProfile {
  role: Database['public']['Enums']['user_role'];
  is_active: boolean;
  is_tracked: boolean;
}

export interface WebGateInput {
  session: unknown;
  profile: WebGateProfile | null;
  /** True until the session is known and, when signed in, the profile has loaded (or failed to). */
  loading: boolean;
  /** Set when the signed-in user's profile could not be loaded. */
  error?: unknown;
  /** The browser path, /app prefix included. */
  pathname: string;
  /** The query string with its leading `?`, or empty. */
  search: string;
}

/**
 * - render: the gate shows what it shows on native (splash, retry, inactive screen, or the app itself);
 * - navigate: a full navigation out of the student app, to the dashboard or its sign-in page;
 * - notice: the student's tracking is paused — a notice and sign-out, in place.
 */
export type WebGateTarget = { kind: 'render' } | { kind: 'navigate'; to: string } | { kind: 'notice' };

/** The dashboard's root and its sign-in page: the only sign-in page on the web (spec §7.1). */
export const DASHBOARD_HOME = '/';
export const DASHBOARD_LOGIN = '/login';

/** The student app's own login route on the web (an old saved link), which hands over to DASHBOARD_LOGIN (login.tsx). */
export const STUDENT_LOGIN = `${STUDENT_BASE}/login`;

const render: WebGateTarget = { kind: 'render' };

/**
 * Spec §7.3 for a page of the student app:
 * - signed out → the dashboard's /login, with this page (path and query) as `next`; on the student app's own login
 *   route, where that route goes (webLoginTarget: the `next` it was given), so the tabs' gate under it and the route
 *   leave for the same URL whichever hands off first (final fix wave B1), never /login?next=/app/login;
 * - a tracked student, or tracked staff → the app (staff also get «لوحة الإشراف» in Settings);
 * - a student whose tracking is paused → the notice, no redirect;
 * - untracked staff → the dashboard.
 * No cross-boundary navigation unless the role is known: while loading, on a profile that failed to load (or has not
 * arrived), and for an inactive account, it renders in place. So no row can bounce between the two sides.
 */
export function webGateTarget({ session, profile, loading, error, pathname, search }: WebGateInput): WebGateTarget {
  if (loading) return render;
  if (!session) {
    const to = pathname.replace(/\/+$/, '') === STUDENT_LOGIN
      ? webLoginTarget(search)
      : `${DASHBOARD_LOGIN}?next=${encodeURIComponent(pathname + search)}`;
    return { kind: 'navigate', to };
  }
  if (error || !profile) return render;
  if (!profile.is_active) return render;
  if (profile.role === 'student') return profile.is_tracked ? render : { kind: 'notice' };
  return profile.is_tracked ? render : { kind: 'navigate', to: DASHBOARD_HOME };
}

/**
 * The student web's own login route (/app/login, e.g. an old saved link) on the one site: the dashboard's /login,
 * keeping the `next` it was given (the dashboard's safeNext decides what it may be).
 */
export function webLoginTarget(search: string): string {
  const next = new URLSearchParams(search).get('next');
  return next ? `${DASHBOARD_LOGIN}?next=${encodeURIComponent(next)}` : DASHBOARD_LOGIN;
}
