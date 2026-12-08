import type { Session } from '@supabase/supabase-js';
import { cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Slot } from 'expo-router';
import { Linking, Platform, Text } from 'react-native';

import { AuthRouteGuard, SessionGate, StaffOnWebScreen, type GateProfile } from '../src/components/SessionGate';
import { ar } from '../src/messages/ar';

const session = { user: { id: 'u1' } } as unknown as Session;
const profile = (over: Partial<GateProfile> = {}): GateProfile => ({
  role: 'student',
  is_active: true,
  is_tracked: true,
  ...over,
});

type GateProps = Omit<React.ComponentProps<typeof SessionGate>, 'children'>;

async function renderGate(props: GateProps, initialUrl = '/today') {
  const onSignOut = jest.fn();
  const Gate = () => (
    <SessionGate onSignOut={onSignOut} {...props}>
      <Slot />
    </SessionGate>
  );
  const AuthGuard = () => (
    <AuthRouteGuard {...props}>
      <Slot />
    </AuthRouteGuard>
  );
  await renderRouter(
    {
      _layout: () => <Slot />,
      '(auth)/_layout': AuthGuard,
      '(auth)/login': () => <Text>LOGIN-SCREEN</Text>,
      '(tabs)/_layout': Gate,
      '(tabs)/today': () => <Text>TODAY-SCREEN</Text>,
      '(tabs)/settings': () => <Text>SETTINGS-SCREEN</Text>,
    },
    { initialUrl },
  );
  return { onSignOut };
}

