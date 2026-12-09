// manage-user logic (spec §7.3, Ruling FN-1). Pure: no Deno globals; its only import is the account helpers copy, so
// the same module runs under the Supabase Edge Runtime (index.ts) and under Node/Vitest with fake dependencies.
// A password exists only in the 200 body of create and reset_password: never in the audit diff, an error or a log.
import {
  accountKind,
  isValidUsername,
  normalizeUsername,
  usernameToEmail,
  type AccountKind,
} from '../_shared/account.ts';

export type Role = 'student' | 'supervisor' | 'admin';

/** The signed-in user behind the request's JWT, as profiles and group_supervisors describe them. */
export interface Caller {
  id: string;
  role: Role;
  isActive: boolean;
  supervisedGroupIds: string[];
}

/** The account a reset_password or set_username acts on (its profile). */
export interface Target {
  id: string;
  role: Role;
  groupId: string | null;
  username: string;
}

/** The `invitations` row to insert; omitted joined_at / is_tracked fall back to the column defaults. */
export interface InvitationRow {
  email: string;
  full_name: string;
  role: Role;
  group_id: string | null;
  joined_at?: string;
  is_tracked?: boolean;
  invited_by: string;
}

export type CreateAuthUserResult =
  { ok: true; id: string } | { ok: false; reason: 'TAKEN' | 'FAILED' };

export interface AuditEntry {
  actorId: string;
  action: 'user.create' | 'user.password_reset' | 'user.username_change';
  targetId: string;
  diff?: Record<string, unknown>;
}

export interface ManageDeps {
  /** The caller behind the request's JWT; null without a valid session or a profile. */
  caller(): Promise<Caller | null>;
  /** The profile of the account acted on; null when there is none. */
  target(userId: string): Promise<Target | null>;
  /** Whether a profile other than exceptUserId holds the username. */
  usernameTaken(username: string, exceptUserId?: string): Promise<boolean>;
  /** Inserts the pending invitation (service role) and returns its id. */
  insertInvitation(row: InvitationRow): Promise<string>;
  /** Withdraws an invitation whose account could not be created. */
  deleteInvitation(id: string): Promise<void>;
  /**
   * Creates the confirmed auth user; the handle_new_user trigger builds the profile from exactly the invitation
   * `invitationId` (sent as user_metadata.invitation_id), so a concurrent create cannot lend it another one's role.
   */
  createAuthUser(input: {
    email: string;
    password: string;
    full_name: string;
    invitationId: string;
  }): Promise<CreateAuthUserResult>;
  /** Changes the auth user's password and/or address (confirmed, no mail); false when GoTrue refused. */
  updateAuthUser(id: string, patch: { email?: string; password?: string }): Promise<boolean>;
  /** Sets profiles.username (service role only: protect_profile_fields); false when it was not written. */
  setProfileUsername(id: string, username: string): Promise<boolean>;
  /** Ends every session of the user (rpc revoke_user_sessions). */
  revokeSessions(id: string): Promise<void>;
  /** Lifts a lock and resets the failure count (deletes the login_failures row). */
  clearLoginFailures(id: string): Promise<void>;
  /** Closes the account's open «نسيت كلمة المرور» request (deletes the password_reset_requests row). */
  resolveResetRequests(id: string): Promise<void>;
  /** Writes an audit_log row. */
  audit(entry: AuditEntry): Promise<void>;
  generatePassword(kind: AccountKind): string;
}

export type ManageRequest =
  | {
      action: 'create';
      full_name: string;
      username: string;
      role: Role;
      group_id: string | null;
      joined_at?: string;
      is_tracked?: boolean;
    }
  | { action: 'reset_password'; user_id: string }
  | { action: 'set_username'; user_id: string; username: string };

export type ManageErrorCode =
  'INVALID_INPUT' | 'FORBIDDEN' | 'NOT_FOUND' | 'USERNAME_TAKEN' | 'FAILED';

export type ManageResponse =
  | { status: 200; body: { profile_id: string; username: string; password: string } }
  | { status: 200; body: { username: string; password: string } }
  | { status: 200; body: { username: string } }
  | { status: 400 | 403 | 404 | 409 | 500; body: { code: ManageErrorCode } };

