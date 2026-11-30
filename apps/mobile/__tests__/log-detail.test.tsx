import AsyncStorage from '@react-native-async-storage/async-storage';
import { renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import LogDetail from '../app/log/[period]/[date]';
import { resetSettingsCache } from '../src/hooks/useSettings';
import { ar } from '../src/messages/ar';
import { dailyHabits, fakeDb, quran, resetFakeDb, weeklyHabits, memorization } from './helpers/today-fixture';

jest.mock('../src/lib/supabase', () => ({
  supabase: jest.requireActual('./helpers/today-fixture').fakeSupabase,
}));
jest.mock('../src/hooks/SessionProvider', () => ({
  useAppSession: () => {
    const f = jest.requireActual('./helpers/today-fixture');
    return { session: { user: { id: f.USER_ID } }, profile: f.fakeProfile, loading: false, error: null };
  },
}));
const mockFetchActiveHabits = jest.fn();
jest.mock('@awrad/supabase-client', () => ({
  fetchActiveHabits: (...a: unknown[]) => mockFetchActiveHabits(...a),
  saveLog: jest.fn(),
  getStudentSummary: jest.fn().mockResolvedValue({ currentStreak: 4 }),
  getCalendar: jest.fn().mockResolvedValue([]),
  parseRpcError: () => 'UNKNOWN',
}));
let mockToday = '2026-11-26';
jest.mock('@awrad/domain', () => ({
  ...jest.requireActual('@awrad/domain'),
  todayIn: () => mockToday,
}));

const routes = { 'log/[period]/[date]': LogDetail };

beforeEach(async () => {
  jest.clearAllMocks();
  mockToday = '2026-11-26';
  resetFakeDb();
  resetSettingsCache();
  await AsyncStorage.clear();
  mockFetchActiveHabits.mockImplementation((_c: unknown, _d: string, freq: string) =>
    Promise.resolve(freq === 'weekly' ? weeklyHabits : dailyHabits),
  );
});

async function open(url: string, firstHabit: string) {
  await renderRouter(routes, { initialUrl: url });
  await screen.findByLabelText(firstHabit);
}
const save = (label: string) => screen.queryByRole('button', { name: label });

describe('log detail — daily', () => {
  test('a day beyond the window is read-only: banner, no save, no date arrows', async () => {
    await open('/log/daily/2026-11-23', quran.name);
    expect(screen.getByText(ar.today.banner.readOnly)).toBeTruthy();
    expect(save(ar.today.save)).toBeNull();
    expect(screen.queryByRole('button', { name: ar.today.prevDay })).toBeNull();
    expect(screen.queryByRole('button', { name: ar.today.nextDay })).toBeNull();
  });

  test('a day inside the window is editable with the SaveBar, still without date arrows', async () => {
    await open('/log/daily/2026-11-25', quran.name);
    expect(screen.queryByText(ar.today.banner.readOnly)).toBeNull();
    expect(save(ar.today.save)).toBeTruthy();
    expect(screen.queryByRole('button', { name: ar.today.prevDay })).toBeNull();
    expect(screen.queryByRole('button', { name: ar.today.nextDay })).toBeNull();
  });

  test('an unusable date shows an error instead of a log', async () => {
    await renderRouter(routes, { initialUrl: '/log/daily/not-a-date' });
    expect(await screen.findByText(ar.history.invalidLog)).toBeTruthy();
  });
});

// PWA brief §A.4: a past day or week has no tab bar below it, so its SaveBar (and the end of the list) must clear the
// iPhone's home indicator itself — natively and in the installed web app.
describe('log detail — bottom safe area', () => {
  const HOME_INDICATOR = 34;
  const library = jest.mocked(useSafeAreaInsets).getMockImplementation()!;
  beforeEach(() => {
    // eslint-disable-next-line no-restricted-syntax -- why: EdgeInsets names its fields left/right
    jest.mocked(useSafeAreaInsets).mockImplementation(() => ({ top: 47, bottom: HOME_INDICATOR, left: 0, right: 0 }));
  });
  afterEach(() => {
    jest.mocked(useSafeAreaInsets).mockImplementation(library);
  });

  test.each([
    ['/log/daily/2026-11-25', quran.name],
    ['/log/weekly/2026-11-22', memorization.name],
  ])('%s: the SaveBar pads its bottom by the inset', async (url, first) => {
    await open(url, first);
    const style = StyleSheet.flatten(screen.getByTestId('save-bar').props.style);
    expect(style.paddingBottom).toBe(12 + HOME_INDICATOR);
  });

  // Review Minor #2: the inset once — the pinned SaveBar takes it; the list ends above the SaveBar, so it does not.
  test.each([
    ['/log/daily/2026-11-25', quran.name, 'today-scroll'],
    ['/log/weekly/2026-11-22', memorization.name, 'weekly-scroll'],
  ])('%s: with the SaveBar pinned, the end of the list is not padded by the inset again', async (url, first, scroll) => {
    await open(url, first);
    expect(screen.getByTestId('save-bar')).toBeTruthy();
    const content = StyleSheet.flatten(screen.getByTestId(scroll).props.contentContainerStyle);
    expect(content.paddingBottom).toBe(32);
  });

  test('a read-only past day has no SaveBar: the end of its list clears the home indicator itself', async () => {
    await open('/log/daily/2026-11-23', quran.name);
    expect(screen.queryByTestId('save-bar')).toBeNull();
    const content = StyleSheet.flatten(screen.getByTestId('today-scroll').props.contentContainerStyle);
    expect(content.paddingBottom).toBe(32 + HOME_INDICATOR);
  });
});

describe('log detail — deep-link validation', () => {
  test.each([
    ['/log/daily/2026-11-27', 'a future day', ar.history.futureLog],
    ['/log/weekly/2026-11-16', 'a date that is not a week start', ar.history.invalidLog],
    ['/log/weekly/2026-11-29', 'a future week', ar.history.futureWeekLog],
  ])('%s (%s) says why, with no form, and offers the way back to today (QA-27)', async (url, _what, message) => {
    await renderRouter(routes, { initialUrl: url });
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.getByRole('button', { name: ar.history.backToToday })).toBeTruthy();
    expect(screen.queryByRole('button', { name: ar.today.save })).toBeNull();
    expect(screen.queryByRole('button', { name: ar.weekly.save })).toBeNull();
  });
});

