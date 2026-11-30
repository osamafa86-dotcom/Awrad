import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { WeekHeader } from '../src/components/WeekHeader';
import WeeklyScreen from '../app/(tabs)/weekly';
import { useSettings, resetSettingsCache } from '../src/hooks/useSettings';
import { useWeek } from '../src/hooks/useWeek';
import { formatDayMonth } from '../src/lib/format';
import { ar } from '../src/messages/ar';
import {
  fakeDb,
  lessonPrep,
  memorization,
  resetFakeDb,
  fiqh,
  tazkiyah,
  weeklyHabits,
  weeklyTristateHabits,
} from './helpers/today-fixture';

let mockToday = '2026-11-26';
/** The previous week of 2026-11-24 (weeks start on Sunday): 15–21 Nov. */
const LAST_WEEK_TITLE = ar.weekly.lastWeek.titleFor(
  `${formatDayMonth('2026-11-15')} – ${formatDayMonth('2026-11-21')}`,
);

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
jest.mock('@awrad/supabase-client', () => ({
  fetchActiveHabits: (...a: unknown[]) => mockFetchActiveHabits(...a),
  saveLog: (...a: unknown[]) => mockSaveLog(...a),
  getStudentSummary: jest.fn().mockResolvedValue({ currentStreak: 0 }),
  parseRpcError: jest.requireActual('@awrad/supabase-client').parseRpcError,
}));
jest.mock('@awrad/domain', () => ({
  ...jest.requireActual('@awrad/domain'),
  todayIn: () => mockToday,
}));

const TITLE_CURRENT = 'الأسبوع من 22 نوفمبر إلى 28 نوفمبر';
const TITLE_PREVIOUS = 'الأسبوع من 15 نوفمبر إلى 21 نوفمبر';
const REVIEW = 'مراجعة عامة للأسبوع';
const SUPPORT = 'ما تحتاج فيه دعمًا من الشيخ';

async function renderWeekly() {
  const utils = await render(<WeeklyScreen />);
  await screen.findByLabelText(memorization.name);
  return utils;
}
const radio = (habitName: string, label: string) =>
  within(screen.getByLabelText(habitName)).getByRole('radio', { name: label });
