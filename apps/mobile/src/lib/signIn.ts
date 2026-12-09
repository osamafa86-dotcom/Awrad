import {
  generatedPasswordForm,
  isValidUsername,
  normalizePassword,
  normalizeUsername,
  usernameToEmail,
} from '@awrad/domain';
import type { SupabaseClient } from '@supabase/supabase-js';

export type SignInError = 'INVALID' | 'RATE_LIMITED' | 'NETWORK' | 'FAILED';

type Failure = { name?: string; status?: number };

/**
 * Username + password sign-in through GoTrue's password grant. The typed username is normalized and mapped to the
 * account's internal address; the password is normalized (invisible formatting characters dropped, trimmed — a paste
 * from a chat adds whitespace — with Arabic-Indic digits as ASCII). Every 4xx but 429 reads as a wrong password: a hook
 * rejection for a locked account must look the same, whatever status GoTrue gives it.
 *
 * Each retry below follows a refusal as INVALID only (a 429 or a network failure is returned as it is):
 * 1. A generated password (fdvg-bp4j) typed without its hyphen, with a space or a dash in its place, or with a capital
 *    (generatedPasswordForm) is tried once in its generated form, when that differs from what was sent.
 * 2. A password saved with Arabic digits (or a pasted invisible character) before passwords were normalized only
 *    matches as typed: when normalizing changed more than the trim, it is tried once more, trimmed only.
 * Accepted cost: a wrong password can count up to 3 times toward the 10-attempt lock.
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
    const refused = () => !!error && classifyAuthError(error as Failure) === 'INVALID';
    const generated = generatedPasswordForm(password);
    if (refused() && generated !== null && generated !== secret) {
      ({ error } = await client.signInWithPassword({ email, password: generated }));
    }
    if (refused() && asTyped !== secret) {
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
