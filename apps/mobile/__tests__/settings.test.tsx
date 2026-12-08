import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';

import AsyncStorage from '@react-native-async-storage/async-storage';

import SettingsScreen from '../app/(tabs)/settings';
import { resetSettingsCache } from '../src/hooks/useSettings';
import { DEVICE_TOKEN_KEY, registerForPush } from '../src/lib/notifications';
import { ar } from '../src/messages/ar';
import { fakeDb, fakeProfile, resetFakeDb, USER_ID } from './helpers/today-fixture';

// --- mutable test state, read by the mocks below -------------------------------------------------
const mockDb = {
  profile: {
    ...fakeProfile,
    username: 'anas.t' as string | null,
    group_id: fakeProfile.group_id as string | null,
    reminder_time: null as string | null,
    weekly_reminder: true,
    timezone: null as string | null,
  },
  pushTokens: [] as Array<Record<string, unknown>>,
  deletionOpen: false,
  failProfileUpdate: false,
  failPushRead: false,
  profileUpdates: [] as Array<Record<string, unknown>>,
  upserts: [] as Array<{ row: Record<string, unknown>; options: unknown }>,
  deletes: [] as Array<Record<string, unknown>>,
  email: 'anas.t@users.awrad.local' as string | undefined,
};
const mockSignInWithPassword = jest.fn();
const mockUpdateUser = jest.fn();
const mockSignOut = jest.fn();
const mockRefreshProfile = jest.fn().mockResolvedValue(undefined);
const mockRequestDeletion = jest.fn();
const mockOpenURL = jest.fn();
const mockOpenSettings = jest.fn();
const mockGetPerms = jest.fn();
const mockRequestPerms = jest.fn();
const mockGetToken = jest.fn();
const mockNavigate = jest.fn();
// The latest focus callback Settings registered: a test runs it and then its cleanup to simulate leaving the tab.
let mockFocusCb: (() => void | (() => void)) | null = null;
jest.mock('expo-router', () => ({
  router: { navigate: (...a: unknown[]) => mockNavigate(...a) },
  useFocusEffect: (cb: () => void | (() => void)) => {
    mockFocusCb = cb;
  },
}));

jest.mock('../src/lib/supabase', () => {
  const f = jest.requireActual('./helpers/today-fixture');
  const mk = (table: string) => {
    if (table === 'profiles') {
      return {
        update: (p: Record<string, unknown>) => {
          mockDb.profileUpdates.push(p);
          return {
            eq: async () => ({ data: null, error: mockDb.failProfileUpdate ? { message: 'boom' } : null }),
          };
        },
      };
    }
    if (table === 'push_tokens') {
      const filters: Record<string, unknown> = {};
      let deleting = false;
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          return chain;
        },
        limit: async () => {
          if (mockDb.failPushRead) throw new Error('offline');
          const rows = mockDb.pushTokens.filter((t) => !('token' in filters) || t.token === filters.token);
          return { data: rows, error: null };
        },
        upsert: async (row: Record<string, unknown>, options: unknown) => {
          mockDb.upserts.push({ row, options });
          return { error: null };
        },
        delete: () => {
          deleting = true;
          return chain;
        },
        then: (resolve: (r: { error: null }) => unknown) => {
          if (deleting) mockDb.deletes.push({ ...filters });
          return Promise.resolve({ error: null }).then(resolve);
        },
      };
      return chain;
    }
    if (table === 'deletion_requests') {
      const chain = {
        select: () => chain,
        eq: () => chain,
        is: () => chain,
        limit: async () => ({ data: mockDb.deletionOpen ? [{ id: 'd-1' }] : [], error: null }),
      };
      return chain;
    }
    return f.fakeSupabase.from(table);
  };
  return {
    supabase: {
      from: mk,
      auth: {
        getSession: async () => ({ data: { session: { user: { id: f.USER_ID } } } }),
        signInWithPassword: (...a: unknown[]) => mockSignInWithPassword(...a),
        updateUser: (...a: unknown[]) => mockUpdateUser(...a),
      },
    },
  };
});
jest.mock('../src/hooks/SessionProvider', () => ({
  useAppSession: () => ({
    session: { user: { id: 'u-1', email: mockDb.email } },
    profile: mockDb.profile,
    loading: false,
    error: null,
    signOut: mockSignOut,
    refreshProfile: mockRefreshProfile,
  }),
}));
jest.mock('@awrad/supabase-client', () => ({
  requestAccountDeletion: (...a: unknown[]) => mockRequestDeletion(...a),
}));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { version: '1.2.3', extra: { eas: { projectId: 'proj-1' } } } },
}));
jest.mock('expo-linking', () => ({
  openURL: (...a: unknown[]) => mockOpenURL(...a),
  openSettings: (...a: unknown[]) => mockOpenSettings(...a),
}));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: (...a: unknown[]) => mockGetPerms(...a),
  requestPermissionsAsync: (...a: unknown[]) => mockRequestPerms(...a),
  getExpoPushTokenAsync: (...a: unknown[]) => mockGetToken(...a),
  setNotificationChannelAsync: jest.fn(),
  AndroidImportance: { DEFAULT: 3 },
}));
jest.mock('@react-native-community/datetimepicker', () => {
  const { Pressable: P, Text: T } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: (props: { onChange: (e: unknown, d?: Date) => void }) => (
      <P testID="time-picker" onPress={() => props.onChange({ type: 'set' }, new Date(2026, 0, 1, 20, 30))}>
        <T>picker</T>
      </P>
    ),
  };
});

