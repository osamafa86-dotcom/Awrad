// Reads for the students pages (Server Components). The caller's cookie client is passed in, so RLS
// scopes every query: an admin sees everyone, a supervisor their groups' people.
import { getCalendar, getStudentSummary, type StudentSummary, type TypedClient } from '@awrad/supabase-client';
import { computeWeekStatus, type DayState, type EntryInput, type HabitDef } from '@awrad/domain';

import { chunk } from '../overview';
import { LOGS_PAGE, type GroupOption, type StudentFilters, type StudentRow } from '../students';
import type { Role } from '../access';

import { IDS_PER_QUERY, PAGE_SIZE } from './postgrest';

// why: `!group_id` names the FK. PostgREST also sees profiles ↔ groups many-to-many through group_supervisors,
// and rejects an unhinted embed with PGRST201 ("more than one relationship was found").
const PROFILE_COLUMNS =
  'id, full_name, username, role, group_id, is_active, is_tracked, joined_at, timezone, groups!group_id(name, timezone, week_starts_on)';

interface ProfileJoin {
  id: string;
  full_name: string;
  username: string;
  role: Role;
  group_id: string | null;
  is_active: boolean;
  is_tracked: boolean;
  joined_at: string;
  timezone: string | null;
  groups: { name: string; timezone: string; week_starts_on: number } | null;
}

function toRow(p: ProfileJoin): StudentRow {
  return {
    id: p.id,
    fullName: p.full_name,
    username: p.username,
    role: p.role,
    groupId: p.group_id,
    groupName: p.groups?.name ?? null,
    isActive: p.is_active,
    isTracked: p.is_tracked,
    joinedAt: p.joined_at,
  };
}

/**
 * The people on the students page, sorted by name. Group and status filters run here; the name search runs in the
 * browser. An admin gets every account, staff included (final review I3): the list is the way to a person's page, and
 * spec §7.3 has another admin reset the sheikh's password there. Anyone else keeps the earlier list: students and
 * supervisors (RLS: a supervisor's groups), and an admin only when tracked (spec §5: role ≠ tracking).
 */
export async function listStudents(
  client: TypedClient,
  filters: StudentFilters,
  viewerRole: Role | null,
): Promise<StudentRow[]> {
  let query = client.from('profiles').select(PROFILE_COLUMNS);
  if (viewerRole !== 'admin') query = query.or('role.neq.admin,is_tracked.eq.true');
  if (filters.group) query = query.eq('group_id', filters.group);
  if (filters.status) query = query.eq('is_active', filters.status === 'active');
  const { data, error } = await query.order('full_name');
  if (error) throw error;
  // why: the embedded `groups!group_id(...)` select is typed loosely by the generated relationships; its shape is fixed above.
  return (data as unknown as ProfileJoin[]).map(toRow);
}

export async function listGroups(client: TypedClient): Promise<GroupOption[]> {
  const { data, error } = await client.from('groups').select('id, name').order('name');
  if (error) throw error;
  return data;
}

/** The groups a supervisor may filter by: the ones they supervise (group_supervisors). */
export async function supervisedGroupIds(client: TypedClient, userId: string): Promise<Set<string>> {
  const { data, error } = await client.from('group_supervisors').select('group_id').eq('user_id', userId);
  if (error) throw error;
  return new Set(data.map((row) => row.group_id));
}

/**
 * When the account's sign-in lock ends (login_locked_until, spec §7.5), or null when it is not locked or cannot be
 * read: the line is a hint for the viewer, so a failed read only logs. The function answers null to anyone who may
 * not see the account (its generated type says string; it is nullable).
 */
export async function lockedUntil(client: TypedClient, userId: string): Promise<string | null> {
  const { data, error } = await client.rpc('login_locked_until', { p_user_id: userId });
  if (error) {
    console.error('students: load lock failed', error);
    return null;
  }
  // why: the generated Returns is `string`, but the SQL returns null for an account that is not locked.
  return (data as string | null) ?? null;
}

/** The hijri_adjustment_days setting (BR-09); 0 when it cannot be read. */
export async function hijriAdjustment(client: TypedClient): Promise<number> {
  const { data } = await client.from('app_settings').select('value').eq('key', 'hijri_adjustment_days').maybeSingle();
  const value = Number(data?.value ?? 0);
  return Number.isFinite(value) ? value : 0;
}

export interface StudentProfile extends StudentRow {
  /** The zone «today» is computed in (BR-08): the profile's, then the group's, then the default. */
  timezone: string | null;
  /** The group's first day of the week (0 = Sunday, the default without a group). */
  weekStartsOn: number;
}

