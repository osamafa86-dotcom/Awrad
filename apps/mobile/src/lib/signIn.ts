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
 * Each form below is sent at most once, in this order, the next one only after a refusal as INVALID (a 429 or a
 * network failure is returned as it is):
 * 1. The generated form (generatedPasswordForm), when the typed text reads as a generated password (fdvg-bp4j) written
 *    another way: without its hyphen, with a space or a dash in its place, or with a capital. First, so a right
 *    password typed that way signs in without a counted failure.
 * 2. The password normalized.
 * 3. A password saved with Arabic digits (or a pasted invisible character) before passwords were normalized only
 *    matches as typed: when normalizing changed more than the trim, it is tried trimmed only.
 * Accepted cost: a wrong password can count up to 3 times toward the 10-attempt lock (spec §17.2 #12).
 */
export async function signIn(
  client: Pick<SupabaseClient['auth'], 'signInWithPassword'>,
  username: string,
  password: string,
): Promise<{ ok: true } | { ok: false; error: SignInError }> {
  const name = normalizeUsername(username);
  const secret = normalizePassword(password);
  if (!isValidUsername(name) || secret === '') return { ok: false, error: 'INVALID' };
  const generated = generatedPasswordForm(password);
  const forms = [...new Set([...(generated === null ? [] : [generated]), secret, password.trim()])];
  try {
    const email = usernameToEmail(name);
    let { error } = await client.signInWithPassword({ email, password: forms[0]! });
    for (const next of forms.slice(1)) {
      if (!error || classifyAuthError(error as Failure) !== 'INVALID') break;
      ({ error } = await client.signInWithPassword({ email, password: next }));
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
