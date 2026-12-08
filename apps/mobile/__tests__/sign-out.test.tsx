import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session } from '@supabase/supabase-js';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { useSession } from '../src/hooks/useSession';
import { DEVICE_TOKEN_KEY } from '../src/lib/notifications';

// Final review mobile I1 + I3: signing out on a shared phone must stop the signed-out student's reminders on this
// device (delete this device's push_tokens row, by its own token, while the session can still do it under RLS) and
// take their unsaved drafts with them — before the session is cleared.
type AuthCb = (event: string, session: Session | null) => void;
let mockAuthCb: AuthCb | undefined;
const order: string[] = [];
/** What each next auth.signOut() does, in turn (then it succeeds): a result, or an Error it throws. */
const mockSignOutResults: Array<{ error: unknown } | Error> = [];
const mockDeletes: Array<Record<string, unknown>> = [];

jest.mock('expo-notifications', () => ({
  getPermissionsAsync: async () => ({ status: 'granted' }),
  getExpoPushTokenAsync: async () => ({ data: 'ExponentPushToken[fresh]' }),
}));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { eas: { projectId: 'proj-1' } } } },
}));
jest.mock('../src/lib/supabase', () => ({
  supabase: {
    auth: {
      onAuthStateChange: (cb: AuthCb) => {
        mockAuthCb = cb;
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      },
      signOut: async (options?: { scope?: string }) => {
        order.push(options?.scope ? `auth.signOut ${options.scope}` : 'auth.signOut');
        const result = mockSignOutResults.shift() ?? { error: null };
        if (result instanceof Error) throw result;
        // As supabase-js does: the session is removed and the listeners hear SIGNED_OUT before signOut resolves —
        // unless the server could not be told, when it keeps the session and returns the error.
        if (!result.error) mockAuthCb?.('SIGNED_OUT', null);
        return result;
      },
      getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }),
    },
    from: (table: string) => {
      if (table === 'push_tokens') {
        const filters: Record<string, unknown> = {};
        const chain = {
          delete: () => chain,
          eq: (column: string, value: unknown) => {
            filters[column] = value;
            return chain;
          },
          then: (resolve: (r: { error: null }) => unknown) => {
            order.push('push_tokens.delete');
            mockDeletes.push({ ...filters });
            return Promise.resolve({ error: null }).then(resolve);
          },
        };
        return chain;
      }
      return {
        select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'u1', is_active: true }, error: null }) }) }),
      };
    },
  },
}));

const session = { user: { id: 'u1' } } as unknown as Session;

async function signedIn() {
  const hook = await renderHook(() => useSession());
  await act(() => mockAuthCb!('INITIAL_SESSION', session));
  await waitFor(() => expect(hook.result.current.profile).not.toBeNull());
  return hook;
}

beforeEach(async () => {
  order.length = 0;
  mockDeletes.length = 0;
  mockSignOutResults.length = 0;
  await AsyncStorage.clear();
  jest.replaceProperty(Platform, 'OS', 'ios');
});
afterEach(() => jest.restoreAllMocks());

describe('signOut', () => {
  test("deletes only this device's token row, then clears the session", async () => {
    await AsyncStorage.setItem(DEVICE_TOKEN_KEY, 'ExponentPushToken[dev]');
    const { result } = await signedIn();
    await act(() => result.current.signOut());
    expect(mockDeletes).toEqual([{ user_id: 'u1', token: 'ExponentPushToken[dev]' }]);
    expect(order).toEqual(['push_tokens.delete', 'auth.signOut']);
  });

  test("removes the user's drafts (and old unkeyed ones) but not another user's", async () => {
    await AsyncStorage.multiSet([
      ['draft:u1:daily:2026-11-26', '{"note":"خاص"}'],
      ['draft:u1:weekly:2026-11-22', '{}'],
      ['draft:daily:2026-11-25', '{}'],
      ['draft:u2:daily:2026-11-26', '{}'],
    ]);
    const { result } = await signedIn();
    await act(() => result.current.signOut());
    const drafts = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith('draft:'));
    expect(drafts).toEqual(['draft:u2:daily:2026-11-26']);
  });

  // Spec §7.4 and the comment on signOut (findings r1 F3): auth-js keeps the session when the server cannot be told.
  test('a sign-out the server could not be told of still ends the session on this device', async () => {
    mockSignOutResults.push({ error: { name: 'AuthRetryableFetchError', status: 0 } });
    const { result } = await signedIn();
    await act(() => result.current.signOut());
    expect(order.filter((step) => step.startsWith('auth.'))).toEqual(['auth.signOut', 'auth.signOut local']);
    expect(result.current.session).toBeNull();
  });

  test('a sign-out that throws still ends the session on this device', async () => {
    mockSignOutResults.push(new Error('fetch failed'));
    const { result } = await signedIn();
    await act(() => result.current.signOut());
    expect(order.filter((step) => step.startsWith('auth.'))).toEqual(['auth.signOut', 'auth.signOut local']);
    expect(result.current.session).toBeNull();
  });

  test('a failing token delete does not keep the student signed in', async () => {
    await AsyncStorage.setItem(DEVICE_TOKEN_KEY, 'ExponentPushToken[dev]');
    const { supabase } = jest.requireMock('../src/lib/supabase') as {
      supabase: { from: (t: string) => unknown };
    };
    const original = supabase.from;
    supabase.from = (table: string) => {
      if (table === 'push_tokens') throw new Error('offline');
      return (original as (t: string) => unknown)(table);
    };
    try {
      const { result } = await signedIn();
      await act(() => result.current.signOut());
      expect(order).toEqual(['auth.signOut']);
    } finally {
      supabase.from = original;
    }
  });
});

