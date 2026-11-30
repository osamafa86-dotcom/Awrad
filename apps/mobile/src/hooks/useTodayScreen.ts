import { addDays, computeDayStatus, isWithinBackfill, type HabitDef } from '@awrad/domain';
import { useCallback, useEffect, useState } from 'react';

import { localToday } from '../lib/clock';
import { draftKey, isNewerDraft } from '../lib/drafts';
import {
  buildSaveInput,
  draftBase,
  entriesFromDraft,
  entriesFromLog,
  firstUnspecified,
  markAllDone as allDone,
  remainingCount,
  type DayDraft,
  type EntryMap,
  type HabitEntryState,
  type StoredDraft,
} from '../lib/today';
import { useAppSession } from './SessionProvider';
import { useActiveHabits } from './useActiveHabits';
import { useDraft } from './useDraft';
import { contentSavedAt, logVersion, useLog } from './useLog';
import { useSaveLog, type SaveError } from './useSaveLog';

// The habit list the payload was built from is stale: reload it (keeping the student's edits).
const STALE_HABIT_ERRORS: ReadonlySet<SaveError> = new Set([
  'INACTIVE_HABIT',
  'INVALID_ITEM',
  'FREQUENCY_MISMATCH',
  'MISSING_ENTRY',
]);
import { useSettings, type UseSettings } from './useSettings';
import { useStreak } from './useStreak';
import { useWebLifecycle } from './useWebLifecycle';

export type BannerState =
  | { kind: 'achieved' | 'failed' | 'neutral'; completionPct: number | null; remaining: number }
  /** `draftKept`: unsaved edits are on this device. */
  | { kind: 'error'; code: SaveError; draftKept: boolean };

export interface TodayScreenState {
  settings: UseSettings;
  /** The date shown (`YYYY-MM-DD`), null until the student's "today" is known. */
  date: string | null;
  today: string | null;
  canPrev: boolean;
  canNext: boolean;
  goPrev(): void;
  goNext(): void;
  habits: HabitDef[];
  loading: boolean;
  loadError: boolean;
  retryLoad(): void;
  entries: EntryMap;
  note: string;
  setNote(note: string): void;
  setEntry(habitId: string, entry: HabitEntryState): void;
  markAllDone(): void;
  canSave: boolean;
  /** The first tristate habit still without a status (the disabled-save reason). */
  missingHabit: HabitDef | null;
  saving: boolean;
  save(): Promise<void>;
  /** After LOG_CHANGED (QA-05): drop this device's edits and show the version saved elsewhere. */
  reload(): Promise<void>;
  /** This screen holds edits not saved yet (kept as a draft on the device): a reload would drop them (review M1). */
  unsaved: boolean;
  banner: BannerState | null;
  /** The edits shown came back from this device's unsaved draft (newer than any saved log): not saved yet. */
  draftRestored: boolean;
  streak: number | null;
}

/**
 * State and actions of the daily log screen (F-10…F-16). `readOnly` (Task 2.6) disables editing,
 * navigation and drafts. `initialDate` defaults to the student's today (BR-08).
 */