const saveButton = () => screen.getByRole('button', { name: ar.weekly.save });
async function setAll(label: string = ar.today.tristate.done) {
  for (const h of weeklyTristateHabits) await fireEvent.press(radio(h.name, label));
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
const savedInput = () => mockSaveLog.mock.calls.at(-1)![1] as Record<string, unknown>;

beforeEach(async () => {
  jest.clearAllMocks();
  mockToday = '2026-11-26';
  resetFakeDb();
  resetSettingsCache();
  await AsyncStorage.clear();
  mockFetchActiveHabits.mockResolvedValue([lessonPrep, fiqh, memorization, tazkiyah]);
  mockSaveLog.mockResolvedValue('log-1');
});

describe('weekly screen', () => {
  test('renders the week title on its own row and the Hijri range', async () => {
    await renderWeekly();
    expect(screen.getByText(TITLE_CURRENT)).toBeTruthy();
    expect(screen.getByText('جمادى الآخرة 1448')).toBeTruthy();
    expect(mockFetchActiveHabits).toHaveBeenCalledWith(expect.anything(), '2026-11-22', 'weekly');
  });

  test('save sends the weekly payload with texts', async () => {
    await renderWeekly();
    await fireEvent.press(radio(memorization.name, ar.today.tristate.done));
    await fireEvent.press(radio(fiqh.name, ar.today.tristate.notDone));
    await fireEvent.press(radio(tazkiyah.name, ar.today.tristate.notRequired));
    await fireEvent.press(screen.getByRole('checkbox', { name: lessonPrep.items[0]!.name }));
    await fireEvent.changeText(screen.getByLabelText(REVIEW), '  أسبوع جيد  ');
    await fireEvent.changeText(screen.getByLabelText(SUPPORT), ' أحتاج مراجعة الحفظ ');
    await pressSave();
    expect(savedInput()).toEqual({
      period: 'weekly',
      periodStart: '2026-11-22',
      entries: [
        { habitId: memorization.id, status: 'done' },
        { habitId: fiqh.id, status: 'not_done' },
        { habitId: tazkiyah.id, status: 'not_required' },
        { habitId: lessonPrep.id, status: 'not_done', checkedItemIds: [lessonPrep.items[0]!.id] },
      ],
      reviewText: 'أسبوع جيد',
      supportRequestText: 'أحتاج مراجعة الحفظ',
      expectedUpdatedAt: '-infinity',
    });
  });

  test('empty texts are omitted; save is disabled until every tristate is set', async () => {
    await renderWeekly();
    expect(saveButton().props.accessibilityState?.disabled ?? saveButton().props['aria-disabled']).toBeTruthy();
    await setAll();
    await fireEvent.changeText(screen.getByLabelText(REVIEW), '   ');
    await pressSave();
    const input = savedInput();
    expect(input).not.toHaveProperty('reviewText');
    expect(input).not.toHaveProperty('supportRequestText');
    expect(input.entries as unknown[]).toHaveLength(weeklyHabits.length);
    await expectOutcome(ar.weekly.banner.failed(1));
  });

  test('a save error shows the mapped message and keeps the draft', async () => {
    mockSaveLog.mockRejectedValueOnce(new Error('network down'));
    await renderWeekly();
    await setAll();
    await fireEvent.changeText(screen.getByLabelText(REVIEW), 'نص');
    await pressSave();
    expect(await screen.findByText(new RegExp(`^${ar.errors.UNKNOWN}`))).toBeTruthy();
    expect(await AsyncStorage.getItem('draft:u-1:weekly:2026-11-22')).not.toBeNull();
  });

  test('draft is keyed per week: navigating never writes one week under the other', async () => {
    mockToday = '2026-11-24';
    await renderWeekly();
    await fireEvent.changeText(screen.getByLabelText(REVIEW), 'نص هذا الأسبوع');
    await waitFor(async () =>
      expect(await AsyncStorage.getItem('draft:u-1:weekly:2026-11-22')).toContain('نص هذا الأسبوع'),
    );
    await fireEvent.press(screen.getByRole('button', { name: ar.weekly.prevWeek }));
    await screen.findByText(TITLE_PREVIOUS);
    await new Promise((r) => setTimeout(r, 20));
    expect(await AsyncStorage.getItem('draft:u-1:weekly:2026-11-15')).toBeNull();
  });

  test('an unsaved edit of a saved week is kept after a failed save and shown again with a notice', async () => {
    mockToday = '2026-11-24';
    fakeDb.logs['2026-11-22'] = {
      id: 'l1',
      user_id: 'u-1',
      period: 'weekly',
      period_start: '2026-11-22',
      note: null,
      review_text: 'مراجعة محفوظة',
      support_request_text: null,
      updated_at: '2020-01-01T00:00:00.000Z',
      log_entries: weeklyHabits.map((h, i) => ({
        id: `e${i}`,
        habit_id: h.id,
        status: 'done' as const,
        log_entry_items: h.items.map((it) => ({ entry_id: `e${i}`, habit_item_id: it.id })),
      })),
    };
    mockSaveLog.mockRejectedValueOnce(new Error('network down'));
    const first = await renderWeekly();
    await waitFor(() => expect(screen.getByLabelText(REVIEW).props.value).toBe('مراجعة محفوظة'));
    await fireEvent.changeText(screen.getByLabelText(REVIEW), 'مراجعة معدّلة');
    await pressSave();
    expect(await screen.findByText(new RegExp(ar.today.banner.draftKept))).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: ar.weekly.prevWeek }));
    await screen.findByText(TITLE_PREVIOUS);
    await fireEvent.press(screen.getByRole('button', { name: ar.weekly.nextWeek }));
    await screen.findByText(TITLE_CURRENT);
    await waitFor(() => expect(screen.getByLabelText(REVIEW).props.value).toBe('مراجعة معدّلة'));

    await first.unmount();
    await renderWeekly();
    await waitFor(() => expect(screen.getByLabelText(REVIEW).props.value).toBe('مراجعة معدّلة'));
    expect(screen.getByText(ar.today.banner.draftTitle)).toBeTruthy();
  });

  test('a saved server log wins over a draft and fills the form', async () => {
    fakeDb.logs['2026-11-22'] = {
      id: 'l1',
      user_id: 'u-1',
      period: 'weekly',
      period_start: '2026-11-22',
      note: null,
      review_text: 'مراجعة محفوظة',
      support_request_text: null,
      log_entries: weeklyHabits.map((h, i) => ({
        id: `e${i}`,
        habit_id: h.id,
        status: 'done' as const,
        log_entry_items: h.items.map((it) => ({ entry_id: `e${i}`, habit_item_id: it.id })),
      })),
    };
    await AsyncStorage.setItem('draft:u-1:weekly:2026-11-22', JSON.stringify({ reviewText: 'مسوّدة' }));
    await renderWeekly();
    await waitFor(() => expect(screen.getByLabelText(REVIEW).props.value).toBe('مراجعة محفوظة'));
  });
});

