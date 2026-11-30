// Students section (F-61): shapes, form validation and error codes shared by the Server Actions, the
// pages and the client components. Pure, so it is unit-tested without Next or Supabase.
import { isValidUsername, normalizeUsername } from '@awrad/domain';
import { z } from 'zod';

import { ar } from '@/messages/ar';

import type { Role } from './access';

/** The zone «today» is taken in when the form has no other: the app default (spec §5). */
export const DEFAULT_TIMEZONE = 'Asia/Riyadh';

export type StudentStatus = 'active' | 'inactive';

export interface StudentRow {
  id: string;
  fullName: string;
  /** What the account signs in with (profiles.username, lowercase). */
  username: string;
  role: Role;
  groupId: string | null;
  groupName: string | null;
  isActive: boolean;
  isTracked: boolean;
  /** `YYYY-MM-DD` */
  joinedAt: string;
}

export interface GroupOption {
  id: string;
  name: string;
}

/** The list filters the server applies (URL search params `group` and `status`). */
export interface StudentFilters {
  group?: string;
  status?: StudentStatus;
}

/** Reads the shareable list filters from the page's search params; anything unknown is ignored. */
export function parseFilters(params: Record<string, string | string[] | undefined>): StudentFilters {
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const group = one(params.group);
  const status = one(params.status);
  return {
    ...(group && z.uuid().safeParse(group).success ? { group } : {}),
    ...(status === 'active' || status === 'inactive' ? { status } : {}),
  };
}

/** Logs per «عرض السجلّات الأقدم» step on the student page (F-61, Ruling FIN-1). */
export const LOGS_PAGE = 30;
/** An upper bound on `?logs=` so a hand-typed URL cannot ask for an unbounded read (decades of daily logs fit). */
const LOGS_MAX = 20_000;

/** How many logs the student page shows: `?logs=` rounded up to whole pages, one page by default. */
export function parseLogsParam(value: unknown): number {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : 0;
  if (n <= 0) return LOGS_PAGE;
  return Math.min(Math.ceil(n / LOGS_PAGE) * LOGS_PAGE, LOGS_MAX);
}

/** The student page URL with its calendar month and log count; defaults stay out of the URL. */
export function studentHref(id: string, view: { month?: string; logs?: number }): string {
  const query = new URLSearchParams();
  if (view.month) query.set('month', view.month);
  if (view.logs && view.logs !== LOGS_PAGE) query.set('logs', String(view.logs));
  const search = query.toString();
  return `/students/${encodeURIComponent(id)}${search ? `?${search}` : ''}`;
}

/** The codes manage-user answers with (supabase/functions/manage-user/handler.ts), as the actions return them. */
export type ManageErrorCode = 'FORBIDDEN' | 'INVALID_INPUT' | 'USERNAME_TAKEN' | 'NOT_FOUND' | 'FAILED';
export type StudentErrorCode = ManageErrorCode | 'SELF_FORBIDDEN' | 'SAVE_FAILED' | 'DELETE_FAILED';
export type StudentField = 'full_name' | 'username' | 'role' | 'group_id' | 'joined_at';

/** A students Server Action that did not succeed. `fields` names the invalid inputs. */
export type StudentFailure = { ok: false; code: StudentErrorCode; fields?: StudentField[] };

/** Outcome of a students Server Action that did not redirect. */
export type StudentResult = { ok: true } | StudentFailure;

/**
 * «حساب جديد»: the new account and its generated password, shown once (CredentialsDialog). The password lives only
 * in the form's state: never in a URL, storage or a log.
 */
export type CreateAccountResult = { ok: true; profileId: string; username: string; password: string } | StudentFailure;

/** «إعادة تعيين كلمة المرور»: the new password, shown once. */
export type ResetPasswordResult = { ok: true; username: string; password: string } | StudentFailure;

/** «تغيير اسم المستخدم»: the username now in use. */
export type RenameResult = { ok: true; username: string } | StudentFailure;

type Parsed<T> = { ok: true; value: T } | { ok: false; fields: StudentField[] };

const FIELD_ORDER: StudentField[] = ['full_name', 'username', 'role', 'group_id', 'joined_at'];

function invalidFields(error: z.ZodError): StudentField[] {
  const named = new Set(error.issues.map((issue) => issue.path[0]));
  return FIELD_ORDER.filter((field) => named.has(field));
}

