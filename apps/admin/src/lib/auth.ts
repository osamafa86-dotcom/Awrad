// Pure helpers for the sign-in Server Action (the same rules as the mobile login screen, apps/mobile/src/lib/signIn.ts).

import { normalizePassword } from '@awrad/domain';
import type { SupabaseClient } from '@supabase/supabase-js';

import { ar } from '@/messages/ar';

/** Why a sign-in failed. The Server Action returns these; the form maps them to ar.auth.errors. */
export type AuthErrorCode = 'INVALID' | 'RATE_LIMITED' | 'NETWORK' | 'FAILED';

/**
 * Outcome of the sign-in Server Action when it did not redirect: a failure, or the student app's address to leave for
 * with a full navigation (it is not this Next app, so redirect() cannot reach it; see signIn).
 */
export type AuthResult = { ok: true; to: string } | { ok: false; code: AuthErrorCode };

/** The parts of a GoTrue error (AuthApiError, AuthRetryableFetchError…) the classification reads. */
export interface AuthFailure {
  name?: string;
  status?: number;
}

/**
 * A refused password grant, as on mobile (`classifyAuthError`): 429 is rate limiting; status 0 or a retryable fetch
 * error is the network; any other 4xx is a wrong username or password — a hook rejection for a locked account must
 * read the same, whatever status GoTrue gives it; the rest is a failure.
 */
export function classifyAuthError(error: AuthFailure): AuthErrorCode {
  const { status, name } = error;
  if (status === 429) return 'RATE_LIMITED';
  if (name === 'AuthRetryableFetchError' || status === 0) return 'NETWORK';
  if (typeof status === 'number' && status >= 400 && status < 500) return 'INVALID';
  return 'FAILED';
}

/**
 * The password grant for a typed password, at sign-in and for the current password on /account. It sends the password
 * normalized (invisible formatting characters dropped, trimmed, Arabic-Indic digits as ASCII). A password saved with
 * Arabic digits (or a pasted invisible character) before passwords were normalized only matches as typed: when the
 * normalized one is refused as INVALID and normalizing changed more than the trim, it is tried once more, trimmed only.
 * Otherwise there is one request. Accepted cost: such a wrong password counts twice toward the 10-attempt lock.
 */
export async function passwordGrant(
  auth: Pick<SupabaseClient['auth'], 'signInWithPassword'>,
  email: string,
  typed: string,
): ReturnType<SupabaseClient['auth']['signInWithPassword']> {
  const password = normalizePassword(typed);
  const first = await auth.signInWithPassword({ email, password });
  const asTyped = typed.trim();
  if (!first.error || asTyped === password || classifyAuthError(first.error) !== 'INVALID') return first;
  return auth.signInWithPassword({ email, password: asTyped });
}

// Typed so a new AuthErrorCode without a message fails to compile.
const ERROR_TEXT: Record<AuthErrorCode, string> = ar.auth.errors;

/** The message to show for a failed action result; null when there is nothing to show. */
export function authErrorText(result: AuthResult | null): string | null {
  return result && !result.ok ? ERROR_TEXT[result.code] : null;
}
