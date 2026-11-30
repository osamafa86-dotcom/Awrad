import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Platform } from 'react-native';

import TodayScreen from '../app/(tabs)/today';
import { resetSettingsCache } from '../src/hooks/useSettings';
import { ar } from '../src/messages/ar';
import {
  adhkar,
  dailyHabits,
  fakeDb,
  qiyam,
  quran,
  resetFakeDb,
  sahihayn,
  tafsir,
  tristateHabits,
  USER_ID,
} from './helpers/today-fixture';

const TODAY = '2026-11-26';
/** The counter text exactly as rendered: bidi-isolated (LRI…PDI), no spaces. */
/** Matches a banner body that starts with the given error copy (a draft note may follow). */
const escapeRe = (copy: string) => copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const startsWith = (copy: string) => new RegExp(`^${escapeRe(copy)}`);
const counter = (done: number, total = 13) => `\u2066${done}/${total}\u2069`;

jest.mock('../src/lib/supabase', () => ({
  supabase: jest.requireActual('./helpers/today-fixture').fakeSupabase,
}));
jest.mock('../src/hooks/SessionProvider', () => ({
  useAppSession: () => {
    const f = jest.requireActual('./helpers/today-fixture');
    return {
      session: { user: { id: f.USER_ID } },
      profile: f.fakeProfile,
      loading: false,
      error: null,
    };
  },
}));
const mockFetchActiveHabits = jest.fn();
const mockSaveLog = jest.fn();
const mockGetStudentSummary = jest.fn();
jest.mock('@awrad/supabase-client', () => ({
  fetchActiveHabits: (...a: unknown[]) => mockFetchActiveHabits(...a),
  saveLog: (...a: unknown[]) => mockSaveLog(...a),
  getStudentSummary: (...a: unknown[]) => mockGetStudentSummary(...a),
  parseRpcError: jest.requireActual('@awrad/supabase-client').parseRpcError,
}));
// Fix "today" in the student's zone (BR-08) instead of the wall clock.
jest.mock('@awrad/domain', () => ({
  ...jest.requireActual('@awrad/domain'),
  todayIn: () => '2026-11-26',
}));

// QA-21: the window size, per test.
const mockWindow = { width: 390, height: 844, scale: 1, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockWindow,
}));

const { supabase } = jest.requireMock('../src/lib/supabase') as { supabase: unknown };

/** A saved log for today with every habit done, at the given version (logs.updated_at). */
function savedLog(updatedAt: string, note: string | null = null) {
  return {
    id: 'log-1',
    user_id: USER_ID,
    period: 'daily' as const,
    period_start: TODAY,
    note,
    updated_at: updatedAt,
    log_entries: dailyHabits.map((h, i) => ({
      id: `e${i}`,
      habit_id: h.id,
      status: 'done' as const,
      log_entry_items:
        h.kind === 'checklist' ? h.items.map((it) => ({ entry_id: `e${i}`, habit_item_id: it.id })) : [],
    })),
  };
}

/**
 * Web page events in the jest environment (no DOM): `window` gets listeners and a `document` appears; the clock
 * read by the focus throttle is ours to move.
 */
function installWebEvents() {
  const g = globalThis as unknown as Record<string, unknown> & { window: Record<string, unknown> };
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  g.window.addEventListener = win.addEventListener.bind(win);
  g.window.removeEventListener = win.removeEventListener.bind(win);
  g.document = doc;
  const os = jest.replaceProperty(Platform, 'OS', 'web');
  let clock = 1_000_000;
  const now = jest.spyOn(Date, 'now').mockImplementation(() => clock);
  return {
    fire: async (type: 'focus' | 'online') => {
      clock += 5_000;
      await act(async () => {
        win.dispatchEvent(new Event(type));
      });
    },
    restore: async () => {
      await cleanup(); // unmount (removing the listeners) before the stand-ins go
      delete g.window.addEventListener;
      delete g.window.removeEventListener;
      delete g.document;
      os.restore();
      now.mockRestore();
    },
  };
}

const noteField = () => screen.getByLabelText(ar.today.noteLabel);

async function renderToday() {
  const utils = await render(<TodayScreen />);
  // The radiogroup is a container (not itself focusable), so it is found by its label.
  await screen.findByLabelText(quran.name);
  return utils;
}

const radio = (habitName: string, label: string) =>
  within(screen.getByLabelText(habitName)).getByRole('radio', { name: label });
const saveButton = () => screen.getByRole('button', { name: ar.today.save });

async function setStatus(habitName: string, label: string) {
  await fireEvent.press(radio(habitName, label));
}

async function setAllTristate(label: string = ar.today.tristate.done) {
  for (const h of tristateHabits) await setStatus(h.name, label);
}

async function checkItems(count: number) {
  for (const item of adhkar.items.slice(0, count)) {
    await fireEvent.press(screen.getByRole('checkbox', { name: item.name }));
  }
}

/** QA-03: a save's outcome shows in the banner at the top and in the SaveBar line, which never scrolls away. */
async function expectOutcome(text: string) {
  await waitFor(() => expect(screen.getByTestId('save-bar-reason')).toHaveTextContent(text));
  expect(screen.getAllByText(text)).toHaveLength(2);
}

async function pressSave() {
  await fireEvent.press(saveButton());
  await waitFor(() => expect(mockSaveLog).toHaveBeenCalled());
}

