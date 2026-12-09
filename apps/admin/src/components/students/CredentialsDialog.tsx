'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import type { Role } from '@/lib/access';
import { credentialsMessage } from '@/lib/credentialsMessage';
import { cn } from '@/lib/utils';
import { ar } from '@/messages/ar';

const t = ar.students.credentials;

/** An account's sign-in details, straight from manage-user's 200: held in the opener's state, nowhere else. */
export interface Credentials {
  role: Role;
  username: string;
  password: string;
}

export interface CredentialsDialogProps {
  /** Open while set. */
  credentials: Credentials | null;
  /** After «إنشاء الحساب» («الحساب جاهز») or a reset («كلمة المرور الجديدة»). */
  kind: 'created' | 'reset';
  /** The student app's address for a student's message (NEXT_PUBLIC_STUDENT_APP_URL). */
  appUrl: string;
  /** «تم» or Esc: the opener forgets the credentials (and, after a creation, opens the new account). */
  onClose: () => void;
  /**
   * Where focus goes once it has closed (Radix `onCloseAutoFocus`): for an opener that may be gone by then, e.g. an
   * overview row the reset removed. Without it, focus goes back to what had it before.
   */
  onCloseAutoFocus?: (event: Event) => void;
}

type Notice = 'password' | 'message' | 'failed';

const NOTICE_TEXT: Record<Notice, string> = {
  password: t.copiedPassword,
  message: t.copiedMessage,
  failed: t.copyFailed,
};

/**
 * Spec §7.2: the username and the generated password, large and left to right, shown this once. «نسخ كلمة المرور»
 * and «نسخ رسالة للطالب» («نسخ رسالة» for staff) fill the clipboard; the message links the student app for a student
 * and this dashboard for staff. A tap outside does not close it (the password would be gone); «تم» and Esc do.
 */
export function CredentialsDialog({ credentials, kind, appUrl, onClose, onCloseAutoFocus }: CredentialsDialogProps) {
  const [notice, setNotice] = useState<Notice | null>(null);

  function close() {
    setNotice(null);
    onClose();
  }

  async function copy(text: string, what: Notice) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(what);
    } catch {
      // No clipboard (an insecure origin, a refusal): the values stay on screen to copy by hand.
      setNotice('failed');
    }
  }

  return (
    <Dialog open={credentials !== null} onOpenChange={(open) => (open ? undefined : close())}>
      {credentials ? (
        <DialogContent onInteractOutside={(event) => event.preventDefault()} onCloseAutoFocus={onCloseAutoFocus}>
          <DialogTitle>{kind === 'created' ? t.createdTitle : t.resetTitle}</DialogTitle>
          <DialogDescription>{t.once}</DialogDescription>
          <dl className="flex flex-col gap-12 rounded-lg border border-line-subtle bg-sunken p-16">
            <div className="flex flex-col gap-4">
              <dt className="t-label-sm text-fg-secondary">{t.username}</dt>
              <dd dir="ltr" className="t-title-lg text-start text-fg-primary select-all wrap-anywhere">
                {credentials.username}
              </dd>
            </div>
            <div className="flex flex-col gap-4">
              <dt className="t-label-sm text-fg-secondary">{t.password}</dt>
              <dd
                dir="ltr"
                data-testid="credentials-password"
                className="t-number-lg text-start text-fg-primary select-all wrap-anywhere"
              >
                {credentials.password}
              </dd>
            </div>
          </dl>
          <div className="flex flex-wrap gap-8">
            <Button
              type="button"
              variant="secondary"
              size="md"
              className="flex-1"
              onClick={() => copy(credentials.password, 'password')}
            >
              {t.copyPassword}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="md"
              className="flex-1"
              onClick={() =>
                copy(
                  // The dashboard staff sign in to is the one this page is on.
                  credentialsMessage({ ...credentials, appUrl, dashboardUrl: window.location.origin }),
                  'message',
                )
              }
            >
              {credentials.role === 'student' ? t.copyMessageStudent : t.copyMessageStaff}
            </Button>
          </div>
          <p
            role="status"
            className={cn('t-body-sm empty:hidden', notice === 'failed' ? 'text-status-notdone' : 'text-status-done')}
          >
            {notice ? NOTICE_TEXT[notice] : null}
          </p>
          <DialogFooter>
            <Button type="button" size="md" onClick={close}>
              {t.close}
            </Button>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