const sw = (name: string) => screen.getByRole('switch', { name });
const toggle = async (name: string, value: boolean) => {
  await fireEvent(sw(name), 'valueChange', value);
  await act(async () => {}); // let the awaited update / refresh settle
};

async function renderSettings() {
  const utils = await render(<SettingsScreen />);
  await screen.findByText(ar.settings.reminders);
  // let the initial push-token / deletion-request reads settle
  await act(async () => {});
  return utils;
}

const savedUrl = process.env.EXPO_PUBLIC_ADMIN_URL;

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  resetFakeDb();
  resetSettingsCache();
  mockDb.profile = { ...fakeProfile, username: 'anas.t', reminder_time: null, weekly_reminder: true, timezone: null };
  mockDb.pushTokens = [];
  mockDb.deletionOpen = false;
  mockDb.failProfileUpdate = false;
  mockDb.failPushRead = false;
  mockDb.profileUpdates = [];
  mockDb.upserts = [];
  mockDb.deletes = [];
  mockDb.email = 'anas.t@users.awrad.local';
  mockSignInWithPassword.mockResolvedValue({ data: {}, error: null });
  mockUpdateUser.mockResolvedValue({ data: {}, error: null });
  process.env.EXPO_PUBLIC_ADMIN_URL = 'http://127.0.0.1:3000';
  mockGetPerms.mockResolvedValue({ status: 'undetermined' });
  mockRequestPerms.mockResolvedValue({ status: 'granted' });
  mockGetToken.mockResolvedValue({ data: 'ExponentPushToken[abc]' });
  mockRequestDeletion.mockResolvedValue('d-1');
});
afterEach(() => {
  if (savedUrl === undefined) delete process.env.EXPO_PUBLIC_ADMIN_URL;
  else process.env.EXPO_PUBLIC_ADMIN_URL = savedUrl;
});