const fullName = z.string().trim().min(1);

/** A typed username, normalized (trim, NFKC, lowercase, Arabic digits) and then checked (USERNAME_PATTERN). */
export const usernameSchema = z.string().transform(normalizeUsername).refine(isValidUsername);

const ROLES = ['student', 'supervisor', 'admin'] as const;

/** The body of manage-user's `create` (its action field added by the Server Action). */
export interface CreateAccountBody {
  full_name: string;
  username: string;
  role: Role;
  /** A student's group; null for staff (a supervisor's groups are set in Settings). */
  group_id: string | null;
  /** Students only; staff join today (the column default). */
  joined_at?: string;
  is_tracked?: boolean;
}

/**
 * Validates «حساب جديد» (spec §7.6). An admin picks the role (student by default); a supervisor's form is always a
 * student's, whatever it sends (manage-user refuses anything else anyway). A student needs a group, joins on
 * joined_at (today by default, never after it) and is tracked unless the toggle's hidden "false" says otherwise.
 * Staff get no group and are not tracked: the admin turns tracking on from their page if they log their own awrad.
 */
export function parseCreateAccountForm(
  form: FormData,
  { today, callerRole }: { today: string; callerRole: 'admin' | 'supervisor' },
): Parsed<CreateAccountBody> {
  const text = (name: string) => String(form.get(name) ?? '');
  const account = z.object({ full_name: fullName, username: usernameSchema, role: z.enum(ROLES) });
  const base = {
    full_name: text('full_name'),
    username: text('username'),
    role: callerRole === 'admin' ? text('role') || 'student' : 'student',
  };

  if (base.role !== 'student') {
    const staff = account.safeParse(base);
    if (!staff.success) return { ok: false, fields: invalidFields(staff.error) };
    return { ok: true, value: { ...staff.data, group_id: null, is_tracked: false } };
  }

  const student = account
    .extend({ group_id: z.uuid(), joined_at: z.iso.date().refine((date) => date <= today) })
    .safeParse({ ...base, group_id: text('group_id'), joined_at: text('joined_at') || today });
  if (!student.success) return { ok: false, fields: invalidFields(student.error) };
  return { ok: true, value: { ...student.data, is_tracked: text('is_tracked') !== 'false' } };
}

/** The profile fields an admin edits on the student page. */
export interface StudentUpdate {
  full_name: string;
  group_id: string | null;
  is_active: boolean;
  is_tracked: boolean;
  joined_at: string;
}

const updateSchema = z.object({
  full_name: fullName,
  group_id: z.uuid().nullable(),
  is_active: z.boolean(),
  is_tracked: z.boolean(),
  joined_at: z.iso.date(),
});

export function parseStudentUpdate(values: StudentUpdate): Parsed<StudentUpdate> {
  const result = updateSchema.safeParse(values);
  return result.success ? { ok: true, value: result.data } : { ok: false, fields: invalidFields(result.error) };
}

const MANAGE_CODES: readonly ManageErrorCode[] = ['FORBIDDEN', 'INVALID_INPUT', 'USERNAME_TAKEN', 'NOT_FOUND', 'FAILED'];

/**
 * The code behind a failed `functions.invoke('manage-user')`: a FunctionsHttpError carries the function's Response
 * in `context`, whose JSON body is `{ code }`. Anything else (unreachable, relay error, a body without one of its
 * codes, e.g. the gateway's 401) is FAILED.
 */
export async function manageErrorCode(error: unknown): Promise<ManageErrorCode> {
  const context = (error as { context?: unknown } | null)?.context;
  if (!(context instanceof Response)) return 'FAILED';
  try {
    const body = (await context.clone().json()) as { code?: unknown };
    return MANAGE_CODES.find((code) => code === body.code) ?? 'FAILED';
  } catch {
    return 'FAILED';
  }
}

/** A PostgREST/RPC error that RLS or a FORBIDDEN raise produced. */
export function isForbidden(error: { code?: string; message?: string }): boolean {
  return error.code === '42501' || error.message === 'FORBIDDEN';
}

// Typed so a new code without a message fails to compile.
const ERROR_TEXT: Record<StudentErrorCode, string> = ar.students.errors;

/** The message for a failed action result; null when there is nothing to show. */
export function studentErrorText(result: { ok: true } | StudentFailure | null): string | null {
  return result && !result.ok ? ERROR_TEXT[result.code] : null;
}
