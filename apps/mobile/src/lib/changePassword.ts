import { normalizePassword } from '@awrad/domain';
import type { SupabaseClient } from '@supabase/supabase-js';

export type ChangePasswordError = 'TOO_SHORT' | 'SAME_PASSWORD' | 'RATE_LIMITED' | 'FAILED';

/**
 * A signed-in student sets a new password: one field, no current password (many have lost the first one) and no
 * confirmation. The typed value is normalized as at sign-in (trimmed, Arabic-Indic digits as ASCII), then its length
 * is checked in characters without a request. A 422 from the update means the same password, 429 rate limiting, the
 * rest a failure. On success the password that was set is returned for the success note, and only for it; nothing
 * here ever logs a password.
 */
export async function changePassword(
  auth: Pick<SupabaseClient['auth'], 'updateUser'>,
  next: string,
  minLength: number,
): Promise<{ ok: true; password: string } | { ok: false; error: ChangePasswordError }> {
  const password = normalizePassword(next);
  if ([...password].length < minLength) return { ok: false, error: 'TOO_SHORT' };
  try {
    const { error } = await auth.updateUser({ password });
    if (!error) return { ok: true, password };
    const { status } = error as { status?: number };
    return { ok: false, error: status === 422 ? 'SAME_PASSWORD' : status === 429 ? 'RATE_LIMITED' : 'FAILED' };
  } catch {
    return { ok: false, error: 'FAILED' };
  }
}
