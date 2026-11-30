// Pure helpers for the sign-in Server Action (the same rules as the mobile login screen, apps/mobile/src/lib/signIn.ts).

import { ar } from '@/messages/ar';

/** Why a sign-in failed. The Server Action returns these; the form maps them to ar.auth.errors. */
export type AuthErrorCode = 'INVALID' | 'RATE_LIMITED' | 'NETWORK' | 'FAILED';

/** Outcome of the sign-in Server Action when it did not redirect. */
export type AuthResult = { ok: true } | { ok: false; code: AuthErrorCode };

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

// Typed so a new AuthErrorCode without a message fails to compile.
const ERROR_TEXT: Record<AuthErrorCode, string> = ar.auth.errors;

/** The message to show for a failed action result; null when there is nothing to show. */
export function authErrorText(result: AuthResult | null): string | null {
  return result && !result.ok ? ERROR_TEXT[result.code] : null;
}