function savedInput() {
  return mockSaveLog.mock.calls.at(-1)![1] as {
    period: string;
    periodStart: string;
    entries: Array<{ habitId: string; status: string; checkedItemIds?: string[] }>;
    note?: string;
  };
}

beforeEach(async () => {
  jest.clearAllMocks();
  mockWindow.height = 844;
  resetFakeDb();
  resetSettingsCache();
  await AsyncStorage.clear();
  // Shuffled on purpose: the screen must order by sort_order.
  mockFetchActiveHabits.mockResolvedValue([sahihayn, adhkar, quran, tafsir, qiyam]);
  mockSaveLog.mockResolvedValue('log-1');
  mockGetStudentSummary.mockResolvedValue({ currentStreak: 12 });
});

describe('today screen', () => {
  test('renders 5 daily habits from fetchActiveHabits in sort order', async () => {
    await renderToday();
    expect(mockFetchActiveHabits).toHaveBeenCalledWith(supabase, TODAY, 'daily');
    const names = screen
      .getAllByRole('header')
      .map((h) => h.props.children as unknown)
      .filter((c): c is string => typeof c === 'string' && dailyHabits.some((d) => d.name === c));
    expect(names).toEqual(dailyHabits.map((h) => h.name));
  });

  test('checklist counter shows "10/13" (no spaces) after checking 10 items', async () => {
    await renderToday();
    expect(screen.getByText(counter(0))).toBeTruthy();
    await checkItems(10);
    expect(ar.today.counter(10, 13)).toBe(counter(10));
    expect(screen.getByText(counter(10))).toBeTruthy();
    expect(ar.today.counter(10, 13)).toContain('10/13');
    expect(ar.today.counter(10, 13)).not.toMatch(/\s/);
  });

  test('save sends SaveLogInput with period daily, periodStart = today, checkedItemIds for checklist', async () => {
    await renderToday();
    await setStatus(quran.name, ar.today.tristate.done);
    await setStatus(qiyam.name, ar.today.tristate.notDone);
    await setStatus(tafsir.name, ar.today.tristate.notRequired);
    await setStatus(sahihayn.name, ar.today.tristate.done);
    await checkItems(10);
    await pressSave();
    expect(mockSaveLog).toHaveBeenCalledTimes(1);
    expect(mockSaveLog.mock.calls[0]![0]).toBe(supabase);
    // Deep equality: every active habit, in sort order; no note key when the note is empty.
    expect(savedInput()).toEqual({
      period: 'daily',
      periodStart: TODAY,
      entries: [
        { habitId: quran.id, status: 'done' },
        {
          habitId: adhkar.id,
          status: 'not_done',
          checkedItemIds: adhkar.items.slice(0, 10).map((i) => i.id),
        },
        { habitId: qiyam.id, status: 'not_done' },
        { habitId: tafsir.id, status: 'not_required' },
        { habitId: sahihayn.id, status: 'done' },
      ],
      // QA-05: no log was loaded for today, so save_log must find none.
      expectedUpdatedAt: '-infinity',
    });
  });

  test('after save, banner shows "يوم مُنجَز" when all done; "بقي وردان" when 2 missing', async () => {
    await renderToday();
    await fireEvent.press(screen.getByRole('button', { name: ar.today.markAllDone }));
    await pressSave();
    await expectOutcome(ar.today.banner.achieved);
    expect(ar.today.banner.achieved).toContain('يوم مُنجَز');

    // Two habits short: qiyam not done and the adhkar list incomplete.
    await setStatus(qiyam.name, ar.today.tristate.notDone);
    await fireEvent.press(screen.getByRole('checkbox', { name: adhkar.items[12]!.name }));
    await fireEvent.press(saveButton());
    await waitFor(() => expect(mockSaveLog).toHaveBeenCalledTimes(2));
    await expectOutcome(ar.today.banner.failed(2));
    // QA-29: habits are «أوراد»; «بند» is a checklist item.
    expect(ar.today.banner.failed(2)).toContain('بقي وردان');
    expect(ar.today.banner.failed(1)).toContain('بقي ورد واحد');
    expect(ar.today.banner.failed(3)).toContain('بقي 3 أوراد');
  });

  test('prev arrow disabled beyond backfill window (today-2) and next disabled at today', async () => {
    await renderToday();
    const prev = () => screen.getByRole('button', { name: ar.today.prevDay });
    const next = () => screen.getByRole('button', { name: ar.today.nextDay });
    expect(next()).toBeDisabled();
    expect(prev()).toBeEnabled();
    await fireEvent.press(prev());
    await waitFor(() =>
      expect(mockFetchActiveHabits).toHaveBeenLastCalledWith(supabase, '2026-11-25', 'daily'),
    );
    expect(next()).toBeEnabled();
    expect(prev()).toBeEnabled();
    await fireEvent.press(prev());
    await waitFor(() =>
      expect(mockFetchActiveHabits).toHaveBeenLastCalledWith(supabase, '2026-11-24', 'daily'),
    );
    expect(prev()).toBeDisabled();
    expect(next()).toBeEnabled();
    await fireEvent.press(next());
    await waitFor(() =>
      expect(mockFetchActiveHabits).toHaveBeenLastCalledWith(supabase, '2026-11-25', 'daily'),
    );
  });

  test('DATE_OUT_OF_WINDOW error shows messages.ar.errors.DATE_OUT_OF_WINDOW', async () => {
    mockSaveLog.mockRejectedValue({ message: 'DATE_OUT_OF_WINDOW', code: 'P0001' });
    await renderToday();
    await fireEvent.press(screen.getByRole('button', { name: ar.today.markAllDone }));
    await pressSave();
    expect(await screen.findByText(startsWith(ar.errors.DATE_OUT_OF_WINDOW))).toBeTruthy();
    expect(screen.getByText(ar.today.banner.errorTitle)).toBeTruthy();
  });

  test('save button disabled until every tristate habit has a status; checklist needs none (0 checked = not_done)', async () => {
    await renderToday();
    expect(saveButton()).toBeDisabled();
    for (const h of tristateHabits.slice(0, 3)) await setStatus(h.name, ar.today.tristate.done);
    expect(saveButton()).toBeDisabled();
    await setStatus(tristateHabits[3]!.name, ar.today.tristate.notRequired);
    expect(saveButton()).toBeEnabled();
    await pressSave();
    const checklist = savedInput().entries.find((e) => e.habitId === adhkar.id)!;
    expect(checklist).toEqual({ habitId: adhkar.id, status: 'not_done', checkedItemIds: [] });
  });

  test('disabled save shows one reason line, e.g. "بقي ورد القيام بلا حالة"', async () => {
    await renderToday();
    for (const h of tristateHabits.filter((t) => t.id !== qiyam.id))
      await setStatus(h.name, ar.today.tristate.done);
    expect(ar.today.missingStatus(qiyam.name)).toBe('بقي ورد القيام بلا حالة');
    expect(screen.getByText(ar.today.missingStatus(qiyam.name))).toBeTruthy();
    // One line only, naming one habit.
    for (const h of tristateHabits.filter((t) => t.id !== qiyam.id)) {
      expect(screen.queryByText(ar.today.missingStatus(h.name))).toBeNull();
    }
    await setStatus(qiyam.name, ar.today.tristate.notDone);
    expect(screen.queryByText(ar.today.missingStatus(qiyam.name))).toBeNull();
  });

  test('"تعليم الكل تم" sets every tristate to done and checks all checklist items', async () => {
    await renderToday();
    await fireEvent.press(screen.getByRole('button', { name: ar.today.markAllDone }));
    for (const h of tristateHabits) expect(radio(h.name, ar.today.tristate.done)).toBeChecked();
    for (const item of adhkar.items)
      expect(screen.getByRole('checkbox', { name: item.name })).toBeChecked();
    expect(screen.getByText(counter(13))).toBeTruthy();
    expect(saveButton()).toBeEnabled();
  });

  test('draft restored after remount when no server log; cleared after successful save', async () => {
    const first = await renderToday();
    await setStatus(quran.name, ar.today.tristate.done);
    await checkItems(3);
    await waitFor(async () =>
      expect(await AsyncStorage.getItem(`draft:${USER_ID}:daily:${TODAY}`)).not.toBeNull(),
    );
    await first.unmount();

    await renderToday();
    await waitFor(() => expect(radio(quran.name, ar.today.tristate.done)).toBeChecked());
    expect(screen.getByText(counter(3))).toBeTruthy();

    for (const h of tristateHabits) await setStatus(h.name, ar.today.tristate.done);
    await pressSave();
    await expectOutcome(ar.today.banner.failed(1));
    await waitFor(async () =>
      expect(await AsyncStorage.getItem(`draft:${USER_ID}:daily:${TODAY}`)).toBeNull(),
    );
  });

  test('a saved server log wins over a local draft', async () => {
    await AsyncStorage.setItem(
      `draft:${USER_ID}:daily:${TODAY}`,
      JSON.stringify({
        entries: { [quran.id]: { status: 'not_done', checkedItemIds: [] } },
        note: '',
      }),
    );
    fakeDb.logs[TODAY] = {
      id: 'log-1',
      user_id: USER_ID,
      period: 'daily',
      period_start: TODAY,
      note: null,
      log_entries: [
        ...tristateHabits.map((h, i) => ({
          id: `e${i}`,
          habit_id: h.id,
          status: 'done' as const,
          log_entry_items: [],
        })),
        {
          id: 'e-adhkar',
          habit_id: adhkar.id,
          status: 'not_done' as const,
          log_entry_items: adhkar.items
            .slice(0, 5)
            .map((i) => ({ entry_id: 'e-adhkar', habit_item_id: i.id })),
        },
      ],
    };
    await renderToday();
    await waitFor(() => expect(radio(quran.name, ar.today.tristate.done)).toBeChecked());
    expect(screen.getByText(counter(5))).toBeTruthy();
    const logCall = fakeDb.calls.find((c) => c.table === 'logs')!;
    expect(logCall.filters).toMatchObject({
      user_id: USER_ID,
      period: 'daily',
      period_start: TODAY,
    });
    expect(logCall.select).toContain('log_entries');
    expect(logCall.select).toContain('log_entry_items');
  });

  // Final review mobile I3: a shared phone must not hand one student's unsaved edits to the next.
  test("another user's draft, or an old draft without a user, is never shown", async () => {
    const foreign = JSON.stringify({ entries: { [quran.id]: { status: 'done', checkedItemIds: [] } }, note: 'سرّ' });
    await AsyncStorage.setItem(`draft:u-2:daily:${TODAY}`, foreign);
    await AsyncStorage.setItem(`draft:daily:${TODAY}`, foreign);
    await renderToday();
    expect(radio(quran.name, ar.today.tristate.done)).not.toBeChecked();
    expect(screen.queryByDisplayValue('سرّ')).toBeNull();
  });

  // Final review mobile I4: «حفظنا مسوّدتك على هذا الجهاز» must be true for an edit of an already-saved day too.
  test('an unsaved edit of a saved day survives navigation: the newer draft wins, with a notice, until saved', async () => {
    fakeDb.logs[TODAY] = {
      id: 'log-1',
      user_id: USER_ID,
      period: 'daily',
      period_start: TODAY,
      note: 'ملاحظة محفوظة',
      updated_at: '2020-01-01T00:00:00.000Z',
      log_entries: dailyHabits.map((h, i) => ({
        id: `e${i}`,
        habit_id: h.id,
        status: 'done' as const,
        log_entry_items: h.kind === 'checklist' ? h.items.map((it) => ({ entry_id: `e${i}`, habit_item_id: it.id })) : [],
      })),
    };
    mockSaveLog.mockRejectedValueOnce(new Error('Failed to fetch'));
    const first = await renderToday();
    await waitFor(() => expect(radio(qiyam.name, ar.today.tristate.done)).toBeChecked());
    expect(screen.queryByText(ar.today.banner.draftTitle)).toBeNull();

    await setStatus(qiyam.name, ar.today.tristate.notDone);
    await pressSave();
    const kept = `${ar.errors.UNKNOWN} ${ar.today.banner.draftKept}`;
    expect(await screen.findByText(kept)).toBeTruthy();

    // «اليوم السابق» then back: the edit is still there (it used to be replaced by the saved log).
    await fireEvent.press(screen.getByRole('button', { name: ar.today.prevDay }));
    await waitFor(() => expect(mockFetchActiveHabits).toHaveBeenLastCalledWith(supabase, '2026-11-25', 'daily'));
    await screen.findByLabelText(quran.name);
    await fireEvent.press(screen.getByRole('button', { name: ar.today.nextDay }));
    await waitFor(() => expect(radio(qiyam.name, ar.today.tristate.notDone)).toBeChecked());
    expect(screen.getByText(kept)).toBeTruthy();

    // A restart (no error banner any more): the edit comes back from the device, marked as not saved yet.
    await first.unmount();
    await renderToday();
    await waitFor(() => expect(radio(qiyam.name, ar.today.tristate.notDone)).toBeChecked());
    expect(screen.getByText(ar.today.banner.draftTitle)).toBeTruthy();
    expect(screen.getByDisplayValue('ملاحظة محفوظة')).toBeTruthy();

    await fireEvent.press(saveButton());
    await waitFor(() => expect(mockSaveLog).toHaveBeenCalledTimes(2));
    expect(savedInput().entries.find((e) => e.habitId === qiyam.id)?.status).toBe('not_done');
    await waitFor(async () => expect(await AsyncStorage.getItem(`draft:${USER_ID}:daily:${TODAY}`)).toBeNull());
    expect(screen.queryByText(ar.today.banner.draftTitle)).toBeNull();
  });

  test('checklist "غير مطلوب اليوم" sends not_required with no items', async () => {
    await renderToday();
    await checkItems(4);
    await setAllTristate();
    const notRequired = screen.getByRole('checkbox', { name: ar.today.notRequiredToday });
    expect(notRequired).not.toBeChecked();
    await fireEvent.press(notRequired);
    expect(screen.getByRole('checkbox', { name: ar.today.notRequiredToday })).toBeChecked();
    await pressSave();
    const checklist = savedInput().entries.find((e) => e.habitId === adhkar.id)!;
    expect(checklist.status).toBe('not_required');
    expect(checklist.checkedItemIds).toEqual([]);
  });

  test('tristate entries never include checkedItemIds', async () => {
    await renderToday();
    await fireEvent.press(screen.getByRole('button', { name: ar.today.markAllDone }));
    await pressSave();
    const tristateIds = new Set(tristateHabits.map((h) => h.id));
    const tristateEntries = savedInput().entries.filter((e) => tristateIds.has(e.habitId));
    expect(tristateEntries).toHaveLength(4);
    for (const e of tristateEntries) expect(e).not.toHaveProperty('checkedItemIds');
  });

  test('error banner shows messages.ar.errors.MISSING_ENTRY text for MISSING_ENTRY', async () => {
    mockSaveLog.mockRejectedValue({ message: 'MISSING_ENTRY', code: 'P0001' });
    await renderToday();
    await fireEvent.press(screen.getByRole('button', { name: ar.today.markAllDone }));
    await pressSave();
    expect(await screen.findByText(startsWith(ar.errors.MISSING_ENTRY))).toBeTruthy();
    // The draft is kept after a failed save.
    expect(await AsyncStorage.getItem(`draft:${USER_ID}:daily:${TODAY}`)).not.toBeNull();
  });
  test("navigating keeps each day's draft under its own key", async () => {
    await renderToday();
    await setStatus(quran.name, ar.today.tristate.done);
    await setStatus(qiyam.name, ar.today.tristate.notDone);
    await waitFor(async () =>
      expect(await AsyncStorage.getItem(`draft:${USER_ID}:daily:${TODAY}`)).not.toBeNull(),
    );

    await fireEvent.press(screen.getByRole('button', { name: ar.today.prevDay }));
    await waitFor(() =>
      expect(mockFetchActiveHabits).toHaveBeenLastCalledWith(supabase, '2026-11-25', 'daily'),
    );
    await screen.findByLabelText(quran.name);
    expect(radio(quran.name, ar.today.tristate.done)).not.toBeChecked();
    expect(await AsyncStorage.getItem(`draft:${USER_ID}:daily:2026-11-25`)).toBeNull();

    // Back and forth again: yesterday must still open empty, today keeps its edits.
    await fireEvent.press(screen.getByRole('button', { name: ar.today.nextDay }));
    await waitFor(() => expect(radio(quran.name, ar.today.tristate.done)).toBeChecked());
    await fireEvent.press(screen.getByRole('button', { name: ar.today.prevDay }));
    await waitFor(() =>
      expect(mockFetchActiveHabits).toHaveBeenLastCalledWith(supabase, '2026-11-25', 'daily'),
    );
    await screen.findByLabelText(quran.name);
    expect(radio(quran.name, ar.today.tristate.done)).not.toBeChecked();
    expect(await AsyncStorage.getItem(`draft:${USER_ID}:daily:2026-11-25`)).toBeNull();

    const stored = JSON.parse((await AsyncStorage.getItem(`draft:${USER_ID}:daily:${TODAY}`))!) as {
      entries: Record<string, { status?: string }>;
    };
    expect(stored.entries[quran.id]?.status).toBe('done');
    expect(stored.entries[qiyam.id]?.status).toBe('not_done');
  });

  test('a stale-habit error reloads the habits, keeps the edits and retries with the current list', async () => {
    mockSaveLog.mockRejectedValueOnce({ message: 'INACTIVE_HABIT', code: 'P0001' });
    await renderToday();
    await setStatus(quran.name, ar.today.tristate.done);
    await setStatus(qiyam.name, ar.today.tristate.notDone);
    await setStatus(tafsir.name, ar.today.tristate.notRequired);
    await setStatus(sahihayn.name, ar.today.tristate.done);
    await checkItems(2);
    // After the error the server no longer has sahihayn active.
    mockFetchActiveHabits.mockResolvedValue([quran, adhkar, qiyam, tafsir]);
    await pressSave();
    expect(await screen.findByText(startsWith(ar.errors.INACTIVE_HABIT))).toBeTruthy();
    await waitFor(() => expect(mockFetchActiveHabits).toHaveBeenCalledTimes(2));
    await screen.findByLabelText(quran.name);
    expect(screen.queryByLabelText(sahihayn.name)).toBeNull();
    expect(radio(qiyam.name, ar.today.tristate.notDone)).toBeChecked();

    await fireEvent.press(saveButton());
    await waitFor(() => expect(mockSaveLog).toHaveBeenCalledTimes(2));
    expect(savedInput().entries).toEqual([
      { habitId: quran.id, status: 'done' },
      {
        habitId: adhkar.id,
        status: 'not_done',
        checkedItemIds: adhkar.items.slice(0, 2).map((i) => i.id),
      },
      { habitId: qiyam.id, status: 'not_done' },
      { habitId: tafsir.id, status: 'not_required' },
    ]);
  });

  test('the error banner keeps the last error copy while a retry is in flight', async () => {
    mockSaveLog.mockRejectedValueOnce({ message: 'FORBIDDEN', code: 'P0001' });
    await renderToday();
    await fireEvent.press(screen.getByRole('button', { name: ar.today.markAllDone }));
    await pressSave();
    await screen.findByText(startsWith(ar.errors.FORBIDDEN));
    let finish: (v: string) => void = () => undefined;
    mockSaveLog.mockReturnValueOnce(new Promise<string>((r) => (finish = r)));
    await fireEvent.press(saveButton());
    await waitFor(() => expect(mockSaveLog).toHaveBeenCalledTimes(2));
    expect(screen.getByText(startsWith(ar.errors.FORBIDDEN))).toBeTruthy();
    expect(screen.queryByText(startsWith(ar.errors.UNKNOWN))).toBeNull();
    finish('log-1');
    await expectOutcome(ar.today.banner.achieved);
  });

  test('a connection failure mentions the device draft only when there are unsaved edits', async () => {
    mockSaveLog.mockRejectedValue(new Error('Failed to fetch'));
    fakeDb.logs[TODAY] = {
      id: 'log-1',
      user_id: USER_ID,
      period: 'daily',
      period_start: TODAY,
      note: null,
      log_entries: dailyHabits.map((h, i) => ({
        id: `e${i}`,
        habit_id: h.id,
        status: 'done' as const,
        log_entry_items: [],
      })),
    };
    await renderToday();
    await waitFor(() => expect(saveButton()).toBeEnabled());
    // Re-saving the server log as is: nothing was edited, so no draft is claimed.
    await pressSave();
    expect(await screen.findByText(ar.errors.UNKNOWN)).toBeTruthy();
    expect(screen.queryByText(new RegExp(escapeRe(ar.today.banner.draftKept)))).toBeNull();

    await setStatus(qiyam.name, ar.today.tristate.notDone);
    await fireEvent.press(saveButton());
    await waitFor(() => expect(mockSaveLog).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByText(`${ar.errors.UNKNOWN} ${ar.today.banner.draftKept}`),
    ).toBeTruthy();
  });
});

