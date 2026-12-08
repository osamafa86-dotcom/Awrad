import { Platform } from 'react-native';

/**
 * The student web on the one site (spec §7): the web build outside preview. There the app is /app on the dashboard's
 * host: the dashboard's /login is the only sign-in page, and the session gate crosses to the dashboard with full
 * navigations. Native keeps its own login screen; preview mode (EXPO_PUBLIC_PREVIEW=1, dev-only) has no dashboard
 * beside it and keeps its in-app screens.
 */
export function isOneSiteWeb(): boolean {
  // Read literally so Expo inlines it at build time.
  return Platform.OS === 'web' && process.env.EXPO_PUBLIC_PREVIEW !== '1';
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
