import type { EntryInput, EntryStatus, Frequency } from '@awrad/domain';
import type { Database } from '@awrad/supabase-client';
import { useCallback, useEffect, useState } from 'react';

import { supabase } from '../lib/supabase';
import { useAppSession } from './SessionProvider';

export type SupportStatus = Database['public']['Enums']['support_status'];

export interface LogRow {
  id: string;
  period: Frequency;
  period_start: string;
  note: string | null;
  review_text: string | null;
  support_request_text: string | null;
  /**
   * What became of the support request (OQ-3): none · open (sent) · handled. A column of the student's own row; the
   * staff's internal note lives in support_notes (0016), which this app never reads.
   */
  support_status: SupportStatus;
  /** When the row last changed for any reason (staff handling a support request included). */
  updated_at: string | null;
  /**
   * When save_log last wrote this log's content (0023): the version a save is made against (QA-05), and the time an
   * unsaved draft must be newer than to win on hydration (mobile I4). Staff handling a request does not move it.
   */
  content_updated_at: string | null;
}

interface NestedLog extends LogRow {
  log_entries: Array<{
    habit_id: string;
    status: EntryStatus;
    log_entry_items: Array<{ habit_item_id: string }> | null;
  }> | null;
}

export interface UseLog {
  log: LogRow | null;
  entries: EntryInput[];
  loading: boolean;
  error: unknown;
  /**
   * Reloads; resolves with the fresh log (null = none, or the load failed). `background` (a focus refetch, the read
   * after a save): a failure keeps what is loaded instead of replacing it with the load error (review M2).
   */
  refetch(opts?: { background?: boolean }): Promise<LogRow | null>;
}

interface Loaded {
  key: string;
  log: LogRow | null;
  entries: EntryInput[];
  error: unknown;
}

/** When the log's content was last saved (0023 `content_updated_at`; `updated_at` for a row read without it). */
export function contentSavedAt(log: LogRow | null): string | null {
  return log ? (log.content_updated_at ?? log.updated_at) : null;
}

/**
 * The version a save is made against (QA-05, migrations 0020/0023): the loaded log's `content_updated_at`, verbatim,
 * or `'-infinity'` when there was no log. Undefined (no check) only for a row without a timestamp.
 */
export function logVersion(log: LogRow | null): string | undefined {
  return log ? (contentSavedAt(log) ?? undefined) : '-infinity';
}

/** The signed-in student's log for one period, with entries and checked items, in one nested select. */
export function useLog(period: Frequency, periodStart: string | null): UseLog {
  const { profile } = useAppSession();
  const uid = profile?.id ?? null;
  const key = uid && periodStart ? `${uid}:${period}:${periodStart}` : null;
  const [state, setState] = useState<Loaded | null>(null);

  const fetchLog = useCallback(async (): Promise<Loaded | null> => {
    if (!uid || !periodStart || !key) return null;
    try {
      const { data, error } = await supabase
        .from('logs')
        // Named columns: the student's own row carries staff-side fields (handled_by/at) this app has no use for.
        .select(
          'id, period, period_start, note, review_text, support_request_text, support_status, updated_at, ' +
            'content_updated_at, ' +
            'log_entries(habit_id, status, log_entry_items(habit_item_id))',
        )
        .eq('user_id', uid)
        .eq('period', period)
        .eq('period_start', periodStart)
        .maybeSingle();
      if (error) return { key, log: null, entries: [], error };
      // why: a string-literal nested select is not inferred as an embed by the generated typings.
      const row = data as unknown as NestedLog | null;
      if (!row) return { key, log: null, entries: [], error: null };
      const entries: EntryInput[] = (row.log_entries ?? []).map((e) => ({
        habitId: e.habit_id,
        status: e.status,
        checkedItemIds: (e.log_entry_items ?? []).map((i) => i.habit_item_id),
      }));
      const log: LogRow = {
        id: row.id,
        period: row.period,
        period_start: row.period_start,
        note: row.note,
        review_text: row.review_text ?? null,
        support_request_text: row.support_request_text ?? null,
        support_status: row.support_status ?? 'none',
        updated_at: row.updated_at ?? null,
        content_updated_at: row.content_updated_at ?? null,
      };
      return { key, log, entries, error: null };
    } catch (error) {
      return { key, log: null, entries: [], error };
    }
  }, [uid, period, periodStart, key]);

  useEffect(() => {
    let live = true;
    void fetchLog().then((loaded) => {
      if (live && loaded) setState(loaded);
    });
    return () => {
      live = false;
    };
  }, [fetchLog]);

  const refetch = useCallback(
    async (opts?: { background?: boolean }) => {
      const loaded = await fetchLog();
      if (!loaded) return null;
      // A background read that fails leaves the loaded screen as it is; the next focus tries again.
      setState((prev) =>
        opts?.background && loaded.error && prev && prev.key === loaded.key && !prev.error ? prev : loaded,
      );
      return loaded.error ? null : loaded.log;
    },
    [fetchLog],
  );

  const current = state && state.key === key ? state : null;
  return {
    log: current?.log ?? null,
    entries: current?.entries ?? [],
    loading: current === null,
    error: current?.error ?? null,
    refetch,
  };
}