describe('settings — reminders', () => {
  test('daily reminder on sends the default time, off sends null', async () => {
    await renderSettings();
    await toggle(ar.settings.dailyReminder, true);
    expect(mockDb.profileUpdates).toEqual([{ reminder_time: '21:00' }]);
    expect(screen.getByText('21:00')).toBeTruthy();
    await toggle(ar.settings.dailyReminder, false);
    expect(mockDb.profileUpdates[1]).toEqual({ reminder_time: null });
    expect(mockRefreshProfile).toHaveBeenCalled();
  });

  test('changing the time sends HH:MM from the picker', async () => {
    mockDb.profile.reminder_time = '21:00:00';
    await renderSettings();
    await fireEvent.press(screen.getByRole('button', { name: new RegExp(ar.settings.reminderTime) }));
    await fireEvent.press(screen.getByTestId('time-picker'));
    expect(mockDb.profileUpdates).toEqual([]); // iOS: nothing written while scrolling
    await fireEvent.press(screen.getByRole('button', { name: ar.settings.done }));
    expect(mockDb.profileUpdates).toEqual([{ reminder_time: '20:30' }]);
    expect(screen.queryByTestId('time-picker')).toBeNull();
  });

  test('Android: the dialog result is written once and closes the picker', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    mockDb.profile.reminder_time = '21:00:00';
    await renderSettings();
    await fireEvent.press(screen.getByRole('button', { name: new RegExp(ar.settings.reminderTime) }));
    await fireEvent.press(screen.getByTestId('time-picker'));
    expect(mockDb.profileUpdates).toEqual([{ reminder_time: '20:30' }]);
    expect(screen.queryByTestId('time-picker')).toBeNull();
    jest.restoreAllMocks();
  });

  test('QA-13: off then on restores the time chosen before, not the default', async () => {
    mockDb.profile.reminder_time = '20:30:00';
    await renderSettings();
    await toggle(ar.settings.dailyReminder, false);
    await toggle(ar.settings.dailyReminder, true);
    expect(mockDb.profileUpdates).toEqual([{ reminder_time: null }, { reminder_time: '20:30' }]);
    expect(screen.getByText('20:30')).toBeTruthy();
  });

  test('QA-13: a change that reached the server is acknowledged; a failed one is not', async () => {
    await renderSettings();
    expect(screen.queryByText(ar.settings.saved)).toBeNull();
    await toggle(ar.settings.weeklyReminder, false);
    expect(await screen.findByText(ar.settings.saved)).toBeTruthy();
    expect(screen.getByTestId('settings-saved').props.accessibilityLiveRegion).toBe('polite');
  });

  test('QA-33: on web the time field takes Arabic-Indic digits («٢١:٣٠» → 21:30)', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    mockDb.profile.reminder_time = '21:00:00';
    try {
      await renderSettings();
      await fireEvent.changeText(screen.getByLabelText(ar.settings.reminderTime), '٢١:٣٠');
      expect(mockDb.profileUpdates).toEqual([{ reminder_time: '21:30' }]);
      expect(screen.queryByText(ar.settings.reminderTimeInvalid)).toBeNull();
    } finally {
      jest.restoreAllMocks();
    }
  });

  test('weekly toggle sends weekly_reminder', async () => {
    await renderSettings();
    await toggle(ar.settings.weeklyReminder, false);
    expect(mockDb.profileUpdates).toEqual([{ weekly_reminder: false }]);
  });

  test('a failed update rolls back and shows an error', async () => {
    mockDb.failProfileUpdate = true;
    await renderSettings();
    await toggle(ar.settings.weeklyReminder, false);
    expect(await screen.findByText(ar.settings.saveFailed)).toBeTruthy();
    expect(sw(ar.settings.weeklyReminder).props.value).toBe(true);
    expect(mockRefreshProfile).not.toHaveBeenCalled();
  });
});

describe('settings — push notifications', () => {
  test('turning on registers and upserts the token', async () => {
    await renderSettings();
    await toggle(ar.settings.notifications, true);
    expect(mockRequestPerms).toHaveBeenCalled();
    expect(mockDb.upserts).toEqual([
      {
        row: { user_id: USER_ID, token: 'ExponentPushToken[abc]', platform: Platform.OS },
        options: { onConflict: 'user_id,token' },
      },
    ]);
    expect(sw(ar.settings.notifications).props.value).toBe(true);
  });

  test('permission denied shows the message and opens device settings', async () => {
    mockRequestPerms.mockResolvedValue({ status: 'denied' });
    await renderSettings();
    await toggle(ar.settings.notifications, true);
    expect(await screen.findByText(ar.settings.pushDenied)).toBeTruthy();
    expect(mockDb.upserts).toEqual([]);
    expect(sw(ar.settings.notifications).props.value).toBe(false);
    await fireEvent.press(screen.getByRole('button', { name: ar.settings.openSettings }));
    expect(mockOpenSettings).toHaveBeenCalled();
  });

  // Final review mobile I1: the switch is this device's registration, not "any device of this user".
  test("starts on when this device's token row exists; turning off deletes only this device's row", async () => {
    await AsyncStorage.setItem(DEVICE_TOKEN_KEY, 'ExponentPushToken[abc]');
    mockGetPerms.mockResolvedValue({ status: 'granted' });
    mockDb.pushTokens = [
      { id: 't-1', token: 'ExponentPushToken[abc]' },
      { id: 't-2', token: 'ExponentPushToken[other-phone]' },
    ];
    await renderSettings();
    expect(sw(ar.settings.notifications).props.value).toBe(true);
    await toggle(ar.settings.notifications, false);
    expect(mockDb.deletes).toEqual([{ user_id: USER_ID, token: 'ExponentPushToken[abc]' }]);
    expect(sw(ar.settings.notifications).props.value).toBe(false);
  });

  test('native: no web note (the switch is there)', async () => {
    await renderSettings();
    expect(screen.queryByText(ar.settings.webRemindersNote)).toBeNull();
    expect(sw(ar.settings.notifications)).toBeTruthy();
  });

  test('a token registered on another phone only: the switch on this device is off', async () => {
    mockDb.pushTokens = [{ id: 't-2', token: 'ExponentPushToken[other-phone]' }];
    await renderSettings();
    expect(sw(ar.settings.notifications).props.value).toBe(false);
  });

  // PWA review: «ثبّت التطبيق على هاتفك لتصلك التذكيرات» read as "install this web app" — which gets no reminders.
  test('web: a note that reminders come with the phone app, not the browser, instead of the toggle; registerForPush is null and silent', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    try {
      await renderSettings();
      expect(screen.getByText(ar.settings.webRemindersNote)).toBeTruthy();
      expect(ar.settings.webRemindersNote).toMatch(/آيفون/);
      expect(ar.settings.webRemindersNote).toMatch(/أندرويد/);
      expect(ar.settings.webRemindersNote).toMatch(/المتصفح/);
      expect(screen.queryByRole('switch', { name: ar.settings.notifications })).toBeNull();
      await expect(registerForPush()).resolves.toBeNull();
      expect(mockGetPerms).not.toHaveBeenCalled();
      expect(mockRequestPerms).not.toHaveBeenCalled();
      expect(mockGetToken).not.toHaveBeenCalled();
    } finally {
      jest.restoreAllMocks();
    }
  });
});