// QA-05: two tabs or devices on the same day. The save names the version it was made on; save_log refuses a
// stale one (LOG_CHANGED), and the screen offers to load what was saved elsewhere.
describe('today screen — another tab or device saved this day', () => {
  test('the save carries the loaded version; LOG_CHANGED offers a reload that shows the other save', async () => {
    fakeDb.logs[TODAY] = savedLog('2026-11-26T07:00:00.000001+00:00', 'من التبويب الأول');
    await renderToday();
    await waitFor(() => expect(noteField().props.value).toBe('من التبويب الأول'));
    await setStatus(qiyam.name, ar.today.tristate.notDone);
    mockSaveLog.mockRejectedValueOnce({ message: 'LOG_CHANGED', code: '22023' });
    await pressSave();
    expect(savedInput()).toMatchObject({ expectedUpdatedAt: '2026-11-26T07:00:00.000001+00:00' });
    expect(await screen.findByText(ar.errors.LOG_CHANGED)).toBeTruthy();
    // Reloading drops this device's edits, so the banner does not promise a kept draft.
    expect(screen.queryByText(new RegExp(escapeRe(ar.today.banner.draftKept)))).toBeNull();
    expect(screen.getByTestId('save-bar-reason')).toHaveTextContent(
      ar.today.banner.errorLine(ar.errors.LOG_CHANGED),
    );

    // Meanwhile the other device's save is the stored one.
    fakeDb.logs[TODAY] = savedLog('2026-11-26T07:05:00.000002+00:00', 'من الجهاز الآخر');
    await fireEvent.press(screen.getByRole('button', { name: ar.today.banner.reload }));
    // Review M1: this screen holds unsaved edits, so the reload asks first (in the banner).
    expect(screen.getByText(ar.today.banner.reloadConfirm)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: ar.today.banner.reloadConfirmAction }));
    await waitFor(() => expect(noteField().props.value).toBe('من الجهاز الآخر'));
    expect(radio(qiyam.name, ar.today.tristate.done)).toBeChecked();
    expect(screen.queryByText(ar.errors.LOG_CHANGED)).toBeNull();
    expect(await AsyncStorage.getItem(`draft:${USER_ID}:daily:${TODAY}`)).toBeNull();

    await setStatus(qiyam.name, ar.today.tristate.notDone);
    await fireEvent.press(saveButton());
    await waitFor(() => expect(mockSaveLog).toHaveBeenCalledTimes(2));
    expect(savedInput()).toMatchObject({ expectedUpdatedAt: '2026-11-26T07:05:00.000002+00:00' });
  });

  test('after a successful save, the next save is made on the version just written', async () => {
    await renderToday();
    await fireEvent.press(screen.getByRole('button', { name: ar.today.markAllDone }));
    mockSaveLog.mockImplementationOnce(async () => {
      fakeDb.logs[TODAY] = savedLog('2026-11-26T08:00:00.000003+00:00');
      return 'log-1';
    });
    await pressSave();
    expect(savedInput()).toMatchObject({ expectedUpdatedAt: '-infinity' });
    await expectOutcome(ar.today.banner.achieved);

    await setStatus(qiyam.name, ar.today.tristate.notDone);
    await fireEvent.press(saveButton());
    await waitFor(() => expect(mockSaveLog).toHaveBeenCalledTimes(2));
    expect(savedInput()).toMatchObject({ expectedUpdatedAt: '2026-11-26T08:00:00.000003+00:00' });
  });

  test('web: back on the tab, a save made elsewhere is shown when nothing here is unsaved — never over edits', async () => {
    const web = installWebEvents();
    try {
      fakeDb.logs[TODAY] = savedLog('2026-11-26T07:00:00.000001+00:00', 'أ');
      await renderToday();
      await waitFor(() => expect(noteField().props.value).toBe('أ'));

      fakeDb.logs[TODAY] = savedLog('2026-11-26T07:10:00.000001+00:00', 'ب');
      await web.fire('focus');
      await waitFor(() => expect(noteField().props.value).toBe('ب'));

      await fireEvent.changeText(noteField(), 'تعديل لم يُحفظ');
      fakeDb.logs[TODAY] = savedLog('2026-11-26T07:20:00.000001+00:00', 'ج');
      await web.fire('focus');
      await act(async () => {});
      expect(noteField().props.value).toBe('تعديل لم يُحفظ');
    } finally {
      await web.restore();
    }
  });
});

