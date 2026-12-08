import { Platform } from 'react-native';

import { STUDENT_BASE } from '../pwa/assets';

/** A browser path inside the student app: STUDENT_BASE itself or below it (not /apple, not the dashboard's /APP/…). */
export function isStudentPath(pathname: string): boolean {
  return pathname === STUDENT_BASE || pathname.startsWith(`${STUDENT_BASE}/`);
}

/**
 * The student web on the one site (spec §7): the web build outside preview, under /app. There the app is /app on the
 * dashboard's host: the dashboard's /login is the only sign-in page, and the session gate crosses to the dashboard with
 * full navigations. Native keeps its own login screen; preview mode (EXPO_PUBLIC_PREVIEW=1, dev-only) has no dashboard
 * beside it and keeps its in-app screens.
 * Final fix wave B2: a dev server without the base path (`expo start --web`) serves the routes at the root, where /login
 * is this app's own login route, which would hand off to /login — itself — forever. Outside /app the web renders as it
 * does without the one site. `expo export` renders each route in Node, without a window: that is the production
 * build, served under /app, so it stays the one site and the exported HTML is unchanged.
 */
export function isOneSiteWeb(): boolean {
  // Read literally so Expo inlines it at build time.
  if (Platform.OS !== 'web' || process.env.EXPO_PUBLIC_PREVIEW === '1') return false;
  if (typeof window === 'undefined') return true;
  return isStudentPath(window.location?.pathname ?? '');
}

/**
 * The pages that have handed off, by their Location (one per document). A page leaves once: a deep link (/app/log/…)
 * mounts the tabs' gate under the page's own (the root stack's anchor), and /app/login mounts it under the login route;
 * each would navigate, and a second navigation to /login would load it again over a form already being filled in
 * (findings r1 I2, Task 6), or leave for another URL (final fix wave B1). A decision that changes after the hand-off
 * (the session arriving late) is moot: the page is already on its way out.
 */
const handedOff = new WeakSet<object>();

/**
 * The one-site web leaves this page for `to` (the dashboard, or its /login): a full navigation, since the dashboard is
 * another app on the same host, that takes this page's place in the history (findings r1 F2), so Back never returns to
 * a page that would hand off again. Once per page: the first hand-off wins and any later one is dropped (false).
 */
export function handOffOnce(to: string): boolean {
  const here = window.location;
  if (handedOff.has(here)) return false;
  handedOff.add(here);
  here.replace(to);
  return true;
}

/**
 * DOM attributes that react-native-web understands but React Native's types do not declare (`aria-level`, `dir`,
 * `tabIndex`, `onKeyDown`…). Spread onto a component; on native it adds nothing.
 */
export function webOnly(props: Record<string, unknown>): object {
  return Platform.OS === 'web' ? props : {};
}

/**
 * Heading level for an `accessibilityRole="header"` element (QA-20): react-native-web renders a header without a
 * level as <h1>, so every habit and section title was an h1. One h1 per screen (its title), h2 below it.
 */
export function headingLevel(level: 1 | 2 | 3): object {
  return webOnly({ 'aria-level': level });
}

/** Content column on wide screens (QA-16): the student web app no longer stretches edge to edge at 1280. */
export const CONTENT_MAX_WIDTH = 720;

/** Spread into a content container's style to centre it at {@link CONTENT_MAX_WIDTH}. */
export const contentColumn = { width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' } as const;