// Final review mobile I2: «التذكير اليومي» is ON from the invitation, so a reminder toggle that is ON while this device
// has no token must never look fine: the app asks in context, and says plainly when reminders cannot arrive.
describe('settings — reminders need this device registered', () => {
  test('turning the daily reminder on asks for notifications when this device has none', async () => {
    mockDb.profile.weekly_reminder = false;
    await renderSettings();
    expect(mockRequestPerms).not.toHaveBeenCalled();
    await toggle(ar.settings.dailyReminder, true);
    expect(mockDb.profileUpdates).toEqual([{ reminder_time: '21:00' }]);
    await waitFor(() => expect(mockRequestPerms).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockDb.upserts).toHaveLength(1));
    expect(sw(ar.settings.notifications).props.value).toBe(true);
  });

  test('reminders on but notifications refused: says reminders cannot arrive, with the device settings link', async () => {
    mockDb.profile.reminder_time = '21:00:00';
    mockGetPerms.mockResolvedValue({ status: 'denied' });
    await renderSettings();
    expect(await screen.findByText(ar.settings.pushDenied)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: ar.settings.openSettings }));
    expect(mockOpenSettings).toHaveBeenCalled();
    expect(sw(ar.settings.notifications).props.value).toBe(false);
  });

  test('reminders on and this device not registered yet: a hint that enables notifications', async () => {
    mockDb.profile.reminder_time = '21:00:00';
    await renderSettings();
    expect(await screen.findByText(ar.settings.remindersNeedPush)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: ar.settings.enablePush }));
    await waitFor(() => expect(mockDb.upserts).toHaveLength(1));
    expect(sw(ar.settings.notifications).props.value).toBe(true);
    expect(screen.queryByText(ar.settings.remindersNeedPush)).toBeNull();
  });

  test('both reminders off: no hint', async () => {
    mockDb.profile.weekly_reminder = false;
    await renderSettings();
    expect(screen.queryByText(ar.settings.remindersNeedPush)).toBeNull();
    expect(screen.queryByText(ar.settings.pushDenied)).toBeNull();
  });
});

describe('settings — independent initial reads', () => {
  test('a failing push_tokens read leaves the toggle off but the deletion row still reflects its request', async () => {
    mockDb.failPushRead = true;
    mockDb.deletionOpen = true;
    await renderSettings();
    expect(sw(ar.settings.notifications).props.value).toBe(false);
    expect(sw(ar.settings.notifications).props.disabled).toBeFalsy();
    expect(screen.getByRole('button', { name: new RegExp(ar.settings.deletionPending) })).toBeTruthy();
  });
});

describe('settings — timezone', () => {
  test('shows the effective zone and «افتراضي المجموعة» when null', async () => {
    await renderSettings();
    expect(screen.getByText(ar.settings.groupDefault)).toBeTruthy();
    // QA-43: the zone the default stands for, by name, in the row and in the picker.
    expect(screen.getByText(ar.settings.effectiveZone('الرياض'))).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: new RegExp(ar.settings.timezone) }));
    expect(screen.getAllByText(ar.settings.effectiveZone('الرياض'))).toHaveLength(2);
  });

  test('choosing a zone sends it; choosing the group default sends null', async () => {
    await renderSettings();
    await fireEvent.press(screen.getByRole('button', { name: new RegExp(ar.settings.timezone) }));
    // QA-43: zones are named by city; the IANA id is what is stored.
    await fireEvent.press(screen.getByRole('button', { name: 'عمّان' }));
    expect(mockDb.profileUpdates).toEqual([{ timezone: 'Asia/Amman' }]);
    await fireEvent.press(screen.getByRole('button', { name: new RegExp(ar.settings.timezone) }));
    await fireEvent.press(screen.getByRole('button', { name: ar.settings.groupDefault }));
    expect(mockDb.profileUpdates[1]).toEqual({ timezone: null });
  });
});