const ROLES: readonly Role[] = ['student', 'supervisor', 'admin'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar date in `YYYY-MM-DD` form (rejects 2026-02-30). */
function isDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

/** The typed username, normalized; null when it is not a valid username then. */
function parseUsername(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const username = normalizeUsername(value);
  return isValidUsername(username) ? username : null;
}

function parseCreate(b: Record<string, unknown>): ManageRequest | null {
  const username = parseUsername(b.username);
  const fullName = typeof b.full_name === 'string' ? b.full_name.trim() : '';
  if (username === null || fullName === '') return null;
  if (!ROLES.includes(b.role as Role)) return null;
  const role = b.role as Role;

  const groupId = b.group_id ?? null;
  if (groupId !== null && !isUuid(groupId)) return null;
  // a student belongs to a group from the start; staff may have none
  if (role === 'student' && groupId === null) return null;

  const request: ManageRequest = {
    action: 'create',
    full_name: fullName,
    username,
    role,
    group_id: groupId,
  };
  if (b.joined_at !== undefined) {
    if (typeof b.joined_at !== 'string' || !isDate(b.joined_at)) return null;
    request.joined_at = b.joined_at;
  }
  if (b.is_tracked !== undefined) {
    if (typeof b.is_tracked !== 'boolean') return null;
    request.is_tracked = b.is_tracked;
  }
  return request;
}

/**
 * Validates the request body. `create`: `{ full_name, username, role, group_id, joined_at?, is_tracked? }` (a
 * student needs a group); `reset_password`: `{ user_id }`; `set_username`: `{ user_id, username }`. Usernames are
 * normalized (trim, NFKC, lowercase, Arabic digits) before they are checked.
 */
export function parseManageRequest(body: unknown): ManageRequest | null {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  switch (b.action) {
    case 'create':
      return parseCreate(b);
    case 'reset_password':
      return isUuid(b.user_id) ? { action: 'reset_password', user_id: b.user_id } : null;
    case 'set_username': {
      const username = parseUsername(b.username);
      return isUuid(b.user_id) && username !== null
        ? { action: 'set_username', user_id: b.user_id, username }
        : null;
    }
    default:
      return null;
  }
}

const fail = (status: 400 | 403 | 404 | 409 | 500, code: ManageErrorCode): ManageResponse => ({
  status,
  body: { code },
});

/** Spec §7.3: an admin manages anyone; a supervisor only students of the groups they supervise. */
function mayManage(caller: Caller, target: Target): boolean {
  if (caller.role === 'admin') return true;
  return (
    target.role === 'student' &&
    target.groupId !== null &&
    caller.supervisedGroupIds.includes(target.groupId)
  );
}

async function create(
  input: Extract<ManageRequest, { action: 'create' }>,
  caller: Caller,
  deps: ManageDeps,
): Promise<ManageResponse> {
  if (caller.role !== 'admin') {
    const ownGroup = input.group_id !== null && caller.supervisedGroupIds.includes(input.group_id);
    if (input.role !== 'student' || !ownGroup) return fail(403, 'FORBIDDEN');
  }

  // GoTrue hides the trigger's unique_violation behind a generic error, so a taken name is caught here first.
  if (await deps.usernameTaken(input.username)) return fail(409, 'USERNAME_TAKEN');

  const { username } = input;
  const email = usernameToEmail(username);
  // before the invitation, so nothing is left behind if it cannot be generated
  const password = deps.generatePassword(accountKind(input.role));

  const row: InvitationRow = {
    email,
    full_name: input.full_name,
    role: input.role,
    group_id: input.group_id,
    invited_by: caller.id,
  };
  if (input.joined_at !== undefined) row.joined_at = input.joined_at;
  if (input.is_tracked !== undefined) row.is_tracked = input.is_tracked;

  let invitationId: string;
  try {
    invitationId = await deps.insertInvitation(row);
  } catch {
    return fail(500, 'FAILED');
  }

  // The invitation is written before the user so the handle_new_user trigger finds it; any failure withdraws it.
  let created: CreateAuthUserResult;
  try {
    created = await deps.createAuthUser({
      email,
      password,
      full_name: input.full_name,
      invitationId,
    });
  } catch {
    created = { ok: false, reason: 'FAILED' };
  }
  if (!created.ok) {
    await deps.deleteInvitation(invitationId).catch(() => undefined);
    return created.reason === 'TAKEN' ? fail(409, 'USERNAME_TAKEN') : fail(500, 'FAILED');
  }

  // The account exists from here on: a failed audit row must not hide its only showing of the password.
  await deps
    .audit({
      actorId: caller.id,
      action: 'user.create',
      targetId: created.id,
      diff: { username, role: input.role, group_id: input.group_id },
    })
    .catch(() => undefined);
  return { status: 200, body: { profile_id: created.id, username, password } };
}

async function resetPassword(
  caller: Caller,
  target: Target,
  deps: ManageDeps,
): Promise<ManageResponse> {
  // an admin changes their own password from the settings, with the current one
  if (target.id === caller.id) return fail(403, 'FORBIDDEN');

  const password = deps.generatePassword(accountKind(target.role));
  // the address follows the username, which also moves a legacy address to the internal domain
  const updated = await deps
    .updateAuthUser(target.id, { password, email: usernameToEmail(target.username) })
    .catch(() => false);
  if (!updated) return fail(500, 'FAILED');

  // A leaked password stops working only if its sessions end too: a failure here is a 500 to retry, not a 200.
  await deps.revokeSessions(target.id);
  await deps.clearLoginFailures(target.id);
  // The request is answered: the dashboard's «طلاب لا يستطيعون الدخول» drops the row. The password is already changed
  // and the sessions ended, so a failure here (logged by the dependency) must not withhold the new password; the row
  // goes at the student's next sign-in, or with another reset.
  await deps.resolveResetRequests(target.id).catch(() => undefined);
  await deps
    .audit({ actorId: caller.id, action: 'user.password_reset', targetId: target.id })
    .catch(() => undefined);
  return { status: 200, body: { username: target.username, password } };
}

async function setUsername(
  username: string,
  caller: Caller,
  target: Target,
  deps: ManageDeps,
): Promise<ManageResponse> {
  if (username === target.username) return { status: 200, body: { username } };
  if (await deps.usernameTaken(username, target.id)) return fail(409, 'USERNAME_TAKEN');

  // The sign-in address and the username move together: the address first, and back if the profile refuses.
  const moved = await deps
    .updateAuthUser(target.id, { email: usernameToEmail(username) })
    .catch(() => false);
  if (!moved) return fail(500, 'FAILED');
  const renamed = await deps.setProfileUsername(target.id, username).catch(() => false);
  if (!renamed) {
    await deps
      .updateAuthUser(target.id, { email: usernameToEmail(target.username) })
      .catch(() => false);
    return fail(500, 'FAILED');
  }

  await deps
    .audit({
      actorId: caller.id,
      action: 'user.username_change',
      targetId: target.id,
      diff: { from: target.username, to: username },
    })
    .catch(() => undefined);
  return { status: 200, body: { username } };
}

async function handle(body: unknown, deps: ManageDeps): Promise<ManageResponse> {
  const caller = await deps.caller();
  if (!caller || !caller.isActive || caller.role === 'student') return fail(403, 'FORBIDDEN');

  const input = parseManageRequest(body);
  if (!input) return fail(400, 'INVALID_INPUT');
  if (input.action === 'create') return create(input, caller, deps);

  const target = await deps.target(input.user_id);
  if (!target) return fail(404, 'NOT_FOUND');
  if (!mayManage(caller, target)) return fail(403, 'FORBIDDEN');
  return input.action === 'reset_password'
    ? resetPassword(caller, target, deps)
    : setUsername(input.username, caller, target, deps);
}

/**
 * POST /manage-user. Order matters: the caller must be active staff before the body is looked at; the rights are
 * settled before anything is written. Never throws: an unexpected failure is a 500 FAILED, so no error (and no
 * password inside one) leaves the handler.
 */
export async function handleManage(body: unknown, deps: ManageDeps): Promise<ManageResponse> {
  try {
    return await handle(body, deps);
  } catch {
    return fail(500, 'FAILED');
  }
}