/** One person's profile, or null when it does not exist or RLS hides it. */
export async function getStudentProfile(client: TypedClient, id: string): Promise<StudentProfile | null> {
  const { data, error } = await client.from('profiles').select(PROFILE_COLUMNS).eq('id', id).maybeSingle();
  // An id that is not a uuid is a 22P02 from PostgREST: just "not found". Anything else is worth a server log.
  if (error && error.code !== '22P02') console.error('students: load profile failed', error);
  if (error || !data) return null;
  const p = data as unknown as ProfileJoin;
  return {
    ...toRow(p),
    timezone: p.timezone ?? p.groups?.timezone ?? null,
    weekStartsOn: p.groups?.week_starts_on ?? 0,
  };
}

export type { StudentSummary };

/** A section that failed to load renders its own message instead of failing the page. */
export type Loaded<T> = { ok: true; data: T } | { ok: false };

async function attempt<T>(what: string, load: () => Promise<T>): Promise<Loaded<T>> {
  try {
    return { ok: true, data: await load() };
  } catch (error) {
    // Server log only; the section shows its generic message.
    console.error(`students: load ${what} failed`, error);
    return { ok: false };
  }
}

export function loadSummary(client: TypedClient, userId: string): Promise<Loaded<StudentSummary>> {
  return attempt('summary', () => getStudentSummary(client, { userId }));
}

export function loadCalendar(
  client: TypedClient,
  userId: string,
  from: string,
  to: string,
): Promise<Loaded<Array<{ date: string; state: DayState; completionPct: number | null }>>> {
  return attempt('calendar', () => getCalendar(client, userId, from, to));
}

export interface LogRow {
  period: 'daily' | 'weekly';
  /** `YYYY-MM-DD`: the day, or the first day of the week. */
  periodStart: string;
  /** A day's state (v_day_status), or a week's (computeWeekStatus, as in the weekly CSV: QA-23). */
  state: DayState | null;
  completionPct: number | null;
  /** The daily note, or the weekly review (D6: visible to the admin and the group's supervisor). */
  text: string | null;
  supportStatus: 'none' | 'open' | 'handled';
}

/** One page of the record: the newest `limit` logs, and whether older ones exist. */
export interface LogPage {
  rows: LogRow[];
  hasMore: boolean;
}

/**
 * The newest `limit` logs, daily and weekly, newest first, with each daily log's state (F-61: «عرض السجلّات الأقدم»
 * raises `limit` a page at a time). Reads `limit + 1` rows to know whether more exist, in `.range()` pages so
 * PostgREST's max_rows cannot cut the read short; (period_start, period) is unique per person, so pages do not
 * overlap. Through the viewer's client, so RLS keeps a supervisor to their groups.
 */
export function loadLogs(client: TypedClient, userId: string, limit = LOGS_PAGE): Promise<Loaded<LogPage>> {
  return attempt('logs', async () => {
    const wanted = limit + 1;
    const data: Array<{
      period: 'daily' | 'weekly';
      period_start: string;
      note: string | null;
      review_text: string | null;
      support_status: 'none' | 'open' | 'handled';
    }> = [];
    for (let from = 0; from < wanted; from += PAGE_SIZE) {
      const to = Math.min(from + PAGE_SIZE, wanted) - 1;
      const page = await client
        .from('logs')
        .select('period, period_start, note, review_text, support_status')
        .eq('user_id', userId)
        .order('period_start', { ascending: false })
        .order('period')
        .range(from, to);
      if (page.error) throw page.error;
      data.push(...page.data);
      if (page.data.length < to - from + 1) break;
    }
    const shown = data.slice(0, limit);
    const dailyDates = shown.filter((log) => log.period === 'daily').map((log) => log.period_start);
    const states = new Map<string, { state: DayState; completionPct: number | null }>();
    for (const dates of chunk(dailyDates, IDS_PER_QUERY)) {
      const status = await client
        .from('v_day_status')
        .select('log_date, state, completion_pct')
        .eq('user_id', userId)
        .in('log_date', dates);
      if (status.error) throw status.error;
      for (const row of status.data) {
        // why: the view's state column is plain text in the generated types; the SQL emits only DayState values.
        states.set(row.log_date, { state: row.state as DayState, completionPct: row.completion_pct });
      }
    }
    const weekly = await weeklyStates(
      client,
      userId,
      shown.filter((log) => log.period === 'weekly').map((log) => log.period_start),
    );
    return {
      rows: shown.map((log) => ({
        period: log.period,
        periodStart: log.period_start,
        state:
          log.period === 'daily'
            ? (states.get(log.period_start)?.state ?? 'neutral')
            : (weekly.get(log.period_start)?.state ?? null),
        completionPct:
          log.period === 'daily'
            ? (states.get(log.period_start)?.completionPct ?? null)
            : (weekly.get(log.period_start)?.completionPct ?? null),
        text: (log.period === 'daily' ? log.note : log.review_text) || null,
        supportStatus: log.support_status,
      })),
      hasMore: data.length > limit,
    };
  });
}