describe('last-week banner (F-24)', () => {
  test('shown when previous week has no log and is within grace', async () => {
    mockToday = '2026-11-24';
    await renderWeekly();
    // QA-30: the banner names the week it is about, under the current week's heading.
    expect(await screen.findByText(LAST_WEEK_TITLE)).toBeTruthy();
  });
  test('hidden after the grace period', async () => {
    await renderWeekly();
    await waitFor(() => expect(mockFetchActiveHabits).toHaveBeenCalled());
    expect(screen.queryByTestId('last-week-title')).toBeNull();
  });
  test('hidden when the previous week already has a log', async () => {
    mockToday = '2026-11-24';
    fakeDb.logs['2026-11-15'] = {
      id: 'l0',
      user_id: 'u-1',
      period: 'weekly',
      period_start: '2026-11-15',
      note: null,
      log_entries: [],
    };
    await renderWeekly();
    await waitFor(() => expect(fakeDb.calls.some((c) => c.filters.period_start === '2026-11-15')).toBe(true));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByTestId('last-week-title')).toBeNull();
  });
  test('the button navigates to the previous week', async () => {
    mockToday = '2026-11-24';
    await renderWeekly();
    await fireEvent.press(await screen.findByRole('button', { name: ar.weekly.lastWeek.action }));
    expect(await screen.findByText(TITLE_PREVIOUS)).toBeTruthy();
    expect(mockFetchActiveHabits).toHaveBeenLastCalledWith(expect.anything(), '2026-11-15', 'weekly');
  });
});

describe('week navigation', () => {
  test('prev arrow shows the previous week; next returns', async () => {
    mockToday = '2026-11-24';
    await renderWeekly();
    await fireEvent.press(screen.getByRole('button', { name: ar.weekly.prevWeek }));
    expect(await screen.findByText(TITLE_PREVIOUS)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: ar.weekly.nextWeek }));
    expect(await screen.findByText(TITLE_CURRENT)).toBeTruthy();
  });
  test('prev is disabled when the previous week is out of grace', async () => {
    await renderWeekly();
    const prev = screen.getByRole('button', { name: ar.weekly.prevWeek });
    expect(prev.props.accessibilityState?.disabled ?? prev.props['aria-disabled']).toBe(true);
  });
});

describe('useWeek', () => {
  async function week(offset: 0 | -1, today: string) {
    mockToday = today;
    resetSettingsCache();
    const { result } = await renderHook(() => ({ w: useWeek(offset), s: useSettings() }));
    await waitFor(() => expect(result.current.s.loading).toBe(false));
    return result.current.w;
  }
  test('offsets', async () => {
    expect(await week(0, '2026-11-26')).toMatchObject({
      weekStart: '2026-11-22',
      weekEnd: '2026-11-28',
      canEdit: true,
      isCurrent: true,
    });
    expect(await week(-1, '2026-11-26')).toMatchObject({
      weekStart: '2026-11-15',
      weekEnd: '2026-11-21',
      isCurrent: false,
    });
  });
  test('grace boundary: day 3 editable, day 4 not', async () => {
    expect((await week(-1, '2026-11-24')).canEdit).toBe(true); // weekEnd + 3
    expect((await week(-1, '2026-11-25')).canEdit).toBe(false); // weekEnd + 4
    expect((await week(0, '2026-11-22')).canEdit).toBe(true);
  });
});

