// Pure helpers for the sign-in Server Action (the same rules as the mobile login screen, apps/mobile/src/lib/signIn.ts).

import { generatedPasswordForm, normalizePassword } from '@awrad/domain';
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
 * The password grant for a typed password, at sign-in and for the current password on /account. Each form below is
 * sent at most once, in this order, the next one only after a refusal as INVALID (a 429 or a network failure is
 * returned as it is):
 * 1. The generated form (generatedPasswordForm), when the typed text reads as a generated password (fdvg-bp4j) written
 *    another way: without its hyphen, with a space or a dash in its place, or with a capital. First, so a right
 *    password typed that way signs in without a counted failure.
 * 2. The password normalized (invisible formatting characters dropped, trimmed, Arabic-Indic digits as ASCII).
 * 3. A password saved with Arabic digits (or a pasted invisible character) before passwords were normalized only
 *    matches as typed: when normalizing changed more than the trim, it is tried trimmed only.
 * Accepted cost: a wrong password can count up to 3 times toward the 10-attempt lock (spec §17.2 #12).
 */
export async function passwordGrant(
  auth: Pick<SupabaseClient['auth'], 'signInWithPassword'>,
  email: string,
  typed: string,
): ReturnType<SupabaseClient['auth']['signInWithPassword']> {
  const forms = passwordForms(typed);
  let result = await auth.signInWithPassword({ email, password: forms[0]! });
  for (const password of forms.slice(1)) {
    if (!result.error || classifyAuthError(result.error) !== 'INVALID') break;
    result = await auth.signInWithPassword({ email, password });
  }
  return result;
}

/** The forms of a typed password to try, in order and each once (see passwordGrant). */
function passwordForms(typed: string): string[] {
  const generated = generatedPasswordForm(typed);
  const forms = [normalizePassword(typed), typed.trim()];
  return [...new Set(generated === null ? forms : [generated, ...forms])];
}

// Typed so a new AuthErrorCode without a message fails to compile.
const ERROR_TEXT: Record<AuthErrorCode, string> = ar.auth.errors;

/** The message to show for a failed action result; null when there is nothing to show. */
export function authErrorText(result: AuthResult | null): string | null {
  return result && !result.ok ? ERROR_TEXT[result.code] : null;
}

/**
 * Why a «نسيت كلمة المرور» request was not sent: a username that cannot exist (checked before any request), or the
 * transport. Never whether the username exists: request_password_reset answers the same for every one.
 */
export type ForgotErrorCode = 'INVALID' | 'NETWORK' | 'FAILED';

export type ForgotResult = { ok: true } | { ok: false; code: ForgotErrorCode };

const FORGOT_ERROR_TEXT: Record<ForgotErrorCode, string> = ar.auth.forgot.errors;

/** The message to show for a failed request; null when there is nothing to show. */
export function forgotErrorText(result: ForgotResult | null): string | null {
  return result && !result.ok ? FORGOT_ERROR_TEXT[result.code] : null;
}
