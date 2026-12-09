// «طلاب لا يستطيعون الدخول» on the overview: who asked for a new password («نسيت كلمة المرور؟»), who keeps
// typing a wrong one, and who is locked out. The rows come from login_trouble() (0028), scoped by RLS.
import { ar } from '@/messages/ar';

import type { Role } from './access';
import { formatClock, formatMoment } from './format';

const t = ar.overview.loginTrouble;

export interface LoginTrouble {
  userId: string;
  fullName: string;
  username: string;
  /** For the credentials message after a reset (a student's links the student app). */
  role: Role;
  groupId: string | null;
  /** When the open «نسيت كلمة المرور» request was made (the latest repeat), or null without one. */
  requestedAt: string | null;
  /** Wrong passwords since the last sign-in. */
  failures: number;
  /** The end of a lock still in force, or null. */
  lockedUntil: string | null;
}

/**
 * The rows the viewer can act on, in login_trouble's order: never their own (a reset of one's own account is
 * refused), a supervisor's students only (manage-user resets nobody else for them), and the overview's group filter.
 */
export function troubleFor(
  rows: LoginTrouble[],
  viewer: { id: string; role: Role },
  groupId: string | 'all',
): LoginTrouble[] {
  return rows.filter(
    (row) =>
      row.userId !== viewer.id &&
      (viewer.role === 'admin' || row.role === 'student') &&
      (groupId === 'all' || row.groupId === groupId),
  );
}

/**
 * Why a row is listed, in reading order: the request with its moment, the wrong passwords, the lock's end. Times
 * are on the viewer's clock (`timeZone`).
 */
export function troubleReasons(row: LoginTrouble, timeZone: string, now: Date = new Date()): string[] {
  const reasons: string[] = [];
  if (row.requestedAt) reasons.push(t.requested(formatMoment(row.requestedAt, timeZone, now)));
  if (row.failures > 0) reasons.push(t.failures(row.failures));
  if (row.lockedUntil) reasons.push(t.lockedUntil(formatClock(row.lockedUntil, timeZone)));
  return reasons;
}
