'use client';

import { KeyRound } from 'lucide-react';
import { useRef, useState, useTransition } from 'react';

import { resetPassword } from '@/actions/students';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import type { Role } from '@/lib/access';
import { studentErrorText, type StudentFailure } from '@/lib/students';
import { ar } from '@/messages/ar';

import type { Credentials } from './CredentialsDialog';

export interface ResetPasswordButtonProps {
  userId: string;
  fullName: string;
  role: Role;
  /**
   * Takes the new password, once. The holder shows it in a `CredentialsDialog` that outlives this button: on the
   * overview the reset revalidates the page and removes the row, and this button with it.
   */
  onReset: (credentials: Credentials) => void;
  /** The id of what names the account, where a page has several of these buttons (the overview's rows). */
  describedBy?: string;
}

/**
 * «إعادة تعيين كلمة المرور» (spec §7.2/§7.3): confirmed first, then the `resetPassword` action (manage-user ends the
 * sessions, lifts a lock and closes an open «نسيت كلمة المرور» request). One implementation for the student page's
 * account tools and the overview's «طلاب لا يستطيعون الدخول».
 */
export function ResetPasswordButton({ userId, fullName, role, onReset, describedBy }: ResetPasswordButtonProps) {
  const t = ar.students.reset;
  const [open, setOpen] = useState(false);
  const [failure, setFailure] = useState<StudentFailure | null>(null);
  const [pending, startTransition] = useTransition();
  // One reset per confirmation, however fast the taps: a second one would replace the password just shown.
  const busy = useRef(false);

  function onOpenChange(next: boolean) {
    // While the reset runs, Esc and an outside tap do nothing: its outcome must land here.
    if (!next && pending) return;
    setOpen(next);
    setFailure(null);
  }

  function confirm() {
    if (busy.current) return;
    busy.current = true;
    startTransition(async () => {
      try {
        const outcome = await resetPassword(userId);
        if (outcome.ok) {
          setOpen(false);
          onReset({ role, username: outcome.username, password: outcome.password });
        } else {
          setFailure(outcome);
        }
      } finally {
        busy.current = false;
      }
    });
  }

  const error = studentErrorText(failure);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="secondary" size="md" aria-describedby={describedBy}>
          <KeyRound aria-hidden="true" className="size-16" />
          {t.button}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle className="break-words">{t.title(fullName)}</DialogTitle>
        <DialogDescription>{t.body}</DialogDescription>
        {error ? (
          <p role="alert" className="t-body-md text-status-notdone">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="secondary" size="md" disabled={pending}>
              {t.cancel}
            </Button>
          </DialogClose>
          <Button type="button" size="md" onClick={confirm} disabled={pending} aria-busy={pending}>
            {pending ? t.confirming : t.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