describe('log detail — weekly', () => {
  test('grace boundary: weekEnd + 3 editable, weekEnd + 4 read-only', async () => {
    mockToday = '2026-11-24';
    await open('/log/weekly/2026-11-15', memorization.name);
    expect(save(ar.weekly.save)).toBeTruthy();
  });
  test('grace boundary: the day after the grace is read-only', async () => {
    mockToday = '2026-11-25';
    await open('/log/weekly/2026-11-15', memorization.name);
    expect(save(ar.weekly.save)).toBeNull();
    expect(screen.getByText(ar.today.banner.readOnly)).toBeTruthy();
  });

  test('a week past its grace is read-only, without save or week arrows', async () => {
    await open('/log/weekly/2026-11-15', memorization.name);
    expect(screen.getByText(ar.today.banner.readOnly)).toBeTruthy();
    expect(save(ar.weekly.save)).toBeNull();
    expect(screen.queryByRole('button', { name: ar.weekly.prevWeek })).toBeNull();
    expect(screen.queryByRole('button', { name: ar.weekly.nextWeek })).toBeNull();
    expect(screen.getByText(ar.weekly.title('15 نوفمبر', '21 نوفمبر'))).toBeTruthy();
  });

  test('the current week is editable with the SaveBar', async () => {
    await open('/log/weekly/2026-11-22', memorization.name);
    expect(screen.queryByText(ar.today.banner.readOnly)).toBeNull();
    expect(save(ar.weekly.save)).toBeTruthy();
    expect(screen.queryByRole('button', { name: ar.weekly.prevWeek })).toBeNull();
    await waitFor(() => expect(screen.queryByRole('button', { name: ar.weekly.nextWeek })).toBeNull());
  });
});

// QA-31: a past day opened from the history list does not show today's streak.
test('the current-streak chip shows on today only, not on a past day', async () => {
  await open('/log/daily/2026-11-26', quran.name);
  expect(await screen.findByLabelText(ar.today.streak(4))).toBeTruthy();
  await open('/log/daily/2026-11-25', quran.name);
  await waitFor(() => expect(mockFetchActiveHabits).toHaveBeenCalledWith(expect.anything(), '2026-11-25', 'daily'));
  expect(screen.queryByLabelText(ar.today.streak(4))).toBeNull();
});

// OQ-3 (owner decision): a past week opened from the history shows what became of its support request.
describe('log detail — weekly support request status (OQ-3)', () => {
  const STAFF_NOTE = 'ملاحظة داخلية للطاقم فقط';
  function seed(status: 'open' | 'handled') {
    fakeDb.logs['2026-11-15'] = {
      id: 'lw',
      user_id: 'u-1',
      period: 'weekly',
      period_start: '2026-11-15',
      note: null,
      review_text: null,
      support_request_text: 'أحتاج توجيهًا في الفقه',
      support_status: status,
      updated_at: '2026-11-21T18:00:00.000Z',
      log_entries: weeklyHabits.map((h, i) => ({
        id: `w${i}`,
        habit_id: h.id,
        status: 'done' as const,
        log_entry_items: h.items.map((it) => ({ entry_id: `w${i}`, habit_item_id: it.id })),
      })),
      // why: even a row that carried the staff note must not put it on screen.
      ...(status === 'handled' ? { handled_note: STAFF_NOTE } : {}),
    } as (typeof fakeDb.logs)[string];
  }

  test('an open request: «sent» under the support field of the read-only week', async () => {
    seed('open');
    await open('/log/weekly/2026-11-15', memorization.name);
    expect(screen.getByText(ar.today.banner.readOnly)).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('support-status')).toHaveTextContent(ar.weekly.supportStatus.open));
  });

  test('a handled request: «handled», with no staff note anywhere and no read of support_notes', async () => {
    seed('handled');
    await open('/log/weekly/2026-11-15', memorization.name);
    await waitFor(() =>
      expect(screen.getByTestId('support-status')).toHaveTextContent(ar.weekly.supportStatus.handled),
    );
    expect(screen.queryByText(new RegExp(STAFF_NOTE))).toBeNull();
    expect(fakeDb.calls.some((c) => c.table === 'support_notes')).toBe(false);
  });
});
