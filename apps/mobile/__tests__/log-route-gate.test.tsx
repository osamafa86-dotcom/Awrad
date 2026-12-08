// Spec §7.3, «any /app/... page»: a past day or week opened by its link (an old saved link after the one-site move,
// spec Review Focus 1) is gated on web like the tabs; native keeps the screen as it was.
import { cleanup, render, screen } from '@testing-library/react-native';
import { Platform, Text } from 'react-native';

import LogDetailScreen from '../app/log/[period]/[date]';
import { ar } from '../src/messages/ar';

let mockSession: unknown = null;
let mockProfile: unknown = null;
jest.mock('../src/hooks/SessionProvider', () => ({
  useAppSession: () => ({
    session: mockSession,
    profile: mockProfile,
    loading: false,
    error: null,
    signOut: jest.fn(),
    refreshProfile: jest.fn(),
  }),
}));
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useLocalSearchParams: () => ({ period: 'daily', date: '2026-12-01' }),
}));
jest.mock('../src/components/LogDetailView', () => ({
  LogDetailView: ({ period, date }: { period: string; date: string }) => {
    const { Text: T } = jest.requireActual('react-native');
    return <T>{`LOG ${period} ${date}`}</T>;
  },
}));

type Win = { location?: unknown; addEventListener?: unknown; removeEventListener?: unknown };
const win = (globalThis as unknown as { window: Win }).window;
const savedLocation = Object.getOwnPropertyDescriptor(win, 'location');
const savedPreview = process.env.EXPO_PUBLIC_PREVIEW;
let assign: jest.Mock;
let replace: jest.Mock;

beforeEach(() => {
  delete process.env.EXPO_PUBLIC_PREVIEW;
  mockSession = null;
  mockProfile = null;
  assign = jest.fn();
  replace = jest.fn();
  win.addEventListener = jest.fn();
  win.removeEventListener = jest.fn();
  Object.defineProperty(win, 'location', {
    configurable: true,
    value: { pathname: '/app/log/daily/2026-12-01', search: '', assign, replace },
  });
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

describe('a past day or week by its link', () => {
  test('web, signed out: goes to the one sign-in page and comes back to this day', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    await render(<LogDetailScreen />);
    expect(replace).toHaveBeenCalledWith('/login?next=%2Fapp%2Flog%2Fdaily%2F2026-12-01');
    expect(assign).not.toHaveBeenCalled();
    expect(screen.queryByText('LOG daily 2026-12-01')).toBeNull();
  });

  test('web, a tracked student: the day', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    mockSession = { user: { id: 'u1' } };
    mockProfile = { role: 'student', is_active: true, is_tracked: true };
    await render(<LogDetailScreen />);
    expect(screen.getByText('LOG daily 2026-12-01')).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  test('web, a student whose tracking is paused: the notice, not the day', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    mockSession = { user: { id: 'u1' } };
    mockProfile = { role: 'student', is_active: true, is_tracked: false };
    await render(<LogDetailScreen />);
    expect(screen.getByText(ar.auth.trackingPaused)).toBeTruthy();
    expect(screen.queryByText('LOG daily 2026-12-01')).toBeNull();
  });

  test('web outside /app (a dev server without the base path): the screen as without the one site, no hand-off', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    Object.defineProperty(win, 'location', {
      configurable: true,
      value: { pathname: '/log/daily/2026-12-01', search: '', assign, replace },
    });
    await render(<LogDetailScreen />);
    expect(screen.getByText('LOG daily 2026-12-01')).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  test('native: the screen as before, whatever the session', async () => {
    await render(
      <>
        <Text>native</Text>
        <LogDetailScreen />
      </>,
    );
    expect(screen.getByText('LOG daily 2026-12-01')).toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
  });
});