// QA-14: a save that failed for want of a connection is retried once the browser is back online.
test('web: an offline save is retried once when the connection returns, with no click', async () => {
  const web = installWebEvents();
  try {
    mockSaveLog.mockRejectedValueOnce(new Error('Failed to fetch'));
    await renderToday();
    await fireEvent.press(screen.getByRole('button', { name: ar.today.markAllDone }));
    await pressSave();
    expect(await screen.findByText(startsWith(ar.errors.UNKNOWN))).toBeTruthy();
    await web.fire('online');
    await waitFor(() => expect(mockSaveLog).toHaveBeenCalledTimes(2));
    await expectOutcome(ar.today.banner.achieved);
    await web.fire('online');
    expect(mockSaveLog).toHaveBeenCalledTimes(2);
  } finally {
    await web.restore();
  }
});

// QA-21: at 200–400% zoom the pinned SaveBar and tab bar left almost no room for the habits.
test('on a short window the SaveBar scrolls with the content instead of staying pinned', async () => {
  await renderToday();
  expect(within(screen.getByTestId('today-scroll')).queryByTestId('save-bar')).toBeNull();
  mockWindow.height = 300;
  await renderToday();
  expect(within(screen.getAllByTestId('today-scroll').at(-1)!).getByTestId('save-bar')).toBeTruthy();
});

