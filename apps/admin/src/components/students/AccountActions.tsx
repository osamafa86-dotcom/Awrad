'use client';

import { isValidUsername, normalizeUsername } from '@awrad/domain';
import { KeyRound, LockKeyhole, Pencil } from 'lucide-react';
import { useId, useRef, useState, useSyncExternalStore, useTransition } from 'react';

import { renameUser, resetPassword } from '@/actions/students';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { Role } from '@/lib/access';
import { formatClock } from '@/lib/format';
import { DEFAULT_TIMEZONE, studentErrorText, type StudentFailure } from '@/lib/students';
import { ar } from '@/messages/ar';

import { CredentialsDialog, type Credentials } from './CredentialsDialog';

export interface AccountActionsProps {
  userId: string;
  fullName: string;
  username: string;
  role: Role;
  /** False on an admin's own page: they change their password on «حسابي» (manage-user refuses it too). */
  canReset: boolean;
  /** login_locked_until: the end of a lock (ISO), or null when the account is not locked. */
  lockedUntil: string | null;
  /** The student app's address, for the credentials message. */
  appUrl: string;
}

/**
 * The account tools of the student page (spec §7.3, §7.5) for an admin, or a supervisor on their own students: the
 * lock line, «إعادة تعيين كلمة المرور» (confirmed, then the new password once) and «تغيير اسم المستخدم». manage-user
 * decides who may do what; this only leaves out what would be refused.
 */
export function AccountActions({ userId, fullName, username, role, canReset, lockedUntil, appUrl }: AccountActionsProps) {
  return (
    <div className="flex flex-col gap-12">
      {lockedUntil ? <LockLine until={lockedUntil} /> : null}
      <div className="flex flex-wrap gap-8">
        {canReset ? <ResetPassword userId={userId} fullName={fullName} role={role} appUrl={appUrl} /> : null}
        <RenameUsername userId={userId} username={username} />
      </div>
    </div>
  );
}

const noSubscription = () => () => {};

/**
 * The viewer's own time zone. The server renders the app's default zone and the browser switches to its own right
 * after hydration, so the two renders never disagree.
 */
function useViewerTimeZone(): string {
  return useSyncExternalStore(
    noSubscription,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => DEFAULT_TIMEZONE,
  );
}

function LockLine({ until }: { until: string }) {
  const timeZone = useViewerTimeZone();
  return (
    <p
      role="status"
      className="flex w-fit items-start gap-8 rounded-md border border-status-notdone bg-status-notdone-tint px-12 py-8 t-body-sm text-fg-primary"
    >
      <LockKeyhole aria-hidden="true" className="mt-2 size-16 shrink-0 text-status-notdone" />
      {ar.students.lockedUntil(formatClock(until, timeZone))}
    </p>
  );
}

function ResetPassword({ userId, fullName, role, appUrl }: { userId: string; fullName: string; role: Role; appUrl: string }) {
  const t = ar.students.reset;
  const [open, setOpen] = useState(false);
  const [failure, setFailure] = useState<StudentFailure | null>(null);
  const [credentials, setCredentials] = useState<Credentials | null>(null);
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
          setCredentials({ role, username: outcome.username, password: outcome.password });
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
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogTrigger asChild>
          <Button type="button" variant="secondary" size="md">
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
      <CredentialsDialog credentials={credentials} kind="reset" appUrl={appUrl} onClose={() => setCredentials(null)} />
    </>
  );
}

function RenameUsername({ userId, username }: { userId: string; username: string }) {
  const t = ar.students.rename;
  const fieldId = useId();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(username);
  const [failure, setFailure] = useState<StudentFailure | null>(null);
  const [pending, startTransition] = useTransition();

  function onOpenChange(next: boolean) {
    if (!next && pending) return;
    setOpen(next);
    setValue(username);
    setFailure(null);
  }

  function save() {
    // The form is checked here first (the action checks it again): no round trip for a typo.
    if (!isValidUsername(normalizeUsername(value))) {
      setFailure({ ok: false, code: 'INVALID_INPUT', fields: ['username'] });
      return;
    }
    startTransition(async () => {
      const outcome = await renameUser(userId, value);
      if (outcome.ok) {
        setOpen(false);
        setFailure(null);
      } else {
        setFailure(outcome);
      }
    });
  }

  const onField = failure?.fields?.includes('username') ?? false;
  const message = !failure
    ? null
    : failure.code === 'USERNAME_TAKEN'
      ? ar.students.errors.USERNAME_TAKEN
      : onField
        ? ar.students.fieldErrors.username
        : studentErrorText(failure);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="secondary" size="md">
          <Pencil aria-hidden="true" className="size-16" />
          {t.button}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>{t.title}</DialogTitle>
        <DialogDescription>{t.body}</DialogDescription>
        <form
          className="flex flex-col gap-16"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <div className="flex flex-col gap-8">
            <Label htmlFor={fieldId}>{t.label}</Label>
            <Input
              id={fieldId}
              dir="ltr"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                setFailure(null);
              }}
              disabled={pending}
              aria-invalid={onField ? true : undefined}
              aria-describedby={message ? `${fieldId}-error` : undefined}
            />
            {message ? (
              <p id={`${fieldId}-error`} role="alert" className="t-body-sm text-status-notdone">
                {message}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="secondary" size="md" disabled={pending}>
                {t.cancel}
              </Button>
            </DialogClose>
            <Button type="submit" size="md" disabled={pending} aria-busy={pending}>
              {pending ? t.saving : t.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
