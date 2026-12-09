// POST /functions/v1/manage-user (spec §7.3). Deno entry for the Supabase Edge Runtime only; the logic, the rights
// and their tests live in handler.ts. Runs with verify_jwt (the default), so only signed-in callers reach it.
// Logs never carry a request or response body: a 200 holds a password. Failures log their step and the error text.
import { generatePassword } from '../_shared/account.ts';
import { serviceClient, staffCallerOf } from '../_shared/auth.ts';
import { json, preflight } from '../_shared/cors.ts';
import {
  handleManage,
  type CreateAuthUserResult,
  type ManageDeps,
  type Target,
} from './handler.ts';

async function parse(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

/** One line per failed step: GoTrue's and PostgREST's messages name the problem, never a password. */
function logFailure(step: string, error: { message?: string; code?: string } | null): void {
  console.error(
    `manage-user: ${step} failed`,
    error?.code ?? '',
    error?.message ?? 'unknown error',
  );
}

/** Throws (after logging) when a PostgREST/RPC step failed; the handler turns it into 500 FAILED. */
function check(step: string, error: { message?: string; code?: string } | null): void {
  if (!error) return;
  logFailure(step, error);
  throw new Error(`${step} failed`);
}

// What GoTrue answers when the address exists, or when the handle_new_user trigger failed (its SQLSTATE, e.g. the
// unique_violation of a taken username, is not passed on): taken only if a re-check finds the username held.
const MAYBE_TAKEN = /already (been )?registered|database error creating new user/i;

function deps(req: Request): ManageDeps {
  const admin = serviceClient();

  const usernameTaken = async (username: string, exceptUserId?: string): Promise<boolean> => {
    let query = admin.from('profiles').select('id').eq('username', username);
    if (exceptUserId) query = query.neq('id', exceptUserId);
    const { data, error } = await query.limit(1);
    check('username check', error);
    return (data ?? []).length > 0;
  };

  return {
    caller: () =>
      staffCallerOf(req).catch((error) => {
        logFailure('caller lookup', error);
        throw error;
      }),
    target: async (userId): Promise<Target | null> => {
      const { data, error } = await admin
        .from('profiles')
        .select('id, role, group_id, username')
        .eq('id', userId)
        .maybeSingle();
      check('target lookup', error);
      if (!data) return null;
      return { id: data.id, role: data.role, groupId: data.group_id, username: data.username };
    },
    usernameTaken,
    insertInvitation: async (row) => {
      const { data, error } = await admin.from('invitations').insert(row).select('id').single();
      check('invitation insert', error);
      return data!.id as string;
    },
    deleteInvitation: async (id) => {
      const { error } = await admin.from('invitations').delete().eq('id', id);
      check('invitation delete', error);
    },
    createAuthUser: async ({
      email,
      password,
      full_name,
      invitationId,
    }): Promise<CreateAuthUserResult> => {
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        // invitation_id binds the account to this request's invitation in handle_new_user (0024)
        user_metadata: { full_name, invitation_id: invitationId },
      });
      if (!error && data.user) return { ok: true, id: data.user.id };
      logFailure('createUser', error);
      const maybeTaken = error?.code === 'email_exists' || MAYBE_TAKEN.test(error?.message ?? '');
      const username = email.split('@')[0]!;
      const taken = maybeTaken && (await usernameTaken(username).catch(() => false));
      return { ok: false, reason: taken ? 'TAKEN' : 'FAILED' };
    },
    updateAuthUser: async (id, patch) => {
      const { error } = await admin.auth.admin.updateUserById(id, {
        // a new address is confirmed at once: no mail goes to the internal domain
        ...(patch.email === undefined ? {} : { email: patch.email, email_confirm: true }),
        ...(patch.password === undefined ? {} : { password: patch.password }),
      });
      if (error) logFailure('updateUserById', error);
      return !error;
    },
    setProfileUsername: async (id, username) => {
      const { data, error } = await admin
        .from('profiles')
        .update({ username })
        .eq('id', id)
        .select('id');
      if (error) logFailure('profile rename', error);
      return !error && (data ?? []).length === 1;
    },
    revokeSessions: async (id) => {
      const { error } = await admin.rpc('revoke_user_sessions', { p_user_id: id });
      check('revoke_user_sessions', error);
    },
    clearLoginFailures: async (id) => {
      const { error } = await admin.from('login_failures').delete().eq('user_id', id);
      check('login_failures delete', error);
    },
    resolveResetRequests: async (id) => {
      const { error } = await admin.from('password_reset_requests').delete().eq('user_id', id);
      check('password_reset_requests delete', error);
    },
    audit: async ({ actorId, action, targetId, diff }) => {
      // the shape of the trigger-written rows (0017): target {table, id}
      const { error } = await admin.from('audit_log').insert({
        actor_id: actorId,
        action,
        target: { table: 'profiles', id: targetId },
        diff: diff ?? null,
      });
      check('audit_log insert', error);
    },
    generatePassword,
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return json(405, { code: 'METHOD_NOT_ALLOWED' });
  try {
    const { status, body } = await handleManage(await parse(req), deps(req));
    return json(status, body);
  } catch (error) {
    // Anything outside the handler (e.g. a missing env var): still a JSON answer. The message only, never a body.
    console.error(
      'manage-user: unexpected failure',
      error instanceof Error ? error.message : 'unknown error',
    );
    return json(500, { code: 'FAILED' });
  }
});