/**
 * The one site (spec §7.4): signing out of the student web clears the shared cookies and lands on the dashboard's
 * /login — not on /login?next=<this page>, which the gate would choose on its own on seeing the session go.
 */
describe('signOut on the one-site web', () => {
  type Win = { location?: unknown };
  const win = (globalThis as unknown as { window: Win }).window;
  const savedLocation = Object.getOwnPropertyDescriptor(win, 'location');
  const savedPreview = process.env.EXPO_PUBLIC_PREVIEW;
  let assign: jest.Mock;
  let replace: jest.Mock;

  beforeEach(() => {
    delete process.env.EXPO_PUBLIC_PREVIEW;
    jest.replaceProperty(Platform, 'OS', 'web');
    assign = jest.fn();
    replace = jest.fn((to: string) => order.push(`replace ${to}`));
    Object.defineProperty(win, 'location', {
      configurable: true,
      value: { pathname: '/app/settings', search: '', assign, replace },
    });
  });
  afterEach(() => {
    if (savedLocation) Object.defineProperty(win, 'location', savedLocation);
    else delete win.location;
    if (savedPreview === undefined) delete process.env.EXPO_PUBLIC_PREVIEW;
    else process.env.EXPO_PUBLIC_PREVIEW = savedPreview;
  });

  test('goes to /login once the session is gone, and the gate is not told first (no detour via next)', async () => {
    const { result } = await signedIn();
    await act(() => result.current.signOut());
    // replace (findings r1 F2): the signed-in page leaves the history, so Back cannot show it to the next person.
    expect(order).toEqual(['auth.signOut', 'replace /login']);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(assign).not.toHaveBeenCalled();
    // The page is leaving: the signed-in screen stays until it does, rather than the gate reacting to the sign-out.
    expect(result.current.session).not.toBeNull();
  });

  test('a sign-out the server could not be told of ends the session here, then still goes to /login', async () => {
    mockSignOutResults.push({ error: { name: 'AuthRetryableFetchError', status: 0 } });
    const { result } = await signedIn();
    await act(() => result.current.signOut());
    expect(order.filter((step) => !step.startsWith('push_tokens'))).toEqual([
      'auth.signOut',
      'auth.signOut local',
      'replace /login',
    ]);
  });

  test('a session ended elsewhere (another tab) still reaches the gate', async () => {
    const { result } = await signedIn();
    await act(() => mockAuthCb!('SIGNED_OUT', null));
    expect(result.current.session).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  test('outside /app (a dev server without the base path) signs out in place, as without the one site', async () => {
    Object.defineProperty(win, 'location', { configurable: true, value: { pathname: '/settings', search: '', assign, replace } });
    const { result } = await signedIn();
    await act(() => result.current.signOut());
    expect(replace).not.toHaveBeenCalled();
    expect(result.current.session).toBeNull();
  });

  test('preview mode signs out in place, as before', async () => {
    process.env.EXPO_PUBLIC_PREVIEW = '1';
    const { result } = await signedIn();
    await act(() => result.current.signOut());
    expect(replace).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
    expect(result.current.session).toBeNull();
  });
});