export function useTodayScreen({
  initialDate,
  readOnly = false,
}: { initialDate?: string; readOnly?: boolean } = {}): TodayScreenState {
  const settings = useSettings();
  const { profile } = useAppSession();
  const uid = profile?.id ?? null;
  const today = settings.loading ? null : localToday(settings.timezone);
  const [chosen, setChosen] = useState<string | null>(initialDate ?? null);
  const date = chosen ?? today;

  const habitsQ = useActiveHabits(date, 'daily');
  const logQ = useLog('daily', date);
  // Keyed by user (mobile I3): another student's unsaved edits on a shared phone are never read here.
  const draftQ = useDraft<StoredDraft<DayDraft>>(date && uid && !readOnly ? draftKey(uid, 'daily', date) : null);
  const saver = useSaveLog();
  const streakQ = useStreak();

  // Local edits for the date shown, hydrated once per date. `dirty` = not saved yet, i.e. kept as a draft;
  // `restored` = hydrated from such a draft; `savedAt` = when it was last edited; `base` = the saved version the
  // edits were made on (QA-05): save_log refuses the write if the log has moved on since (LOG_CHANGED).
  const [local, setLocal] = useState<
    ({ date: string; dirty: boolean; restored: boolean; savedAt?: string; base?: string } & DayDraft) | null
  >(null);
  const [banner, setBanner] = useState<{ date: string; state: BannerState } | null>(null);

  const ready = date !== null && !habitsQ.loading && !logQ.loading && draftQ.loaded;
  useEffect(() => {
    if (!ready || !date || local?.date === date) return;
    // The saved server log wins, unless this device holds an unsaved edit made after the log was last saved
    // (mobile I4: «حفظنا مسوّدتك» must stay true for an edit of an already-saved day).
    const draft = draftQ.draft;
    const fromDraft = draft !== null && (!logQ.log || isNewerDraft(draft.savedAt, contentSavedAt(logQ.log)));
    const next: DayDraft = fromDraft
      ? { entries: entriesFromDraft(habitsQ.habits, draft), note: draft.note ?? '' }
      : logQ.log
        ? { entries: entriesFromLog(habitsQ.habits, logQ.entries), note: logQ.log.note ?? '' }
        : { entries: entriesFromDraft(habitsQ.habits, null), note: '' };
    // Review I1: a restored draft keeps the version its edits were made on, so a reload or restart cannot turn it into
    // a save over a version this device never showed. When that version is no longer the saved one, say so at once.
    const base = fromDraft ? draftBase(draft) : logVersion(logQ.log);
    setLocal({
      date,
      dirty: fromDraft,
      restored: fromDraft,
      savedAt: fromDraft ? draft.savedAt : undefined,
      base,
      ...next,
    });
    if (fromDraft && base !== logVersion(logQ.log)) {
      setBanner({ date, state: { kind: 'error', code: 'LOG_CHANGED', draftKept: false } });
    }
  }, [ready, date, local?.date, logQ.log, logQ.entries, habitsQ.habits, draftQ.draft]);

  // QA-05: a newer saved version arrived (another tab or device, picked up on focus) and nothing here is
  // unsaved — show it, so the next save is made on what the student actually sees.
  const serverVersion = logVersion(logQ.log);
  useEffect(() => {
    if (!ready || !date || !logQ.log) return;
    const log = logQ.log;
    setLocal((l) =>
      !l || l.date !== date || l.dirty || l.base === serverVersion
        ? l
        : {
            ...l,
            restored: false,
            base: serverVersion,
            entries: entriesFromLog(habitsQ.habits, logQ.entries),
            note: log.note ?? '',
          },
    );
  }, [ready, date, serverVersion, logQ.log, logQ.entries, habitsQ.habits]);

  // Keep edits on the device until a successful save (never in read-only mode: no draft key).
  const { setDraft } = draftQ;
  // `setDraft` is keyed by `date`, so only write when `local` belongs to that same date — otherwise
  // navigating would store one day's edits under the next day's key.
  useEffect(() => {
    if (local?.dirty && local.date === date) {
      setDraft({ entries: local.entries, note: local.note, savedAt: local.savedAt, base: local.base });
    }
  }, [local, date, setDraft]);

  const current = local && local.date === date ? local : null;
  const entries = current?.entries ?? {};
  const note = current?.note ?? '';
  const habits = habitsQ.habits;

  const update = useCallback(
    (fn: (d: DayDraft) => DayDraft) => {
      if (readOnly || !date) return;
      // Functional update so quick successive taps never drop one.
      setLocal((l) =>
        l && l.date === date
          ? {
              date,
              dirty: true,
              restored: l.restored,
              savedAt: new Date().toISOString(),
              base: l.base,
              ...fn({ entries: l.entries, note: l.note }),
            }
          : l,
      );
      // A "saved" banner no longer describes the edited day; an error stays until the next attempt.
      setBanner((b) => (b && b.state.kind !== 'error' ? null : b));
    },
    [readOnly, date],
  );

  const setEntry = useCallback(
    (habitId: string, entry: HabitEntryState) =>
      update((d) => ({ ...d, entries: { ...d.entries, [habitId]: entry } })),
    [update],
  );
  const setNote = useCallback((n: string) => update((d) => ({ ...d, note: n })), [update]);
  const markAllDone = useCallback(
    () => update((d) => ({ ...d, entries: allDone(habits) })),
    [update, habits],
  );

  const missingHabit = firstUnspecified(habits, entries);
  const loading = !ready || current === null;
  const canSave = !readOnly && !loading && habits.length > 0 && missingHabit === null;

  const save = useCallback(async () => {
    if (!canSave || !date || saver.saving) return;
    const base = current?.base;
    const input = { ...buildSaveInput(habits, entries, date, note), ...(base ? { expectedUpdatedAt: base } : {}) };
    const error = await saver.save(input);
    if (error) {
      // The last code stays in the banner until a new result arrives; the draft stays on the device
      // (after LOG_CHANGED until the student reloads, which drops it).
      setBanner({
        date,
        state: { kind: 'error', code: error, draftKept: current?.dirty === true && error !== 'LOG_CHANGED' },
      });
      // Removed habits then drop out of the payload; new ones show as unspecified.
      if (STALE_HABIT_ERRORS.has(error)) habitsQ.refetch();
      return;
    }
    // F-15: the day's state right away, computed locally (BR-01/BR-02).
    const status = computeDayStatus(habits, input.entries, date, settings.thresholdPct);
    setBanner({
      date,
      state: {
        kind: status.state,
        completionPct: status.completionPct,
        remaining: remainingCount(habits, input.entries),
      },
    });
    await draftQ.clearDraft();
    // Saved state is clean; edits made while saving are written back as a draft (new object → effect).
    setLocal((l) => {
      if (!l || l.date !== date) return l;
      return l.entries === entries && l.note === note ? { ...l, dirty: false, restored: false } : { ...l };
    });
    void streakQ.refetch();
    // The version just written becomes the base of any further edit (save_log returns only the id).
    const fresh = await logQ.refetch({ background: true });
    if (fresh) setLocal((l) => (l && l.date === date ? { ...l, base: logVersion(fresh) } : l));
  }, [
    canSave,
    date,
    saver,
    habits,
    entries,
    note,
    current?.dirty,
    settings.thresholdPct,
    draftQ,
    logQ,
    streakQ,
    habitsQ,
  ]);

  const canPrev =
    !readOnly &&
    date !== null &&
    today !== null &&
    isWithinBackfill(addDays(date, -1), today, settings.backfillDays);
  const canNext = !readOnly && date !== null && today !== null && date < today;
  const goPrev = useCallback(() => {
    if (canPrev && date) setChosen(addDays(date, -1));
  }, [canPrev, date]);
  const goNext = useCallback(() => {
    if (canNext && date) setChosen(addDays(date, 1));
  }, [canNext, date]);

  const shownBanner = banner && banner.date === date ? banner.state : null;

  const reload = useCallback(async () => {
    if (!date) return;
    setBanner(null);
    await draftQ.clearDraft();
    await logQ.refetch();
    setLocal(null); // re-hydrates from the fresh log (the draft is gone)
  }, [date, draftQ, logQ]);

  useWebLifecycle({
    // QA-05: pick up a save made in another tab or on another device, unless this screen holds unsaved edits.
    onFocus: () => {
      if (!readOnly && current && !current.dirty && !saver.saving) void logQ.refetch({ background: true });
    },
    // QA-14: a save that failed for want of a connection is retried once when the browser is back online.
    onOnline: () => {
      if (shownBanner?.kind === 'error' && shownBanner.code === 'UNKNOWN' && canSave) void save();
    },
  });

  return {
    settings,
    date,
    today,
    canPrev,
    canNext,
    goPrev,
    goNext,
    habits,
    loading,
    loadError: Boolean(habitsQ.error || logQ.error),
    retryLoad: () => {
      setLocal(null); // re-hydrate from the fresh data
      habitsQ.refetch();
      void logQ.refetch();
    },
    entries,
    note,
    setNote,
    setEntry,
    markAllDone,
    canSave,
    missingHabit,
    saving: saver.saving,
    save,
    reload,
    banner: shownBanner,
    draftRestored: current?.restored === true && current.dirty,
    unsaved: current?.dirty === true,
    streak: streakQ.streak,
  };
}