describe('formatDayMonth', () => {
  test('Arabic month name with Western digits', () => {
    expect(formatDayMonth('2026-11-22')).toBe('22 نوفمبر');
    expect(formatDayMonth('2026-01-05')).toBe('5 يناير');
  });
  test('falls back to the month table when Intl throws', () => {
    const spy = jest.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
      throw new RangeError('no locale');
    });
    try {
      expect(formatDayMonth('2026-11-22')).toBe('22 نوفمبر');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('WeekHeader', () => {
  test('a week spanning two Hijri months shows both', async () => {
    await render(
      <WeekHeader
        weekStart="2026-12-06"
        weekEnd="2026-12-12"
        onPrev={() => undefined}
        onNext={() => undefined}
        canPrev
        canNext={false}
      />,
    );
    expect(screen.getByText('جمادى الآخرة – رجب 1448')).toBeTruthy();
    expect(screen.getByText('الأسبوع من 6 ديسمبر إلى 12 ديسمبر')).toBeTruthy();
  });
});

// QA-09: the exclude switch of a weekly checklist speaks of the week, not of today.
test('a weekly checklist offers «غير مطلوب هذا الأسبوع», never «غير مطلوب اليوم»', async () => {
  await renderWeekly();
  expect(screen.getByRole('checkbox', { name: ar.today.notRequiredThisWeek })).toBeTruthy();
  expect(screen.queryByRole('checkbox', { name: ar.today.notRequiredToday })).toBeNull();
});

// ───────────── OQ-3 (owner decision): the student sees what became of a support request ─────────────

/** Staff-only text (support_notes since 0016) that must never reach the student, even if a row carried it. */
const STAFF_NOTE = 'ملاحظة داخلية: تواصلنا مع وليّ أمره';
const REQUEST = 'أحتاج مساعدة في مراجعة الحفظ';

function seedWeekWithRequest(status: 'none' | 'open' | 'handled', text: string | null = REQUEST) {
  fakeDb.logs['2026-11-22'] = {
    id: 'l1',
    user_id: 'u-1',
    period: 'weekly',
    period_start: '2026-11-22',
    note: null,
    review_text: 'مراجعة محفوظة',
    support_request_text: text,
    support_status: status,
    updated_at: '2026-11-24T10:00:00.000Z',
    log_entries: weeklyHabits.map((h, i) => ({
      id: `e${i}`,
      habit_id: h.id,
      status: 'done' as const,
      log_entry_items: h.items.map((it) => ({ entry_id: `e${i}`, habit_item_id: it.id })),
    })),
    // why: simulates a server that leaked the staff note on the row — the app must still never show it.
    ...(status === 'handled' ? { handled_note: STAFF_NOTE } : {}),
  } as (typeof fakeDb.logs)[string];
}

/** save_log as the server runs it (0016/0020), through the preview fake: same text keeps «handled», a new text re-opens. */
function saveThroughFake() {
  const actual = jest.requireActual('@awrad/supabase-client');
  const { fakeSupabase } = jest.requireActual('./helpers/today-fixture');
  mockSaveLog.mockImplementation((_client: unknown, input: unknown) => actual.saveLog(fakeSupabase, input));
}

const supportStatus = () => screen.queryByTestId('support-status');

describe('support request status (OQ-3)', () => {
  test('an open request shows that it was sent', async () => {
    seedWeekWithRequest('open');
    await renderWeekly();
    await waitFor(() => expect(supportStatus()).toHaveTextContent(ar.weekly.supportStatus.open));
    expect(screen.queryByText(ar.weekly.supportStatus.handled)).toBeNull();
  });

  test('a handled request says so — and the staff note is never fetched or shown', async () => {
    seedWeekWithRequest('handled');
    await renderWeekly();
    await waitFor(() => expect(supportStatus()).toHaveTextContent(ar.weekly.supportStatus.handled));
    expect(screen.queryByText(new RegExp(STAFF_NOTE))).toBeNull();
    expect(fakeDb.calls.some((c) => c.table === 'support_notes')).toBe(false);
    const logSelects = fakeDb.calls.filter((c) => c.table === 'logs').map((c) => c.select ?? '');
    expect(logSelects.length).toBeGreaterThan(0);
    for (const select of logSelects) {
      expect(select).toContain('support_status');
      expect(select).not.toMatch(/handled|support_notes|\*/);
    }
  });

  test('no request, or a text not saved yet, shows no status', async () => {
    seedWeekWithRequest('none', null);
    await renderWeekly();
    await waitFor(() => expect(screen.getByLabelText(REVIEW).props.value).toBe('مراجعة محفوظة'));
    expect(supportStatus()).toBeNull();
    await fireEvent.changeText(screen.getByLabelText(SUPPORT), 'طلب لم يُحفظ بعد');
    expect(supportStatus()).toBeNull();
  });

  test('editing a handled request hides its status until saved; after the save it is sent again (save_log re-opens it)', async () => {
    seedWeekWithRequest('handled');
    saveThroughFake();
    await renderWeekly();
    await waitFor(() => expect(supportStatus()).toHaveTextContent(ar.weekly.supportStatus.handled));
    await fireEvent.changeText(screen.getByLabelText(SUPPORT), `${REQUEST} وأيضًا التفسير`);
    expect(supportStatus()).toBeNull();
    await pressSave();
    await waitFor(() => expect(supportStatus()).toHaveTextContent(ar.weekly.supportStatus.open));
    expect(fakeDb.logs['2026-11-22']?.support_status).toBe('open');
  });

  test('saving the week with the same request text keeps it handled', async () => {
    seedWeekWithRequest('handled');
    saveThroughFake();
    await renderWeekly();
    await waitFor(() => expect(supportStatus()).toHaveTextContent(ar.weekly.supportStatus.handled));
    await fireEvent.changeText(screen.getByLabelText(REVIEW), 'مراجعة معدّلة');
    await pressSave();
    await expectOutcome(ar.weekly.banner.achieved);
    expect(fakeDb.logs['2026-11-22']?.support_status).toBe('handled');
    expect(supportStatus()).toHaveTextContent(ar.weekly.supportStatus.handled);
  });

  test('emptying the request and saving clears the status', async () => {
    seedWeekWithRequest('open');
    saveThroughFake();
    await renderWeekly();
    await waitFor(() => expect(supportStatus()).toHaveTextContent(ar.weekly.supportStatus.open));
    await fireEvent.changeText(screen.getByLabelText(SUPPORT), '   ');
    await pressSave();
    await waitFor(() => expect(fakeDb.logs['2026-11-22']?.support_status).toBe('none'));
    await waitFor(() => expect(supportStatus()).toBeNull());
  });
});

// Fix round 1 (review M4): staff handling a request touches the row (updated_at) but not its content
// (content_updated_at, 0023). The student's save of the week loaded before must go through; another tab's save
// still conflicts.
describe('support handling is not a content change (0023)', () => {
  const T0 = '2026-11-24T10:00:00.000001+00:00';

  function seedLoaded() {
    seedWeekWithRequest('open');
    const row = fakeDb.logs['2026-11-22']!;
    row.updated_at = T0;
    row.content_updated_at = T0;
  }

  test('a request handled after the screen loaded: the student still saves the week', async () => {
    seedLoaded();
    saveThroughFake();
    await renderWeekly();
    await waitFor(() => expect(supportStatus()).toHaveTextContent(ar.weekly.supportStatus.open));
    // The supervisor handles it now: the row moves (updated_at), its content does not.
    Object.assign(fakeDb.logs['2026-11-22']!, { support_status: 'handled', updated_at: '2026-11-24T11:00:00.000002+00:00' });

    await fireEvent.changeText(screen.getByLabelText(REVIEW), 'مراجعة بعد المعالجة');
    await pressSave();
    expect(savedInput()).toMatchObject({ expectedUpdatedAt: T0 });
    await expectOutcome(ar.weekly.banner.achieved);
    expect(screen.queryByText(ar.errors.LOG_CHANGED)).toBeNull();
    expect(fakeDb.logs['2026-11-22']).toMatchObject({ review_text: 'مراجعة بعد المعالجة', support_status: 'handled' });
  });

  test('another tab saved the week (content moved): the save is still refused with LOG_CHANGED', async () => {
    seedLoaded();
    saveThroughFake();
    await renderWeekly();
    await waitFor(() => expect(supportStatus()).toHaveTextContent(ar.weekly.supportStatus.open));
    const T1 = '2026-11-24T11:00:00.000002+00:00';
    Object.assign(fakeDb.logs['2026-11-22']!, { review_text: 'من تبويب آخر', updated_at: T1, content_updated_at: T1 });

    await fireEvent.changeText(screen.getByLabelText(REVIEW), 'من هذا التبويب');
    await pressSave();
    expect(await screen.findByText(ar.errors.LOG_CHANGED)).toBeTruthy();
    expect(fakeDb.logs['2026-11-22']?.review_text).toBe('من تبويب آخر');
  });
});

// Fix round 1 (review I1, M12): the weekly screen keeps the draft's version too, and LOG_CHANGED there offers the reload.
describe('weekly — a restored draft keeps its version (QA-05)', () => {
  test('restart with a draft made on an older version: the save names that version and is refused with LOG_CHANGED', async () => {
    const V0 = '2026-11-24T10:00:00.000001+00:00';
    seedWeekWithRequest('none', null);
    Object.assign(fakeDb.logs['2026-11-22']!, { updated_at: V0, content_updated_at: V0 });
    saveThroughFake();
    const first = await renderWeekly();
    await waitFor(() => expect(screen.getByLabelText(REVIEW).props.value).toBe('مراجعة محفوظة'));
    const V1 = '2026-11-24T10:05:00.000002+00:00';
    Object.assign(fakeDb.logs['2026-11-22']!, { review_text: 'من جهاز آخر', updated_at: V1, content_updated_at: V1 });
    await fireEvent.changeText(screen.getByLabelText(REVIEW), 'من هذا الجهاز');
    await waitFor(async () =>
      expect(JSON.parse((await AsyncStorage.getItem('draft:u-1:weekly:2026-11-22'))!)).toMatchObject({ base: V0 }),
    );
    await first.unmount();

    await renderWeekly();
    await waitFor(() => expect(screen.getByLabelText(REVIEW).props.value).toBe('من هذا الجهاز'));
    expect(screen.getByText(ar.errors.LOG_CHANGED)).toBeTruthy();
    await pressSave();
    expect(savedInput()).toMatchObject({ expectedUpdatedAt: V0 });
    expect(fakeDb.logs['2026-11-22']?.review_text).toBe('من جهاز آخر');
  });
});

// Fix round 1 (review M1, M12): weekly LOG_CHANGED → the reload asks, then shows the other save.
test('weekly: LOG_CHANGED offers a reload that asks before dropping the edits, then shows the other save', async () => {
  const V0 = '2026-11-24T10:00:00.000001+00:00';
  seedWeekWithRequest('none', null);
  Object.assign(fakeDb.logs['2026-11-22']!, { updated_at: V0, content_updated_at: V0 });
  saveThroughFake();
  await renderWeekly();
  await waitFor(() => expect(screen.getByLabelText(REVIEW).props.value).toBe('مراجعة محفوظة'));
  const V1 = '2026-11-24T10:05:00.000002+00:00';
  Object.assign(fakeDb.logs['2026-11-22']!, { review_text: 'من جهاز آخر', updated_at: V1, content_updated_at: V1 });
  await fireEvent.changeText(screen.getByLabelText(REVIEW), 'من هذا الجهاز');
  await pressSave();
  expect(await screen.findByText(ar.errors.LOG_CHANGED)).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: ar.today.banner.reload }));
  expect(screen.getByText(ar.today.banner.reloadConfirm)).toBeTruthy();
  expect(screen.getByLabelText(REVIEW).props.value).toBe('من هذا الجهاز');
  await fireEvent.press(screen.getByRole('button', { name: ar.today.banner.reloadConfirmAction }));
  await waitFor(() => expect(screen.getByLabelText(REVIEW).props.value).toBe('من جهاز آخر'));
  expect(screen.queryByText(ar.errors.LOG_CHANGED)).toBeNull();
  await pressSave();
  expect(savedInput()).toMatchObject({ expectedUpdatedAt: V1 });
  await expectOutcome(ar.weekly.banner.achieved);
});

// Fix round 1 (review M2): the weekly screen keeps what it shows when a focus refetch fails.
test('web: a failed refetch on focus keeps the loaded week', async () => {
  const g = globalThis as unknown as Record<string, unknown> & { window: Record<string, unknown> };
  const win = new EventTarget();
  g.window.addEventListener = win.addEventListener.bind(win);
  g.window.removeEventListener = win.removeEventListener.bind(win);
  g.document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const os = jest.replaceProperty(Platform, 'OS', 'web');
  try {
    seedWeekWithRequest('none', null);
    await renderWeekly();
    await waitFor(() => expect(screen.getByLabelText(REVIEW).props.value).toBe('مراجعة محفوظة'));
    fakeDb.failLogRead = true;
    await act(async () => {
      win.dispatchEvent(new Event('focus'));
    });
    await act(async () => {});
    expect(screen.queryByText(ar.weekly.loadFailed)).toBeNull();
    expect(screen.getByLabelText(REVIEW).props.value).toBe('مراجعة محفوظة');
  } finally {
    await cleanup();
    delete g.window.addEventListener;
    delete g.window.removeEventListener;
    delete g.document;
    os.restore();
  }
});
