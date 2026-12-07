// «حسابي» (/account): a staff member changes their own password. Pure helpers for the Server Action and its form.
// Staff keep the current password and the confirmation (their accounts are sensitive); the student app has one field.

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
  FAILED: null,
};

/**
 * The checks that need no request, on normalized values (normalizePassword: trimmed, Arabic-Indic digits as ASCII), in
 * this order: the minimum length (in characters, not UTF-16 units), then the confirmation. Null when both pass.
 */
export function localPasswordError(next: string, confirm: string, minLength: number): ChangePasswordError | null {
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
