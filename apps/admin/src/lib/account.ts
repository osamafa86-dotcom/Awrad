// «حسابي» (/account): a staff member changes their own password. Pure helpers for the Server Action and its form,
// with the same rules and order as the student app (apps/mobile/src/lib/changePassword.ts).

import { MIN_PASSWORD_LENGTH } from '@awrad/domain';

import { ar } from '@/messages/ar';

/** Self-chosen staff passwords: at least 10 characters (spec §7.2; GoTrue itself only asks for 8). */
export const STAFF_MIN_PASSWORD = MIN_PASSWORD_LENGTH.staff;

export type ChangePasswordError =
  | 'WRONG_CURRENT'
  | 'RATE_LIMITED'
  | 'SAME_PASSWORD'
  | 'TOO_SHORT'
  | 'MISMATCH'
  | 'SPACES'
  | 'FAILED';

/** Outcome of the change-password Server Action. */
export type ChangePasswordResult = { ok: true } | { ok: false; code: ChangePasswordError };

/** The field each error belongs to (it gets aria-invalid); null for a failure of the whole attempt. */
export type PasswordField = 'current' | 'next' | 'confirm';

export const ERROR_FIELD: Record<ChangePasswordError, PasswordField | null> = {
  WRONG_CURRENT: 'current',
  RATE_LIMITED: null,
  SAME_PASSWORD: 'next',
  TOO_SHORT: 'next',
  MISMATCH: 'confirm',
  SPACES: 'next',
  FAILED: null,
};

/**
 * The checks that need no request, in this order: whitespace at either end of the new password (it would never
 * match what is typed at sign-in, which is trimmed), the minimum length (in characters, not UTF-16 units), then the
 * confirmation. Null when all pass.
 */
export function localPasswordError(next: string, confirm: string, minLength: number): ChangePasswordError | null {
  if (next !== next.trim()) return 'SPACES';
  if ([...next].length < minLength) return 'TOO_SHORT';
  if (next !== confirm) return 'MISMATCH';
  return null;
}

const t = ar.account.password.errors;

/** The message for a failed result; null when there is nothing to show. */
export function changePasswordErrorText(result: ChangePasswordResult | null): string | null {
  if (!result || result.ok) return null;
  return result.code === 'TOO_SHORT' ? t.TOO_SHORT(STAFF_MIN_PASSWORD) : t[result.code];
}
