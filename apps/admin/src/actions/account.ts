'use server';

import { STAFF_MIN_PASSWORD, localPasswordError, type ChangePasswordResult } from '@/lib/account';
import { classifyAuthError } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

const field = (form: FormData, name: string) => String(form.get(name) ?? '');

/**
 * «حسابي»: the signed-in staff member changes their own password. The local checks run first, without a request
 * (localPasswordError, staff minimum). Then the current password is proved by signing in again with the session's
 * own address through the cookie client (which refreshes the session cookie: fine); it is classified as at sign-in —
 * any 4xx but 429 is a wrong password, so a lock reads the same. Then the new one is set. A 422 from the update means
 * the same or a weak password. Nothing here ever logs or returns a password.
 */
export async function changePassword(_previous: ChangePasswordResult | null, form: FormData): Promise<ChangePasswordResult> {
  const current = field(form, 'current').trim();
  const next = field(form, 'next');
  const local = localPasswordError(next, field(form, 'confirm'), STAFF_MIN_PASSWORD);
  if (local) return { ok: false, code: local };
  try {
    const supabase = await createClient();
    const { data, error: noUser } = await supabase.auth.getUser();
    const email = data.user?.email;
    if (noUser || !email) return { ok: false, code: 'FAILED' };

    const check = await supabase.auth.signInWithPassword({ email, password: current });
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