// Fix round 1 (review I1): an unsaved draft keeps the version its edits were made on. A browser refresh after
// LOG_CHANGED, or a native restart after editing on a stale screen, must not turn the draft into a silent overwrite.
describe('today screen — a restored draft keeps its version (QA-05)', () => {
  const DRAFT_KEY = `draft:${USER_ID}:daily:${TODAY}`;
  /** save_log as the server runs it (0020/0023), through the preview fake: a stale version is refused. */
  function saveThroughFake() {
    const actual = jest.requireActual('@awrad/supabase-client');
    const { fakeSupabase } = jest.requireActual('./helpers/today-fixture');
    mockSaveLog.mockImplementation((_client: unknown, input: unknown) => actual.saveLog(fakeSupabase, input));
  }

  test('refresh after LOG_CHANGED: the restored draft still carries «no log yet» and is refused, not saved over', async () => {
    saveThroughFake();
    const tab = await renderToday();
    await fireEvent.press(screen.getByRole('button', { name: ar.today.markAllDone }));
    await fireEvent.changeText(noteField(), 'من هذا التبويب');
    // Meanwhile the phone saved the day.
    fakeDb.logs[TODAY] = savedLog('2026-11-26T07:05:00.000001+00:00', 'من الهاتف');
    await pressSave();
    expect(savedInput()).toMatchObject({ expectedUpdatedAt: '-infinity' });
    expect(await screen.findByText(ar.errors.LOG_CHANGED)).toBeTruthy();
    await waitFor(async () => expect(JSON.parse((await AsyncStorage.getItem(DRAFT_KEY))!)).toMatchObject({ base: '-infinity' }));

    // F5 instead of «أعد التحميل».
    await tab.unmount();
    await renderToday();
    await waitFor(() => expect(noteField().props.value).toBe('من هذا التبويب'));
    // The conflict is known before saving.
    expect(screen.getByText(ar.errors.LOG_CHANGED)).toBeTruthy();
    await fireEvent.press(saveButton());
    await waitFor(() => expect(mockSaveLog).toHaveBeenCalledTimes(2));
    expect(savedInput()).toMatchObject({ expectedUpdatedAt: '-infinity' });
    await waitFor(() => expect(screen.getByTestId('save-bar-reason')).toHaveTextContent(ar.today.banner.errorLine(ar.errors.LOG_CHANGED)));
    expect(fakeDb.logs[TODAY]?.note).toBe('من الهاتف');
  });

  test('native restart with a draft made on an older version: the save names that version and is refused', async () => {
    saveThroughFake();
    const V0 = '2026-11-26T05:00:00.000001+00:00';
    fakeDb.logs[TODAY] = savedLog(V0, 'الصباح');
    const phone = await renderToday();
    await waitFor(() => expect(noteField().props.value).toBe('الصباح'));
    // The laptop saves; the phone (no focus refetch on native) edits on what it shows, then the OS kills the app.
    fakeDb.logs[TODAY] = savedLog('2026-11-26T05:05:00.000002+00:00', 'من الحاسوب');
    await fireEvent.changeText(noteField(), 'من الهاتف');
    await waitFor(async () => expect(JSON.parse((await AsyncStorage.getItem(DRAFT_KEY))!)).toMatchObject({ base: V0 }));
    await phone.unmount();

    await renderToday();
    await waitFor(() => expect(noteField().props.value).toBe('من الهاتف'));
    expect(screen.getByText(ar.errors.LOG_CHANGED)).toBeTruthy();
    await fireEvent.press(saveButton());
    await waitFor(() => expect(mockSaveLog).toHaveBeenCalledTimes(1));
    expect(savedInput()).toMatchObject({ expectedUpdatedAt: V0 });
    await waitFor(() => expect(screen.getByTestId('save-bar-reason')).toHaveTextContent(ar.today.banner.errorLine(ar.errors.LOG_CHANGED)));
    expect(fakeDb.logs[TODAY]?.note).toBe('من الحاسوب');
  });

  test('an old draft without a version, over a saved log, is treated as unknown: reload required, never saved over', async () => {
    saveThroughFake();
    fakeDb.logs[TODAY] = savedLog('2026-11-26T05:05:00.000002+00:00', 'محفوظ');
    await AsyncStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({ entries: {}, note: 'مسوّدة قديمة', savedAt: new Date().toISOString() }),
    );
    await renderToday();
    await waitFor(() => expect(noteField().props.value).toBe('مسوّدة قديمة'));
    expect(screen.getByText(ar.errors.LOG_CHANGED)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: ar.today.markAllDone }));
    await fireEvent.press(saveButton());
    await waitFor(() => expect(mockSaveLog).toHaveBeenCalledTimes(1));
    expect(savedInput()).toMatchObject({ expectedUpdatedAt: '-infinity' });
    await waitFor(() => expect(screen.getByTestId('save-bar-reason')).toHaveTextContent(ar.today.banner.errorLine(ar.errors.LOG_CHANGED)));
    expect(fakeDb.logs[TODAY]?.note).toBe('محفوظ');
  });

  test('a restart with a draft made on the current version saves normally (no false conflict)', async () => {
    saveThroughFake();
    const V0 = '2026-11-26T05:00:00.000001+00:00';
    fakeDb.logs[TODAY] = savedLog(V0, 'الصباح');
    const first = await renderToday();
    await waitFor(() => expect(noteField().props.value).toBe('الصباح'));
    await fireEvent.changeText(noteField(), 'المساء');
    await waitFor(async () => expect(JSON.parse((await AsyncStorage.getItem(DRAFT_KEY))!)).toMatchObject({ base: V0 }));
    await first.unmount();

    await renderToday();
    await waitFor(() => expect(noteField().props.value).toBe('المساء'));
    expect(screen.queryByText(ar.errors.LOG_CHANGED)).toBeNull();
    expect(screen.getByText(ar.today.banner.draftTitle)).toBeTruthy();
    await fireEvent.press(saveButton());
    await expectOutcome(ar.today.banner.achieved);
    expect(savedInput()).toMatchObject({ expectedUpdatedAt: V0 });
    expect(fakeDb.logs[TODAY]?.note).toBe('المساء');
  });
});

