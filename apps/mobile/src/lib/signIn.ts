import { isValidUsername, normalizePassword, normalizeUsername, usernameToEmail } from '@awrad/domain';
import type { SupabaseClient } from '@supabase/supabase-js';

export type SignInError = 'INVALID' | 'RATE_LIMITED' | 'NETWORK' | 'FAILED';

type Failure = { name?: string; status?: number };

/**
 * Username + password sign-in through GoTrue's password grant. The typed username is normalized and mapped to the
 * account's internal address; the password is normalized (invisible formatting characters dropped, trimmed — a paste
 * from a chat adds whitespace — with Arabic-Indic digits as ASCII). Every 4xx but 429 reads as a wrong password: a hook
 * rejection for a locked account must look the same, whatever status GoTrue gives it.
 *
 * A password saved with Arabic digits (or a pasted invisible character) before passwords were normalized only matches
 * as typed: when the normalized one is refused as INVALID and normalizing changed more than the trim, it is tried once
 * more, trimmed only. Accepted cost: such a wrong password counts twice toward the 10-attempt lock.
 */
export async function signIn(
  client: Pick<SupabaseClient['auth'], 'signInWithPassword'>,
  username: string,
  password: string,
): Promise<{ ok: true } | { ok: false; error: SignInError }> {
  const name = normalizeUsername(username);
  const secret = normalizePassword(password);
  if (!isValidUsername(name) || secret === '') return { ok: false, error: 'INVALID' };
  const asTyped = password.trim();
  try {
    const email = usernameToEmail(name);
    let { error } = await client.signInWithPassword({ email, password: secret });
    if (error && asTyped !== secret && classifyAuthError(error as Failure) === 'INVALID') {
      ({ error } = await client.signInWithPassword({ email, password: asTyped }));
    }
    if (!error) return { ok: true };
    return { ok: false, error: classifyAuthError(error as Failure) };
  } catch (thrown) {
    return { ok: false, error: thrown instanceof TypeError ? 'NETWORK' : 'FAILED' };
  }
}

/** Any 4xx but 429 is a wrong password, so a lock cannot be told apart from one. */
export function classifyAuthError(error: Failure): SignInError {
  const { status, name } = error;
  if (status === 429) return 'RATE_LIMITED';
  if (name === 'AuthRetryableFetchError' || status === 0) return 'NETWORK';
  if (typeof status === 'number' && status >= 400 && status < 500) return 'INVALID';
  return 'FAILED';
}
