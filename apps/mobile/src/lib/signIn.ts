import { isValidUsername, normalizeUsername, usernameToEmail } from '@awrad/domain';
import type { SupabaseClient } from '@supabase/supabase-js';

export type SignInError = 'INVALID' | 'RATE_LIMITED' | 'NETWORK' | 'FAILED';

type Failure = { name?: string; status?: number };

/**
 * Username + password sign-in through GoTrue's password grant. The typed username is normalized and mapped to the
 * account's internal address; the password is trimmed (a paste from a chat adds whitespace). Every 4xx but 429 reads as
 * a wrong password: a hook rejection for a locked account must look the same, whatever status GoTrue gives it.
 */
export async function signIn(
  client: Pick<SupabaseClient['auth'], 'signInWithPassword'>,
  username: string,
  password: string,
): Promise<{ ok: true } | { ok: false; error: SignInError }> {
  const name = normalizeUsername(username);
  const secret = password.trim();
  if (!isValidUsername(name) || secret === '') return { ok: false, error: 'INVALID' };
  try {
    const { error } = await client.signInWithPassword({ email: usernameToEmail(name), password: secret });
    if (!error) return { ok: true };
    return { ok: false, error: classifyAuthError(error as Failure) };
  } catch (thrown) {
    return { ok: false, error: thrown instanceof TypeError ? 'NETWORK' : 'FAILED' };
  }
}

/** Shared by the password change's re-check: any 4xx but 429 is a wrong password, so a lock cannot be told apart. */
export function classifyAuthError(error: Failure): SignInError {
  const { status, name } = error;
  if (status === 429) return 'RATE_LIMITED';
  if (name === 'AuthRetryableFetchError' || status === 0) return 'NETWORK';
  if (typeof status === 'number' && status >= 400 && status < 500) return 'INVALID';
  return 'FAILED';
}