// Fix round 1 (review M1): «أعد التحميل» never drops unsaved edits without asking, in the banner itself.
describe('today screen — the reload asks before dropping unsaved edits (QA-05)', () => {
  test('with unsaved edits: the banner asks; «إلغاء» keeps the edits and the draft, confirming shows the saved version', async () => {
    fakeDb.logs[TODAY] = savedLog('2026-11-26T07:00:00.000001+00:00', 'محفوظ');
    await renderToday();
    await waitFor(() => expect(noteField().props.value).toBe('محفوظ'));
    await fireEvent.changeText(noteField(), 'ملاحظة طويلة كتبتها ولم أحفظها');
    mockSaveLog.mockRejectedValueOnce({ message: 'LOG_CHANGED', code: '22023' });
    await pressSave();
    expect(await screen.findByText(ar.errors.LOG_CHANGED)).toBeTruthy();
    fakeDb.logs[TODAY] = savedLog('2026-11-26T07:05:00.000002+00:00', 'من الجهاز الآخر');

    await fireEvent.press(screen.getByRole('button', { name: ar.today.banner.reload }));
    expect(screen.getByText(ar.today.banner.reloadConfirm)).toBeTruthy();
    expect(noteField().props.value).toBe('ملاحظة طويلة كتبتها ولم أحفظها');
    await fireEvent.press(screen.getByRole('button', { name: ar.today.banner.reloadCancel }));
    expect(screen.queryByText(ar.today.banner.reloadConfirm)).toBeNull();
    expect(screen.getByRole('button', { name: ar.today.banner.reload })).toBeTruthy();
    expect(noteField().props.value).toBe('ملاحظة طويلة كتبتها ولم أحفظها');
    expect(JSON.parse((await AsyncStorage.getItem(`draft:${USER_ID}:daily:${TODAY}`))!)).toMatchObject({
      note: 'ملاحظة طويلة كتبتها ولم أحفظها',
    });

    await fireEvent.press(screen.getByRole('button', { name: ar.today.banner.reload }));
    await fireEvent.press(screen.getByRole('button', { name: ar.today.banner.reloadConfirmAction }));
    await waitFor(() => expect(noteField().props.value).toBe('من الجهاز الآخر'));
    expect(await AsyncStorage.getItem(`draft:${USER_ID}:daily:${TODAY}`)).toBeNull();
  });

  test('with nothing unsaved the reload happens at once (nothing to lose)', async () => {
    fakeDb.logs[TODAY] = savedLog('2026-11-26T07:00:00.000001+00:00', 'محفوظ');
    await renderToday();
    await waitFor(() => expect(noteField().props.value).toBe('محفوظ'));
    mockSaveLog.mockRejectedValueOnce({ message: 'LOG_CHANGED', code: '22023' });
    await pressSave();
    expect(await screen.findByText(ar.errors.LOG_CHANGED)).toBeTruthy();
    fakeDb.logs[TODAY] = savedLog('2026-11-26T07:05:00.000002+00:00', 'من الجهاز الآخر');
    await fireEvent.press(screen.getByRole('button', { name: ar.today.banner.reload }));
    expect(screen.queryByText(ar.today.banner.reloadConfirm)).toBeNull();
    await waitFor(() => expect(noteField().props.value).toBe('من الجهاز الآخر'));
  });
});

