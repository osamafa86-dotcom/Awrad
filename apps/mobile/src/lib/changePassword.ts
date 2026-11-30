import type { SupabaseClient } from '@supabase/supabase-js';

export type ChangePasswordError = 'WRONG_CURRENT' | 'TOO_SHORT' | 'MISMATCH' | 'SPACES' | 'FAILED';

/**
 * A student changes their own password. The local checks run first, in this order and without a request: whitespace
 * at either end of the new password (it would never match what is typed at sign-in), the minimum length, the
 * confirmation. Then the current password is proved by signing in again (that refreshes the session, which is fine);
 * a 400 means it is wrong, anything else is a failure to try again. Nothing here ever logs or returns a password.
 */
export async function changePassword(
  auth: Pick<SupabaseClient['auth'], 'signInWithPassword' | 'updateUser'>,
  email: string,
  input: { current: string; next: string; confirm: string },
  minLength: number,
): Promise<{ ok: true } | { ok: false; error: ChangePasswordError }> {
  const { current, next, confirm } = input;
  if (next !== next.trim()) return { ok: false, error: 'SPACES' };
  if ([...next].length < minLength) return { ok: false, error: 'TOO_SHORT' };
  if (next !== confirm) return { ok: false, error: 'MISMATCH' };
  try {
    const check = await auth.signInWithPassword({ email, password: current });
    if (check.error) {
      return { ok: false, error: (check.error as { status?: number }).status === 400 ? 'WRONG_CURRENT' : 'FAILED' };
    }
    const { error } = await auth.updateUser({ password: next });
    return error ? { ok: false, error: 'FAILED' } : { ok: true };
  } catch {
    return { ok: false, error: 'FAILED' };
  }
}