describe('settings — about', () => {
  test('shows the version and opens the privacy page', async () => {
    await renderSettings();
    expect(screen.getByText('1.2.3')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: new RegExp(ar.settings.privacy) }));
    expect(mockOpenURL).toHaveBeenCalledWith('http://127.0.0.1:3000/privacy');
  });

  test('QA-34: on web the privacy page opens in a new tab, leaving the app in place; one site: it is the relative /privacy', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    const open = jest.fn();
    const g = globalThis as unknown as { window?: { open?: unknown } };
    const savedOpen = g.window?.open;
    if (g.window) g.window.open = open;
    try {
      await renderSettings();
      await fireEvent.press(screen.getByRole('button', { name: new RegExp(ar.settings.privacy) }));
      expect(open).toHaveBeenCalledWith('/privacy', '_blank', 'noopener');
      expect(mockOpenURL).not.toHaveBeenCalled();
    } finally {
      if (g.window) g.window.open = savedOpen;
      jest.restoreAllMocks();
    }
  });

  test('on web the privacy row is there without the admin URL (same site)', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    delete process.env.EXPO_PUBLIC_ADMIN_URL;
    try {
      await renderSettings();
      expect(screen.getByRole('button', { name: new RegExp(ar.settings.privacy) })).toBeTruthy();
    } finally {
      jest.restoreAllMocks();
    }
  });

  test('QA-10: «الدعم» is a row that opens the weekly review, where the support field is', async () => {
    await renderSettings();
    const row = screen.getByRole('button', { name: ar.settings.support });
    expect(screen.getByText(ar.settings.supportHint)).toBeTruthy();
    await fireEvent.press(row);
    expect(mockNavigate).toHaveBeenCalledWith('/(tabs)/weekly');
  });

  test('native: the privacy row is hidden when the admin URL is unset', async () => {
    delete process.env.EXPO_PUBLIC_ADMIN_URL;
    await renderSettings();
    expect(screen.queryByText(ar.settings.privacy)).toBeNull();
  });
});

// Spec §7.4: on web, staff who also record their own awrad switch back to the dashboard from Settings.
describe('settings — «لوحة الإشراف»', () => {
  type Win = { location?: unknown };
  const win = (globalThis as unknown as { window: Win }).window;
  const savedLocation = Object.getOwnPropertyDescriptor(win, 'location');
  let assign: jest.Mock;
  beforeEach(() => {
    assign = jest.fn();
    Object.defineProperty(win, 'location', { configurable: true, value: { pathname: '/app/settings', search: '', assign } });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    if (savedLocation) Object.defineProperty(win, 'location', savedLocation);
    else delete win.location;
  });

  test.each(['supervisor', 'admin'])('on web a %s gets a link to the dashboard root, a full navigation', async (role) => {
    expect(ar.settings.dashboard).toBe('لوحة الإشراف');
    jest.replaceProperty(Platform, 'OS', 'web');
    mockDb.profile.role = role;
    await renderSettings();
    await fireEvent.press(screen.getByRole('link', { name: ar.settings.dashboard }));
    expect(assign).toHaveBeenCalledWith('/');
  });

  test('on web a student gets no dashboard link', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    await renderSettings();
    expect(screen.queryByText(ar.settings.dashboard)).toBeNull();
  });

  test('native: no dashboard link, even for staff (the store apps are unchanged)', async () => {
    mockDb.profile.role = 'supervisor';
    await renderSettings();
    expect(screen.queryByText(ar.settings.dashboard)).toBeNull();
  });
});