/**
 * QA-23: the state and % of each weekly log shown, by the weekly CSV's rule (computeWeekStatus over the weekly
 * habits and the streak threshold), read through the viewer's client. Nothing to read when no week is shown.
 */
async function weeklyStates(
  client: TypedClient,
  userId: string,
  weekStarts: string[],
): Promise<Map<string, { state: DayState; completionPct: number | null }>> {
  const out = new Map<string, { state: DayState; completionPct: number | null }>();
  if (weekStarts.length === 0) return out;
  const [habitsRead, settingRead] = await Promise.all([
    client
      .from('habits')
      .select('id, slug, name, target_text, frequency, kind, sort_order, active_from, active_to, habit_items(id, name, sort_order, active_from, active_to)')
      .eq('frequency', 'weekly'),
    client.from('app_settings').select('key, value').eq('key', 'streak_threshold_pct'),
  ]);
  if (habitsRead.error) throw habitsRead.error;
  if (settingRead.error) throw settingRead.error;
  // why: a string-literal nested select is not inferred as an embed by the generated typings.
  const habitRows = habitsRead.data as unknown as Array<{
    id: string;
    slug: string;
    name: string;
    target_text: string | null;
    frequency: 'daily' | 'weekly';
    kind: 'tristate' | 'checklist';
    sort_order: number;
    active_from: string;
    active_to: string | null;
    habit_items: Array<{ id: string; name: string; sort_order: number; active_from: string; active_to: string | null }> | null;
  }>;
  const habits: HabitDef[] = habitRows.map((h) => ({
    id: h.id,
    slug: h.slug,
    name: h.name,
    targetText: h.target_text,
    frequency: h.frequency,
    kind: h.kind,
    sortOrder: h.sort_order,
    activeFrom: h.active_from,
    activeTo: h.active_to,
    items: (h.habit_items ?? [])
      .slice()
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((i) => ({ id: i.id, name: i.name, sortOrder: i.sort_order, activeFrom: i.active_from, activeTo: i.active_to })),
  }));
  const threshold = Number(settingRead.data.find((row) => row.key === 'streak_threshold_pct')?.value ?? 100);
  for (const starts of chunk(weekStarts, IDS_PER_QUERY)) {
    const read = await client
      .from('logs')
      .select('period_start, log_entries(habit_id, status, log_entry_items(habit_item_id))')
      .eq('user_id', userId)
      .eq('period', 'weekly')
      .in('period_start', starts);
    if (read.error) throw read.error;
    // why: as above, the nested select is typed loosely.
    const rows = read.data as unknown as Array<{
      period_start: string;
      log_entries: Array<{
        habit_id: string;
        status: EntryInput['status'];
        log_entry_items: Array<{ habit_item_id: string }> | null;
      }> | null;
    }>;
    for (const row of rows) {
      const entries: EntryInput[] = (row.log_entries ?? []).map((e) => ({
        habitId: e.habit_id,
        status: e.status,
        checkedItemIds: (e.log_entry_items ?? []).map((i) => i.habit_item_id),
      }));
      out.set(row.period_start, computeWeekStatus(habits, entries, row.period_start, Number.isFinite(threshold) ? threshold : 100));
    }
  }
  return out;
}

export interface AttendanceRow {
  date: string;
  title: string | null;
  status: 'present' | 'absent' | 'excused';
}

/** The sessions this person was marked in, newest first. */
export function loadAttendance(client: TypedClient, userId: string): Promise<Loaded<AttendanceRow[]>> {
  return attempt('attendance', async () => {
    const { data, error } = await client
      .from('attendance')
      .select('status, sessions!session_id(session_date, title)')
      .eq('user_id', userId);
    if (error) throw error;
    // why: the embedded `sessions!session_id(...)` select (hinted like the groups embed) is typed loosely by the generated relationships.
    const rows = data as unknown as Array<{
      status: AttendanceRow['status'];
      sessions: { session_date: string; title: string | null } | null;
    }>;
    return rows
      .filter((row) => row.sessions)
      .map((row) => ({ date: row.sessions!.session_date, title: row.sessions!.title, status: row.status }))
      .sort((a, b) => b.date.localeCompare(a.date));
  });
}
