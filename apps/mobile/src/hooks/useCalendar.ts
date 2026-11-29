import { addDays, type DayState } from '@awrad/domain';
import { getCalendar } from '@awrad/supabase-client';
import { useMemo } from 'react';

import { supabase } from '../lib/supabase';
import { useAppSession } from './SessionProvider';
import { useAsyncData } from './useAsyncData';
import { monthBounds } from '../lib/month';
import { localToday } from '../lib/clock';
import { useSettings } from './useSettings';

export interface CalendarDay {
  date: string;
  state: DayState;
  completionPct: number | null;
  isToday: boolean;
  /** After the student's today: never logged, never rendered as «missing». */
  isFuture: boolean;
  /** Before the student joined and not logged (QA-12): a plain number, never «missing». */
  isBeforeJoin?: boolean;
}

export interface UseCalendar {
  /** Every day of the month, in order; empty until loaded. */
  days: CalendarDay[];
  loading: boolean;
  error: boolean;
  refetch(): Promise<void>;
}

/** F-31: the student's day states for a Gregorian month. */
export function useCalendar(month: string): UseCalendar {
  const settings = useSettings();
  const { session, profile } = useAppSession();
  const uid = session?.user.id ?? null;
  const joinedAt = profile?.joined_at ?? null;
  const today = settings.loading ? null : localToday(settings.timezone);
  const { from, to } = monthBounds(month);
  const key = uid && today ? `${uid}|${month}|${today}` : null;
  const q = useAsyncData(key, () => getCalendar(supabase, uid ?? '', from, to));

  const days = useMemo<CalendarDay[]>(() => {
    if (!q.data || !today) return [];
    const byDate = new Map(q.data.map((d) => [d.date, d]));
    const out: CalendarDay[] = [];
    for (let date = from; date <= to; date = addDays(date, 1)) {
      const row = byDate.get(date);
      const isFuture = date > today;
      out.push({
        date,
        // The server fills days from joined_at up to today (0021); a day it did not return is not logged.
        state: row?.state ?? 'missing',
        completionPct: row?.completionPct ?? null,
        isToday: date === today,
        isFuture,
        isBeforeJoin: !row && joinedAt !== null && date < joinedAt,
      });
    }
    return out;
  }, [q.data, today, from, to, joinedAt]);

  return { days, loading: q.loading, error: q.error, refetch: q.refetch };
}
