// The text staff paste into WhatsApp after creating an account or resetting its password (spec §7.2). Pure: the
// password passes through here once, into the clipboard, and is never kept, logged or sent anywhere else.
import type { Role } from '@/lib/access';
import { ar } from '@/messages/ar';

export interface CredentialsMessageInput {
  role: Role;
  username: string;
  password: string;
  /** The student app (NEXT_PUBLIC_STUDENT_APP_URL). */
  appUrl: string;
  /** The dashboard staff sign in to (the origin this page is served from). */
  dashboardUrl: string;
}

/** The ready message: a student is sent to the student app, a supervisor or an admin to the dashboard. */
export function credentialsMessage({ role, username, password, appUrl, dashboardUrl }: CredentialsMessageInput): string {
  return ar.students.credentials.message(role === 'student' ? appUrl : dashboardUrl, username, password);
}
