import { useEffect, useState } from 'react';

import { supabase } from '../lib/supabase';
import { useAppSession } from './SessionProvider';

export type WeekStart = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface AppSettings {
  backfillDays: number;
  thresholdPct: number;
  hijriAdjustment: number;
  /** Days after a week ends in which it can still be logged (BR-06). */
  weeklyGraceDays: number;
  weekStartsOn: WeekStart;
  /** Reminder time (`HH:MM`) a student gets when switching the daily reminder on. */
  defaultReminderTime: string;
  /** The student's zone (BR-08): profile, then group, then Asia/Riyadh. */
  timezone: string;
}

export interface UseSettings extends AppSettings {
  loading: boolean;
  /** The student's group name (OQ-4, Settings header); null without a group or until loaded. RLS: groups are readable. */
  groupName: string | null;
  /** The zone without the student's own choice: the group's, then Asia/Riyadh (QA-43: «افتراضي المجموعة»). */
  groupTimezone: string;
}

const FALLBACK_TIMEZONE = 'Asia/Riyadh';
// The migration defaults (0001_core.sql), used only if the settings cannot be read; the server enforces anyway.
const DEFAULTS: Omit<AppSettings, 'timezone'> = {
  backfillDays: 2,
  thresholdPct: 100,
  hijriAdjustment: 0,
  weeklyGraceDays: 3,
  weekStartsOn: 0,
  defaultReminderTime: '21:00',
};

interface Loaded {
  shared: Omit<AppSettings, 'timezone' | 'weekStartsOn'>;
  group: { timezone: string | null; weekStartsOn: WeekStart; name: string | null } | null;
}

// One fetch per group, shared by every screen (module-level store).
const cache = new Map<string, Promise<Loaded>>();

/** Test hook: forget cached settings (e.g. between test cases or after sign-out). */
export function resetSettingsCache(): void {
  cache.clear();
}

function num(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function hhmm(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^\d{2}:\d{2}/.test(value) ? value.slice(0, 5) : fallback;
}

async function load(groupId: string | null): Promise<Loaded> {
  const settingsReq = supabase
    .from('app_settings')
    .select('key, value')
    .in('key', ['backfill_days', 'streak_threshold_pct', 'hijri_adjustment_days', 'weekly_grace_days', 'default_reminder_time']);
  const groupReq = groupId
    ? supabase.from('groups').select('timezone, week_starts_on, name').eq('id', groupId).maybeSingle()
    : Promise.resolve({ data: null, error: null });
  const [settings, group] = await Promise.all([settingsReq, groupReq]);
  const byKey = new Map((settings.data ?? []).map((r) => [r.key, r.value as unknown]));
  return {
    shared: {
      backfillDays: num(byKey.get('backfill_days'), DEFAULTS.backfillDays),
      thresholdPct: num(byKey.get('streak_threshold_pct'), DEFAULTS.thresholdPct),
      hijriAdjustment: num(byKey.get('hijri_adjustment_days'), DEFAULTS.hijriAdjustment),
      weeklyGraceDays: num(byKey.get('weekly_grace_days'), DEFAULTS.weeklyGraceDays),
      defaultReminderTime: hhmm(byKey.get('default_reminder_time'), DEFAULTS.defaultReminderTime),
    },
    group: group.data
      ? {
          timezone: group.data.timezone,
          weekStartsOn: num(group.data.week_starts_on, 0) as WeekStart,
          name: group.data.name ?? null,
        }
      : null,
  };
}

function loadCached(groupId: string | null): Promise<Loaded> {
  const key = groupId ?? '';
  let p = cache.get(key);
  if (!p) {
    p = load(groupId).catch((e: unknown) => {
      cache.delete(key); // let the next screen retry
      throw e;
    });
    cache.set(key, p);
  }
  return p;
}

/** `app_settings` + the student's group (BR-05, BR-08, BR-09; its name for the Settings header, OQ-4), fetched once and shared. */
export function useSettings(): UseSettings {
  const { profile } = useAppSession();
  const groupId = profile?.group_id ?? null;
  const [loaded, setLoaded] = useState<{ key: string; value: Loaded | null } | null>(null);

  useEffect(() => {
    let live = true;
    const key = groupId ?? '';
    loadCached(groupId).then(
      (value) => live && setLoaded({ key, value }),
      () => live && setLoaded({ key, value: null }),
    );
    return () => {
      live = false;
    };
  }, [groupId]);

  const current = loaded && loaded.key === (groupId ?? '') ? loaded : null;
  const value = current?.value;
  return {
    ...DEFAULTS,
    ...value?.shared,
    weekStartsOn: value?.group?.weekStartsOn ?? DEFAULTS.weekStartsOn,
    timezone: profile?.timezone ?? value?.group?.timezone ?? FALLBACK_TIMEZONE,
    groupTimezone: value?.group?.timezone ?? FALLBACK_TIMEZONE,
    groupName: value?.group?.name ?? null,
    loading: current === null,
  };
}
