'use server';

import { normalizePassword } from '@awrad/domain';

import { STAFF_MIN_PASSWORD, localPasswordError, type ChangePasswordResult } from '@/lib/account';
import { classifyAuthError, passwordGrant } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

const field = (form: FormData, name: string) => String(form.get(name) ?? '');

/**
 * «حسابي»: the signed-in staff member changes their own password. The new password and its confirmation are normalized
 * as at sign-in (trimmed, Arabic-Indic digits as ASCII), then the local checks run without a request
 * (localPasswordError, staff minimum). Then the current password is proved by the sign-in's own password grant with
 * the session's address through the cookie client (which refreshes the session cookie: fine) — normalized, and once
 * more as typed when it had Arabic digits — and classified as at sign-in: any 4xx but 429 is a wrong password, so a
 * lock reads the same. Then the new one is set. A 422 from the update means the same or a weak password. Nothing
 * here ever logs or returns a password.
 */
export async function changePassword(_previous: ChangePasswordResult | null, form: FormData): Promise<ChangePasswordResult> {
  const next = normalizePassword(field(form, 'next'));
  const local = localPasswordError(next, normalizePassword(field(form, 'confirm')), STAFF_MIN_PASSWORD);
  if (local) return { ok: false, code: local };
  try {
    const supabase = await createClient();
    const { data, error: noUser } = await supabase.auth.getUser();
    const email = data.user?.email;
    if (noUser || !email) return { ok: false, code: 'FAILED' };

    const check = await passwordGrant(supabase.auth, email, field(form, 'current'));
    if (check.error) {
      const kind = classifyAuthError(check.error);
      return { ok: false, code: kind === 'INVALID' ? 'WRONG_CURRENT' : kind === 'RATE_LIMITED' ? 'RATE_LIMITED' : 'FAILED' };
    }

    const { error } = await supabase.auth.updateUser({ password: next });
    if (!error) return { ok: true };
    return { ok: false, code: error.status === 422 ? 'SAME_PASSWORD' : 'FAILED' };
  } catch {
    return { ok: false, code: 'FAILED' };
  }
}