// Fix round 1 (review M2): a refetch on tab focus that fails (flaky Wi-Fi) keeps the loaded day on screen.
test('web: a failed refetch on focus keeps the loaded screen; the next focus picks up a newer save', async () => {
  const web = installWebEvents();
  try {
    fakeDb.logs[TODAY] = savedLog('2026-11-26T07:00:00.000001+00:00', 'أ');
    await renderToday();
    await waitFor(() => expect(noteField().props.value).toBe('أ'));

    fakeDb.failLogRead = true;
    await web.fire('focus');
    await act(async () => {});
    expect(screen.queryByText(ar.today.loadFailed)).toBeNull();
    expect(noteField().props.value).toBe('أ');
    expect(saveButton()).toBeTruthy();

    fakeDb.failLogRead = false;
    fakeDb.logs[TODAY] = savedLog('2026-11-26T07:10:00.000001+00:00', 'ب');
    await web.fire('focus');
    await waitFor(() => expect(noteField().props.value).toBe('ب'));
  } finally {
    await web.restore();
  }
});

test('an explicit load that fails still shows the load error (only background refetches keep the screen)', async () => {
  fakeDb.failLogRead = true;
  await render(<TodayScreen />);
  expect(await screen.findByText(ar.today.loadFailed)).toBeTruthy();
});