describe('settings — account deletion', () => {
  test('the destructive button needs the acknowledgement, then requests deletion', async () => {
    await renderSettings();
    await fireEvent.press(screen.getByRole('button', { name: ar.settings.requestDeletion }));
    expect(screen.getByText(ar.settings.deleteBody)).toBeTruthy();
    const confirm = () => screen.getByRole('button', { name: ar.settings.deleteConfirm });
    expect(confirm().props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(confirm());
    expect(mockRequestDeletion).not.toHaveBeenCalled();

    // QA-42: the sentence itself toggles the acknowledgement, like a label.
    await fireEvent.press(screen.getByTestId('delete-ack-text'));
    expect(sw(ar.settings.deleteAck).props.value).toBe(true);
    await fireEvent.press(screen.getByTestId('delete-ack-text'));
    expect(sw(ar.settings.deleteAck).props.value).toBe(false);

    await toggle(ar.settings.deleteAck, true);
    expect(confirm().props.accessibilityState.disabled).toBe(false);
    await fireEvent.press(confirm());
    expect(mockRequestDeletion).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(ar.settings.deleteDone)).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: ar.settings.close }));
    const row = screen.getByRole('button', { name: new RegExp(ar.settings.deletionPending) });
    expect(row.props.accessibilityState.disabled).toBe(true);
  });

  test('a failed request shows an error and stays open', async () => {
    mockRequestDeletion.mockRejectedValue(new Error('x'));
    await renderSettings();
    await fireEvent.press(screen.getByRole('button', { name: ar.settings.requestDeletion }));
    await toggle(ar.settings.deleteAck, true);
    await fireEvent.press(screen.getByRole('button', { name: ar.settings.deleteConfirm }));
    expect(await screen.findByText(ar.settings.deleteFailed)).toBeTruthy();
  });

  test('an existing open request disables the row', async () => {
    mockDb.deletionOpen = true;
    await renderSettings();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: new RegExp(ar.settings.deletionPending) }).props.accessibilityState.disabled,
      ).toBe(true),
    );
    expect(screen.queryByText(ar.settings.requestDeletion)).toBeNull();
  });
});

test('sign-out calls signOut', async () => {
  await renderSettings();
  await fireEvent.press(screen.getByRole('button', { name: ar.settings.signOut }));
  expect(mockSignOut).toHaveBeenCalled();
});

// ───────────── OQ-4 (owner decision): who is signed in, at the top of Settings ─────────────

/** A 60-character full name (a fictional one, with spaces): it must wrap, never be cut. */
const LONG_NAME = 'عبد الرحمن بن عبد العزيز بن محمد بن صالح بن عبد الله الحسيني';

/** Styles that would cut a line short instead of wrapping it. */
function truncatingStyle(style: unknown): string[] {
  const flat = (Array.isArray(style) ? style.flat(Infinity) : [style]).filter(Boolean) as Array<Record<string, unknown>>;
  const merged = Object.assign({}, ...flat) as Record<string, unknown>;
  const found: string[] = [];
  if (merged.whiteSpace === 'nowrap') found.push('whiteSpace: nowrap');
  if (merged.textOverflow !== undefined) found.push(`textOverflow: ${String(merged.textOverflow)}`);
  if (merged.overflow === 'hidden') found.push('overflow: hidden');
  if (merged.height !== undefined || merged.maxHeight !== undefined) found.push('fixed height');
  if (merged.flexWrap === 'nowrap') found.push('flexWrap: nowrap');
  return found;
}

describe('settings — account header (OQ-4)', () => {
  beforeEach(() => {
    fakeDb.group = { id: 'g-1', name: 'حلقة الفجر', timezone: 'Asia/Riyadh', week_starts_on: 0 };
  });

  test("the student's full name, group name and username are at the top, above the reminders; no email", async () => {
    await renderSettings();
    const header = screen.getByTestId('account-header');
    expect(within(header).getByTestId('account-name')).toHaveTextContent(fakeProfile.full_name);
    await waitFor(() => expect(within(header).getByTestId('account-group')).toHaveTextContent('حلقة الفجر'));
    // Exactly the username: no invisible isolate characters to be copied with it; LTR by its style.
    const username = within(header).getByTestId('account-username');
    expect(username.props.children).toBe('anas.t');
    expect(StyleSheet.flatten(username.props.style)).toMatchObject({ writingDirection: 'ltr' });
    // Labelled for screen readers; the username is read left to right (design rule 5).
    expect(within(header).getByLabelText(`${ar.settings.account.group}: حلقة الفجر`)).toBeTruthy();
    expect(within(header).getByLabelText(`${ar.settings.account.username}: anas.t`)).toBeTruthy();
    // No email anywhere: neither the internal address nor a testID for one.
    expect(screen.queryByTestId('account-email')).toBeNull();
    expect(JSON.stringify(screen.toJSON())).not.toMatch(/@users\.awrad\.local|@/);
    // Order on screen: the header comes before the first section.
    const tree = JSON.stringify(screen.toJSON());
    expect(tree.indexOf(fakeProfile.full_name)).toBeLessThan(tree.indexOf(ar.settings.reminders));
  });

  test('a 60-character name wraps: no numberOfLines, ellipsis or clipping style on the name or its card', async () => {
    expect([...LONG_NAME]).toHaveLength(60);
    mockDb.profile = { ...mockDb.profile, full_name: LONG_NAME };
    await renderSettings();
    const name = screen.getByTestId('account-name');
    expect(name).toHaveTextContent(LONG_NAME);
    expect(name.props.numberOfLines).toBeUndefined();
    expect(name.props.ellipsizeMode).toBeUndefined();
    expect(name.props.adjustsFontSizeToFit).toBeUndefined();
    expect(truncatingStyle(name.props.style)).toEqual([]);
    for (const id of ['account-group', 'account-username']) {
      const line = screen.getByTestId(id);
      expect(line.props.numberOfLines).toBeUndefined();
      expect(truncatingStyle(line.props.style)).toEqual([]);
    }
    expect(truncatingStyle(screen.getByTestId('account-header').props.style)).toEqual([]);
  });

  test('a student without a group sees no group line; without a username, no username line', async () => {
    mockDb.profile = { ...mockDb.profile, group_id: null, username: null };
    await renderSettings();
    expect(screen.getByTestId('account-name')).toHaveTextContent(fakeProfile.full_name);
    expect(screen.queryByTestId('account-group')).toBeNull();
    expect(screen.queryByTestId('account-username')).toBeNull();
  });
});