describe('SessionGate', () => {
  const savedUrl = process.env.EXPO_PUBLIC_ADMIN_URL;
  beforeEach(() => {
    process.env.EXPO_PUBLIC_ADMIN_URL = 'http://127.0.0.1:3000';
    jest.clearAllMocks();
    // expo-linking's openURL delegates to React Native's Linking.
    jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  });
  afterAll(() => {
    if (savedUrl === undefined) delete process.env.EXPO_PUBLIC_ADMIN_URL;
    else process.env.EXPO_PUBLIC_ADMIN_URL = savedUrl;
  });

  it('shows a loading indicator and no routes while the session is loading', async () => {
    await renderGate({ session: null, profile: null, loading: true });
    expect(screen.getByRole('progressbar')).toBeTruthy();
    expect(screen.queryByText('TODAY-SCREEN')).toBeNull();
    expect(screen.queryByText('LOGIN-SCREEN')).toBeNull();
  });

  it('never shows the tabs between sign-in and the profile arriving', async () => {
    await renderGate({ session, profile: null, loading: false });
    expect(screen.getByRole('progressbar')).toBeTruthy();
    expect(screen.queryByText('TODAY-SCREEN')).toBeNull();
  });

  it('keeps a signed-out visitor on the login screen instead of looping', async () => {
    await renderGate({ session: null, profile: null, loading: false }, '/login');
    expect(await screen.findByText('LOGIN-SCREEN')).toBeTruthy();
  });

  it('sends a signed-in visitor away from the login screen to the app', async () => {
    await renderGate({ session, profile: profile(), loading: false }, '/login');
    expect(await screen.findByText('TODAY-SCREEN')).toBeTruthy();
    expect(screen.queryByText('LOGIN-SCREEN')).toBeNull();
  });

  it('sends a signed-in visitor whose profile failed to load to the app, where retry and sign-out are offered', async () => {
    await renderGate({ session, profile: null, loading: false, error: new Error('x') }, '/login');
    expect(await screen.findByText(ar.auth.profileLoadFailed)).toBeTruthy();
    expect(screen.queryByText('LOGIN-SCREEN')).toBeNull();
    expect(screen.getByRole('button', { name: ar.auth.retry })).toBeTruthy();
    expect(screen.getByRole('button', { name: ar.auth.signOut })).toBeTruthy();
  });

  it('redirects to the login screen when there is no session', async () => {
    await renderGate({ session: null, profile: null, loading: false });
    expect(await screen.findByText('LOGIN-SCREEN')).toBeTruthy();
  });

  it('shows the inactive-account screen with a sign-out button', async () => {
    const { onSignOut } = await renderGate({ session, profile: profile({ is_active: false }), loading: false });
    expect(await screen.findByText(ar.auth.inactiveTitle)).toBeTruthy();
    expect(screen.queryByText('TODAY-SCREEN')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: ar.auth.signOut }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it('shows the staff-on-web screen with the dashboard link for untracked accounts', async () => {
    const { onSignOut } = await renderGate({ session, profile: profile({ is_tracked: false }), loading: false });
    expect(await screen.findByText(ar.auth.staffTitle)).toBeTruthy();
    expect(screen.queryByText('TODAY-SCREEN')).toBeNull();
    await fireEvent.press(screen.getByRole('link', { name: ar.auth.openDashboard }));
    expect(Linking.openURL).toHaveBeenCalledWith('http://127.0.0.1:3000');
    await fireEvent.press(screen.getByRole('button', { name: ar.auth.signOut }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  // OQ-4: the account header lives in the students' Settings; staff (untracked) keep this screen, even by URL.
  it('an untracked account opening Settings by URL still gets the staff-on-web screen', async () => {
    await renderGate({ session, profile: profile({ is_tracked: false }), loading: false }, '/settings');
    expect(await screen.findByText(ar.auth.staffTitle)).toBeTruthy();
    expect(screen.queryByText('SETTINGS-SCREEN')).toBeNull();
  });

  it('inactive wins over untracked', async () => {
    await renderGate({ session, profile: profile({ is_active: false, is_tracked: false }), loading: false });
    expect(await screen.findByText(ar.auth.inactiveTitle)).toBeTruthy();
  });

  it('renders the routes for a tracked, active profile', async () => {
    await renderGate({ session, profile: profile(), loading: false });
    expect(await screen.findByText('TODAY-SCREEN')).toBeTruthy();
  });

  it('offers retry and sign-out when the profile could not be loaded', async () => {
    const onRetry = jest.fn();
    const { onSignOut } = await renderGate({ session, profile: null, loading: false, error: new Error('x'), onRetry });
    expect(await screen.findByText(ar.auth.profileLoadFailed)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: ar.auth.retry }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: ar.auth.signOut }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });
});

/**
 * The one site (spec §7.3): on web the student app is /app on the dashboard's host, so the gate crosses to the dashboard
 * with a full navigation where native shows its own screens. Never while the role is unknown. The hand-off takes this
 * page's place in the history (location.replace, findings r1 F2): Back never returns to a spinner that hands off again.
 */
describe('SessionGate on the one-site web', () => {
  type Win = { location?: unknown; addEventListener?: unknown; removeEventListener?: unknown };
  type PageShow = (event: { persisted: boolean }) => void;
  const win = (globalThis as unknown as { window: Win }).window;
  const savedLocation = Object.getOwnPropertyDescriptor(win, 'location');
  const savedPreview = process.env.EXPO_PUBLIC_PREVIEW;
  let assign: jest.Mock;
  let replace: jest.Mock;
  let reload: jest.Mock;
  let listeners: Record<string, PageShow>;

  function at(pathname: string, search = '') {
    Object.defineProperty(win, 'location', { configurable: true, value: { pathname, search, assign, replace, reload } });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.EXPO_PUBLIC_PREVIEW;
    jest.replaceProperty(Platform, 'OS', 'web');
    jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    assign = jest.fn();
    replace = jest.fn();
    reload = jest.fn();
    listeners = {};
    win.addEventListener = jest.fn((type: string, fn: PageShow) => (listeners[type] = fn));
    win.removeEventListener = jest.fn((type: string, fn: PageShow) => {
      if (listeners[type] === fn) delete listeners[type];
    });
    at('/app/today');
  });
  afterEach(async () => {
    await cleanup(); // unmount first: the gate removes its pageshow listener with the mock below
    jest.restoreAllMocks();
    delete win.addEventListener;
    delete win.removeEventListener;
    if (savedLocation) Object.defineProperty(win, 'location', savedLocation);
    else delete win.location;
    if (savedPreview === undefined) delete process.env.EXPO_PUBLIC_PREVIEW;
    else process.env.EXPO_PUBLIC_PREVIEW = savedPreview;
  });

  async function renderWebGate(props: Omit<React.ComponentProps<typeof SessionGate>, 'children'>) {
    const onSignOut = jest.fn();
    const view = await render(
      <SessionGate onSignOut={onSignOut} {...props}>
        <Text>APP</Text>
      </SessionGate>,
    );
    return { onSignOut, unmount: view.unmount };
  }

  it('signed out: goes to the one sign-in page with this page as next, showing only the spinner', async () => {
    at('/app/log/daily/2026-12-01', '?from=link');
    await renderWebGate({ session: null, profile: null, loading: false });
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith('/login?next=%2Fapp%2Flog%2Fdaily%2F2026-12-01%3Ffrom%3Dlink');
    expect(screen.getByRole('progressbar')).toBeTruthy();
    expect(screen.queryByText('APP')).toBeNull();
  });

  it('a hand-off takes this page\'s place in the history: replace, never assign (Back does not return to it)', async () => {
    await renderWebGate({ session: null, profile: null, loading: false });
    at('/app/today'); // another page: one hand-off per page (below)
    await renderWebGate({ session, profile: profile({ role: 'admin', is_tracked: false }), loading: false });
    expect(replace.mock.calls).toEqual([['/login?next=%2Fapp%2Ftoday'], ['/']]);
    expect(assign).not.toHaveBeenCalled();
  });

  // Findings r1 I2 (Task 6): a deep link (/app/log/…) mounts the tabs' gate (the root stack's anchor) under the page's
  // own. Both decide alike; if both navigated, the second load of /login would wipe a form already being filled in.
  it('two gates on one page hand off once', async () => {
    at('/app/log/daily/2026-12-01');
    await render(
      <>
        <SessionGate session={null} profile={null} loading={false}>
          <Text>TABS</Text>
        </SessionGate>
        <SessionGate session={null} profile={null} loading={false}>
          <Text>LOG</Text>
        </SessionGate>
      </>,
    );
    expect(replace.mock.calls).toEqual([['/login?next=%2Fapp%2Flog%2Fdaily%2F2026-12-01']]);
  });

  it('a page that has handed off does not hand off again when the gate decides anew', async () => {
    const view = await render(
      <SessionGate session={null} profile={null} loading={false}>
        <Text>APP</Text>
      </SessionGate>,
    );
    await view.rerender(
      <SessionGate session={session} profile={profile({ role: 'admin', is_tracked: false })} loading={false}>
        <Text>APP</Text>
      </SessionGate>,
    );
    expect(replace.mock.calls).toEqual([['/login?next=%2Fapp%2Ftoday']]);
  });

  it('a page restored from the back-forward cache reloads, so the gate decides afresh (e.g. after a sign-out)', async () => {
    const { unmount } = await renderWebGate({ session, profile: profile(), loading: false });
    expect(screen.getByText('APP')).toBeTruthy();
    listeners.pageshow!({ persisted: false });
    expect(reload).not.toHaveBeenCalled();
    listeners.pageshow!({ persisted: true });
    expect(reload).toHaveBeenCalledTimes(1);
    await unmount();
    expect(listeners.pageshow).toBeUndefined();
  });

  it.each(['supervisor', 'admin'] as const)('an untracked %s goes to the dashboard', async (role) => {
    await renderWebGate({ session, profile: profile({ role, is_tracked: false }), loading: false });
    expect(replace).toHaveBeenCalledWith('/');
    expect(screen.getByRole('progressbar')).toBeTruthy();
    expect(screen.queryByText('APP')).toBeNull();
    expect(screen.queryByText(ar.auth.staffTitle)).toBeNull();
  });

  it.each(['supervisor', 'admin'] as const)('a tracked %s uses the student app', async (role) => {
    await renderWebGate({ session, profile: profile({ role }), loading: false });
    expect(screen.getByText('APP')).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  it('a tracked student uses the student app', async () => {
    await renderWebGate({ session, profile: profile(), loading: false });
    expect(screen.getByText('APP')).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  it('a student whose tracking is paused sees the notice with sign-out, and is not redirected', async () => {
    expect(ar.auth.trackingPaused).toBe('متابعتك متوقّفة الآن؛ تواصل مع مشرفك.');
    const { onSignOut } = await renderWebGate({ session, profile: profile({ is_tracked: false }), loading: false });
    expect(screen.getByText(ar.auth.trackingPaused)).toBeTruthy();
    expect(screen.queryByText('APP')).toBeNull();
    expect(screen.queryByText(ar.auth.staffTitle)).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: ar.auth.signOut }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
  });

  it('while loading: the spinner, and no navigation', async () => {
    await renderWebGate({ session: null, profile: null, loading: true });
    expect(screen.getByRole('progressbar')).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  it('the static render (`expo export`, no window): the spinner, and no decision', async () => {
    jest.replaceProperty(globalThis as unknown as { window: unknown }, 'window', undefined);
    await renderWebGate({ session: null, profile: null, loading: true });
    expect(screen.getByRole('progressbar')).toBeTruthy();
  });

  it('a profile that failed to load: retry and sign-out in place, and no navigation', async () => {
    await renderWebGate({ session, profile: null, loading: false, error: new Error('offline') });
    expect(screen.getByText(ar.auth.profileLoadFailed)).toBeTruthy();
    expect(screen.getByRole('button', { name: ar.auth.retry })).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  it('an inactive account (an untracked admin even): the inactive screen in place, and no navigation', async () => {
    await renderWebGate({ session, profile: profile({ role: 'admin', is_active: false, is_tracked: false }), loading: false });
    expect(screen.getByText(ar.auth.inactiveTitle)).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  // Final fix wave B2: a dev server without the base path (`expo start --web`) serves the app at the root, where the
  // dashboard's /login is this app's own login route. Outside /app the gate keeps the in-app screens, as preview does.
  it('outside /app (a dev server without the base path): the in-app screens, no hand-off and no reload', async () => {
    at('/today');
    await renderWebGate({ session, profile: profile({ role: 'admin', is_tracked: false }), loading: false });
    expect(screen.getByText(ar.auth.staffTitle)).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
    expect(listeners.pageshow).toBeUndefined();
  });

  it('outside /app, signed out: this app\'s own login screen (an in-app redirect), not the dashboard\'s /login', async () => {
    at('/today');
    await renderGate({ session: null, profile: null, loading: false }, '/today');
    expect(screen.getByText('LOGIN-SCREEN')).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  it('preview mode keeps its in-app screens: no navigation (there is no dashboard beside it)', async () => {
    process.env.EXPO_PUBLIC_PREVIEW = '1';
    await renderWebGate({ session, profile: profile({ role: 'admin', is_tracked: false }), loading: false });
    expect(screen.getByText(ar.auth.staffTitle)).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
    expect(listeners.pageshow).toBeUndefined();
  });

  it('«افتح اللوحة» on web is the relative dashboard root, not the configured absolute URL', async () => {
    const savedUrl = process.env.EXPO_PUBLIC_ADMIN_URL;
    process.env.EXPO_PUBLIC_ADMIN_URL = 'https://awrad.example';
    try {
      await render(<StaffOnWebScreen onSignOut={jest.fn()} />);
      await fireEvent.press(screen.getByRole('link', { name: ar.auth.openDashboard }));
      expect(assign).toHaveBeenCalledWith('/');
      expect(Linking.openURL).not.toHaveBeenCalled();
    } finally {
      if (savedUrl === undefined) delete process.env.EXPO_PUBLIC_ADMIN_URL;
      else process.env.EXPO_PUBLIC_ADMIN_URL = savedUrl;
    }
  });
});
