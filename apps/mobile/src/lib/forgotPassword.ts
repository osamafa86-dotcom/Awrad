import { isValidUsername, normalizeUsername } from '@awrad/domain';
import type { TypedClient } from '@awrad/supabase-client';

/** Why a «نسيت كلمة المرور» request was not sent: never whether the username exists. */
export type ForgotError = 'INVALID' | 'NETWORK' | 'FAILED';

/**
 * «نسيت كلمة المرور؟» on the login screen: the typed username (normalized as at sign-in) goes to
 * request_password_reset, which opens a request for the account's supervisor. No session is needed, and the answer is
 * the same whether or not the username exists: ok, or a transport failure. Nothing is sent for a username that cannot
 * exist. The same rules as the dashboard's requestPasswordReset (apps/admin/src/actions/auth.ts).
 */
export async function requestPasswordReset(
  client: Pick<TypedClient, 'rpc'>,
  username: string,
): Promise<{ ok: true } | { ok: false; error: ForgotError }> {
  const name = normalizeUsername(username);
  if (!isValidUsername(name)) return { ok: false, error: 'INVALID' };
  try {
    const { error, status } = await client.rpc('request_password_reset', { p_username: name });
    // why: postgrest-js reports a failed fetch as an error with status 0 instead of throwing.
    if (error) return { ok: false, error: status === 0 ? 'NETWORK' : 'FAILED' };
    return { ok: true };
  } catch (thrown) {
    return { ok: false, error: thrown instanceof TypeError ? 'NETWORK' : 'FAILED' };
  }
}