describe('settings — change password', () => {
  // The flow's own copy, verbatim (brief 2026-12-07).
  const NEXT = 'كلمة المرور الجديدة';
  const HELPER = '8 أحرف أو أرقام على الأقل. اختر كلمةً تتذكّرها.';
  const SAVE = 'حفظ كلمة المرور';
  const SHOW = 'إظهار كلمة المرور';
  const HIDE = 'إخفاء كلمة المرور';
  const SAVED = 'تم تغيير كلمة المرور. كلمتك الجديدة:';
  const KEEP = 'احفظها؛ ستحتاجها حين تدخل من جهازٍ آخر.';
  const ERRORS = {
    TOO_SHORT: 'كلمة المرور قصيرة: 8 أحرف أو أرقام على الأقل.',
    SAME_PASSWORD: 'هذه كلمتك الحالية نفسها. اختر كلمةً جديدة.',
    RATE_LIMITED: 'محاولات كثيرة. انتظر قليلًا ثم حاول مجددًا.',
    FAILED: 'تعذّر تغيير كلمة المرور الآن. حاول مجددًا.',
  };
  const field = () => screen.getByLabelText(NEXT);
  const typeIn = async (text: string) => {
    await fireEvent.changeText(field(), text);
  };
  const save = async () => {
    await fireEvent.press(screen.getByRole('button', { name: SAVE }));
    await act(async () => {});
  };
  const failure = (status: number) => ({ data: {}, error: { name: 'AuthApiError', status } });

  test('the section sits between «حول» and sign-out: one visible LTR field, its helper, and the save button', async () => {
    await renderSettings();
    const tree = JSON.stringify(screen.toJSON());
    expect(tree.indexOf(ar.settings.about)).toBeLessThan(tree.indexOf(ar.settings.password.title));
    expect(tree.indexOf(ar.settings.password.title)).toBeLessThan(tree.indexOf(ar.settings.signOut));
    const input = field();
    expect(input.props.secureTextEntry).toBe(false);
    expect(input.props.autoComplete).toBe('off');
    expect(input.props.textContentType).toBe('none');
    expect(input.props.autoCapitalize).toBe('none');
    expect(input.props.autoCorrect).toBe(false);
    expect(input.props.spellCheck).toBe(false);
    expect(StyleSheet.flatten(input.props.style)).toMatchObject({ writingDirection: 'ltr' });
    expect(screen.getByText(HELPER)).toBeTruthy();
    expect(screen.getByRole('button', { name: SAVE })).toBeTruthy();
  });

  test('there is no current-password field and no confirmation field', async () => {
    await renderSettings();
    expect(screen.queryByLabelText('كلمة المرور الحالية')).toBeNull();
    expect(screen.queryByLabelText('تأكيد كلمة المرور الجديدة')).toBeNull();
    expect(screen.getAllByLabelText(NEXT)).toHaveLength(1);
  });

  test('the quiet toggle: a constant label «إظهار» in a constant name, the state checked (and tinted) while it shows', async () => {
    await renderSettings();
    // Native has no pressed state: the toggle reads as checked while the password shows (aria-pressed on web).
    const toggle = () => screen.getByRole('button', { name: SHOW });
    const tint = () => StyleSheet.flatten(toggle().props.style).backgroundColor;
    expect(screen.queryByRole('button', { name: HIDE })).toBeNull();
    expect(toggle().props.accessibilityState).toMatchObject({ checked: true });
    expect(within(toggle()).getByText('إظهار')).toBeTruthy();
    expect(tint()).not.toBe('transparent');
    await fireEvent.press(toggle());
    expect(field().props.secureTextEntry).toBe(true);
    expect(toggle().props.accessibilityState).toMatchObject({ checked: false });
    expect(within(toggle()).getByText('إظهار')).toBeTruthy();
    expect(tint()).toBe('transparent');
    expect(within(screen.getByTestId('password-section')).queryByText('إخفاء')).toBeNull();
    await fireEvent.press(toggle());
    expect(field().props.secureTextEntry).toBe(false);
    expect(toggle().props.accessibilityState).toMatchObject({ checked: true });
  });

  test('empty, or short once trimmed, shows the exact TOO_SHORT copy and makes no request', async () => {
    await renderSettings();
    for (const typed of ['', '  1234567  ']) {
      await typeIn(typed);
      await save();
      expect(screen.getByText(ERRORS.TOO_SHORT)).toBeTruthy();
    }
    expect(mockUpdateUser).not.toHaveBeenCalled();
    expect(mockSignInWithPassword).not.toHaveBeenCalled();
  });

  test('a refused update shows the exact copy for 422, 429 and anything else, and keeps what was typed', async () => {
    await renderSettings();
    for (const [answer, copy] of [
      [failure(422), ERRORS.SAME_PASSWORD],
      [failure(429), ERRORS.RATE_LIMITED],
      [failure(500), ERRORS.FAILED],
    ] as const) {
      mockUpdateUser.mockResolvedValueOnce(answer);
      await typeIn('a-new-secret');
      await save();
      expect(screen.getByText(copy)).toBeTruthy();
      expect(field().props.value).toBe('a-new-secret');
      expect(screen.queryByText(SAVED)).toBeNull();
    }
    expect(mockSignInWithPassword).not.toHaveBeenCalled();
  });

  test('success sets the normalized password without signing in, shows it in the note, and clears the field', async () => {
    await renderSettings();
    await typeIn(' ١٢٣٤-abcd\n');
    await save();
    expect(mockSignInWithPassword).not.toHaveBeenCalled();
    expect(mockUpdateUser).toHaveBeenCalledTimes(1);
    expect(mockUpdateUser).toHaveBeenCalledWith({ password: '1234-abcd' });
    expect(screen.getByText(SAVED)).toBeTruthy();
    const shown = screen.getByTestId('password-saved-value');
    // Exactly the password: a copy of it must sign in, so no invisible isolate characters ride along.
    expect(shown.props.children).toBe('1234-abcd');
    expect(shown).toHaveTextContent('1234-abcd', { exact: true });
    expect(StyleSheet.flatten(shown.props.style)).toMatchObject({ writingDirection: 'ltr' });
    expect(screen.getByText(KEEP)).toBeTruthy();
    expect(field().props.value).toBe('');
    expect(screen.getByTestId('password-saved').props.accessibilityLiveRegion).toBe('polite');
  });

  test('the note stays until the student types again', async () => {
    await renderSettings();
    await typeIn('a-new-secret');
    await save();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.getByText(SAVED)).toBeTruthy();
    await typeIn('a');
    expect(screen.queryByText(SAVED)).toBeNull();
    expect(screen.queryByTestId('password-saved-value')).toBeNull();
  });

  test('the note goes when the student leaves the screen', async () => {
    await renderSettings();
    await typeIn('a-new-secret');
    await save();
    expect(screen.getByTestId('password-saved-value')).toBeTruthy();
    await act(async () => {
      const leave = mockFocusCb?.();
      if (typeof leave === 'function') leave();
    });
    expect(screen.queryByText(SAVED)).toBeNull();
    expect(screen.queryByTestId('password-saved-value')).toBeNull();
  });

  test('the save button is disabled while the change is pending, and a second press does nothing', async () => {
    let release: (v: unknown) => void = () => {};
    mockUpdateUser.mockReturnValue(new Promise((resolve) => (release = resolve)));
    await renderSettings();
    await typeIn('a-new-secret');
    await fireEvent.press(screen.getByRole('button', { name: SAVE }));
    await act(async () => {});
    const busy = screen.getByRole('button', { name: SAVE });
    expect(busy.props.accessibilityState?.disabled ?? busy.props['aria-disabled']).toBeTruthy();
    await fireEvent.press(busy);
    await act(async () => {});
    expect(mockUpdateUser).toHaveBeenCalledTimes(1);
    await act(async () => release({ data: {}, error: null }));
    expect(screen.getByText(SAVED)).toBeTruthy();
  });

  test('typing again clears the error message', async () => {
    await renderSettings();
    await typeIn('short');
    await save();
    expect(screen.getByText(ERRORS.TOO_SHORT)).toBeTruthy();
    await typeIn('short-but-longer');
    expect(screen.queryByText(ERRORS.TOO_SHORT)).toBeNull();
    expect(screen.getByText(HELPER)).toBeTruthy();
  });
});
