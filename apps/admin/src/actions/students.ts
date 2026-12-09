'use server';

import { isValidUsername, normalizeUsername, todayIn } from '@awrad/domain';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import {
  DEFAULT_TIMEZONE,
  isForbidden,
  manageErrorCode,
  parseCreateAccountForm,
  parseStudentUpdate,
  type CreateAccountResult,
  type ManageErrorCode,
  type RenameResult,
  type ResetPasswordResult,
  type StudentErrorCode,
  type StudentFailure,
  type StudentResult,
  type StudentUpdate,
} from '@/lib/students';
import { createClient, getCurrentProfile } from '@/lib/supabase/server';
import type { CurrentProfile } from '@/lib/supabase/profile';

// Actions return typed codes, never display text: the client components map them through ar.ts.
// Each re-checks the role for the experience; RLS, is_admin() in the function and the RPC stay the boundary.
const fail = (code: StudentErrorCode): StudentFailure => ({ ok: false, code });

/** The signed-in active admin's id, or null for anyone else. */
async function adminId(): Promise<string | null> {
  const profile = await getCurrentProfile();
  return profile?.role === 'admin' && profile.isActive ? profile.id : null;
}

async function isAdmin(): Promise<boolean> {
  return (await adminId()) !== null;
}

/** The signed-in active admin or supervisor (the people manage-user serves), or null for anyone else. */
async function staffProfile(): Promise<(CurrentProfile & { role: 'admin' | 'supervisor' }) | null> {
  const profile = await getCurrentProfile();
  if (!profile?.isActive || (profile.role !== 'admin' && profile.role !== 'supervisor')) return null;
  return { ...profile, role: profile.role };
}

type Managed<T> = { ok: true; data: T } | { ok: false; code: ManageErrorCode };

/**
 * One call to the manage-user Edge Function with the caller's own JWT (the cookie client forwards it); the function
 * settles the rights (spec §7.3). Never logs: a 200 body holds a password.
 */
async function manageUser<T>(body: Record<string, unknown>): Promise<Managed<T>> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.functions.invoke<T>('manage-user', { body });
    if (error || !data) return { ok: false, code: await manageErrorCode(error) };
    return { ok: true, data };
  } catch {
    return { ok: false, code: 'FAILED' };
  }
}

/** A refused username belongs under the username field; any other refusal is the whole form's. */
function refused(code: ManageErrorCode): StudentFailure {
  return code === 'USERNAME_TAKEN' ? { ok: false, code, fields: ['username'] } : fail(code);
}

/**
 * F-01 (spec §7.6): create an account through manage-user and hand back its generated password, which the form
 * shows once (no redirect: closing the credentials opens the new account). A supervisor creates students only.
 */
export async function createAccount(
  _previous: CreateAccountResult | null,
  form: FormData,
): Promise<CreateAccountResult> {
  const me = await staffProfile();
  if (!me) return fail('FORBIDDEN');
  const parsed = parseCreateAccountForm(form, { today: todayIn(DEFAULT_TIMEZONE), callerRole: me.role });
  if (!parsed.ok) return { ok: false, code: 'INVALID_INPUT', fields: parsed.fields };

  const outcome = await manageUser<{ profile_id?: string; username?: string; password?: string }>({
    action: 'create',
    ...parsed.value,
  });
  if (!outcome.ok) return refused(outcome.code);
  const { profile_id: profileId, username, password } = outcome.data;
  if (!profileId || !username || !password) return fail('FAILED');
  revalidatePath('/students');
  return { ok: true, profileId, username, password };
}

/**
 * Spec §7.2/§7.3: a new generated password for someone else's account (manage-user also ends their sessions and
 * lifts a lock). An admin changes their own password on «حسابي» instead.
 */
export async function resetPassword(userId: string): Promise<ResetPasswordResult> {
  const me = await staffProfile();
  if (!me || userId === me.id) return fail('FORBIDDEN');
  const outcome = await manageUser<{ username?: string; password?: string }>({
    action: 'reset_password',
    user_id: userId,
  });
  if (!outcome.ok) return refused(outcome.code);
  const { username, password } = outcome.data;
  if (!username || !password) return fail('FAILED');
  revalidatePath(`/students/${userId}`);
  // The reset closed the request and cleared the failures: the overview's «طلاب لا يستطيعون الدخول» row goes too.
  revalidatePath('/');
  return { ok: true, username, password };
}

/** Spec §7.3: change the username an account signs in with (its password stays). */
export async function renameUser(userId: string, username: string): Promise<RenameResult> {
  const me = await staffProfile();
  if (!me) return fail('FORBIDDEN');
  const normalized = normalizeUsername(username);
  if (!isValidUsername(normalized)) return { ok: false, code: 'INVALID_INPUT', fields: ['username'] };
  const outcome = await manageUser<{ username?: string }>({
    action: 'set_username',
    user_id: userId,
    username: normalized,
  });
  if (!outcome.ok) return refused(outcome.code);
  if (!outcome.data.username) return fail('FAILED');
  revalidatePath(`/students/${userId}`);
  revalidatePath('/students');
  return { ok: true, username: outcome.data.username };
}

/** F-61: edit name, group, joined date, tracking, and activate/deactivate (profiles RLS: admin only). */
export async function updateStudent(id: string, values: StudentUpdate): Promise<StudentResult> {
  const me = await adminId();
  if (!me) return fail('FORBIDDEN');
  // An admin must not lock themselves out (admin_delete_user refuses self-deletion for the same reason).
  if (id === me && !values.is_active) return fail('SELF_FORBIDDEN');
  const parsed = parseStudentUpdate(values);
  if (!parsed.ok) return { ok: false, code: 'INVALID_INPUT', fields: parsed.fields };
  try {
    const supabase = await createClient();
    const { error } = await supabase.from('profiles').update(parsed.value).eq('id', id);
    if (error) return fail(isForbidden(error) ? 'FORBIDDEN' : 'SAVE_FAILED');
  } catch {
    return fail('SAVE_FAILED');
  }
  revalidatePath(`/students/${id}`);
  revalidatePath('/students');
  return { ok: true };
}

/**
 * §13: delete the account for good (admin_delete_user cascades and writes the audit row). From the student's
 * page it returns to the list; from the support inbox («حذف نهائي» on a deletion request, whose row goes with
 * the account) it stays there.
 */
export async function deleteStudent(id: string, from: 'student' | 'support' = 'student'): Promise<StudentResult> {
  if (!(await isAdmin())) return fail('FORBIDDEN');
  try {
    const supabase = await createClient();
    const { error } = await supabase.rpc('admin_delete_user', { p_user_id: id });
    if (error) return fail(isForbidden(error) ? 'FORBIDDEN' : 'DELETE_FAILED');
  } catch {
    return fail('DELETE_FAILED');
  }
  revalidatePath('/students');
  if (from !== 'support') redirect('/students');
  revalidatePath('/support');
  revalidatePath('/');
  return { ok: true };
}
