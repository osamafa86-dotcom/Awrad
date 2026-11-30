import type { SupabaseClient } from '@supabase/supabase-js';

import { classifyAuthError } from './signIn';

export type ChangePasswordError = 'WRONG_CURRENT' | 'RATE_LIMITED' | 'SAME_PASSWORD' | 'TOO_SHORT' | 'MISMATCH' | 'SPACES' | 'FAILED';

/**
 * A student changes their own password. The local checks run first, in this order and without a request: whitespace
 * at either end of the new password (it would never match what is typed at sign-in), the minimum length, the
 * confirmation. Then the current password is proved by signing in again (that refreshes the session, which is fine);
 * it is classified as at sign-in (any 4xx but 429 is a wrong password, 429 is rate limiting, the rest a failure). A 422
 * from the update means the same or a weak password. Nothing here ever logs or returns a password.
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
    const check = await auth.signInWithPassword({ email, password: current.trim() });
    if (check.error) {
      const kind = classifyAuthError(check.error as { name?: string; status?: number });
      return { ok: false, error: kind === 'INVALID' ? 'WRONG_CURRENT' : kind === 'RATE_LIMITED' ? 'RATE_LIMITED' : 'FAILED' };
    }
    const { error } = await auth.updateUser({ password: next });
    if (!error) return { ok: true };
    return { ok: false, error: (error as { status?: number }).status === 422 ? 'SAME_PASSWORD' : 'FAILED' };
  } catch {
    return { ok: false, error: 'FAILED' };
  }
}
