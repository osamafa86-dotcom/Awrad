'use client';

import { suggestUsername } from '@awrad/domain';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { startTransition, useActionState, useState } from 'react';

import { createAccount } from '@/actions/students';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import type { Role } from '@/lib/access';
import {
  studentErrorText,
  type CreateAccountResult,
  type GroupOption,
  type StudentFailure,
  type StudentField,
} from '@/lib/students';
import { ar } from '@/messages/ar';

import { CredentialsDialog } from './CredentialsDialog';

const t = ar.students.newAccount;
const ROLES: readonly Role[] = ['student', 'supervisor', 'admin'];

export interface NewAccountFormProps {
  /** The groups the viewer may put a student in: all for an admin, a supervisor's own (group_supervisors). */
  groups: GroupOption[];
  /** `YYYY-MM-DD`: joined_at's default and its latest allowed value. */
  today: string;
  /** An admin picks the role; a supervisor creates students only (spec §7.3). */
  viewerRole: 'admin' | 'supervisor';
  /** The student app's address, for the credentials message. */
  appUrl: string;
}

/** The message under a field: a taken username says so; any other invalid field says what it needs. */
function fieldMessage(field: StudentField, failure: StudentFailure): string {
  return field === 'username' && failure.code === 'USERNAME_TAKEN'
    ? ar.students.errors.USERNAME_TAKEN
    : ar.students.fieldErrors[field];
}

/**
 * «حساب جديد» (spec §7.6): name, a username suggested from it (LTR, editable), the role (admins), and for a student
 * the group, the joined date and tracking; «إنشاء الحساب» last in the line. On success the generated password is
 * shown once (CredentialsDialog); closing it opens the new account.
 */
export function NewAccountForm({ groups, today, viewerRole, appUrl }: NewAccountFormProps) {
  const router = useRouter();
  // After a success the state keeps the result, so a queued second submission (a double tap that got through) is
  // answered with it instead of a second account. The previous result never travels back to the server.
  const [state, action, pending] = useActionState(
    async (previous: CreateAccountResult | null, form: FormData): Promise<CreateAccountResult> =>
      previous?.ok ? previous : createAccount(null, form),
    null,
  );
  // Controlled so the values survive React's form reset after a failed attempt.
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  // The last suggestion: the username follows the name while it still equals it (or is empty).
  const [suggested, setSuggested] = useState('');
  const [role, setRole] = useState<Role>('student');
  const [groupId, setGroupId] = useState(groups.length === 1 ? groups[0]!.id : '');
  const [joinedAt, setJoinedAt] = useState(today);
  const [tracked, setTracked] = useState(true);
  // A message describes the last attempt only: it goes once a field changes.
  const [edited, setEdited] = useState(false);
  const [closed, setClosed] = useState(false);

  // Nor while the next attempt is on its way.
  const failure = state && !state.ok && !edited && !pending ? state : null;
  const invalid = new Set<StudentField>(failure?.fields ?? []);
  const isStudent = role === 'student';
  const created = state?.ok ? state : null;

  function edit<T>(set: (value: T) => void) {
    return (value: T) => {
      setEdited(true);
      set(value);
    };
  }

  function suggestFromName() {
    if (fullName.trim() === '' || (username !== '' && username !== suggested)) return;
    const next = suggestUsername(fullName);
    setSuggested(next);
    setUsername(next);
  }

  const describedBy = (field: StudentField, hint?: string) =>
    [hint, invalid.has(field) ? `${field}-error` : null].filter(Boolean).join(' ') || undefined;
  const aria = (field: StudentField, hint?: string) => ({
    'aria-invalid': invalid.has(field) ? true : undefined,
    'aria-describedby': describedBy(field, hint),
  });
  const fieldError = (field: StudentField) =>
    failure && invalid.has(field) ? (
      <p
        id={`${field}-error`}
        // A taken username is the whole answer, so it is announced here rather than under the form.
        role={failure.code === 'USERNAME_TAKEN' ? 'alert' : undefined}
        className="t-body-sm text-status-notdone"
      >
        {fieldMessage(field, failure)}
      </p>
    ) : null;
  const formError = failure && failure.code !== 'USERNAME_TAKEN' ? studentErrorText(failure) : null;

  return (
    <>
      {/*
        Dispatched from onSubmit, not <form action>: React resets a form after its action, and the Radix selects
        answer a reset by going back to their first value (a chosen group would be lost with the error showing).
      */}
      <form
        method="post"
        onSubmit={(event) => {
          event.preventDefault();
          setEdited(false);
          const data = new FormData(event.currentTarget);
          startTransition(() => action(data));
        }}
        noValidate
        className="flex flex-col gap-20 rounded-xl border border-line-subtle bg-surface p-24"
      >
        <div className="flex flex-col gap-8">
          <Label htmlFor="full_name">{t.fullName}</Label>
          <Input
            id="full_name"
            name="full_name"
            autoComplete="off"
            value={fullName}
            onChange={(event) => edit(setFullName)(event.target.value)}
            onBlur={suggestFromName}
            {...aria('full_name')}
          />
          {fieldError('full_name')}
        </div>

        <div className="flex flex-col gap-8">
          <Label htmlFor="username">{t.username}</Label>
          <Input
            id="username"
            name="username"
            dir="ltr"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={username}
            onChange={(event) => edit(setUsername)(event.target.value)}
            {...aria('username', 'username-hint')}
          />
          <p id="username-hint" className="t-body-sm text-fg-secondary">
            {t.usernameHint}
          </p>
          {fieldError('username')}
        </div>

        {viewerRole === 'admin' ? (
          <div className="flex flex-col gap-8">
            <Label htmlFor="role">{t.role}</Label>
            <Select name="role" value={role} onValueChange={edit((value: string) => setRole(value as Role))}>
              <SelectTrigger
                id="role"
                className="min-h-52"
                {...aria('role', role === 'supervisor' ? 'role-hint' : undefined)}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROLES.map((value) => (
                  <SelectItem key={value} value={value}>
                    {ar.students.roles[value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {role === 'supervisor' ? (
              <p id="role-hint" className="t-body-sm text-fg-secondary">
                {t.supervisorHint}
              </p>
            ) : null}
            {fieldError('role')}
          </div>
        ) : null}

        {isStudent ? (
          <>
            <div className="flex flex-col gap-8">
              <Label htmlFor="group_id">{t.group}</Label>
              <Select name="group_id" value={groupId} onValueChange={edit(setGroupId)} disabled={groups.length === 0}>
                <SelectTrigger id="group_id" className="min-h-52" {...aria('group_id')}>
                  <SelectValue placeholder={t.groupPlaceholder} />
                </SelectTrigger>
                <SelectContent>
                  {groups.map((group) => (
                    <SelectItem key={group.id} value={group.id}>
                      {group.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {groups.length === 0 ? <p className="t-body-sm text-fg-secondary">{t.noGroups}</p> : null}
              {fieldError('group_id')}
            </div>

            <div className="flex flex-col gap-8">
              <Label htmlFor="joined_at">{t.joinedAt}</Label>
              <Input
                id="joined_at"
                name="joined_at"
                type="date"
                max={today}
                value={joinedAt}
                onChange={(event) => edit(setJoinedAt)(event.target.value)}
                {...aria('joined_at', 'joined_at-hint')}
              />
              <p id="joined_at-hint" className="t-body-sm text-fg-secondary">
                {t.joinedAtHint}
              </p>
              {fieldError('joined_at')}
            </div>

            <div className="flex flex-col gap-4">
              <div className="flex items-center gap-12">
                <Switch
                  id="is_tracked"
                  checked={tracked}
                  onCheckedChange={edit(setTracked)}
                  aria-describedby="is_tracked-hint"
                />
                <input type="hidden" name="is_tracked" value={tracked ? 'true' : 'false'} />
                <Label htmlFor="is_tracked">{t.tracked}</Label>
              </div>
              <p id="is_tracked-hint" className="t-body-sm text-fg-secondary">
                {t.trackedHint}
              </p>
            </div>
          </>
        ) : null}

        {formError ? (
          <p role="alert" className="t-body-md text-status-notdone">
            {formError}
          </p>
        ) : null}

        <div className="flex flex-wrap justify-end gap-8">
          <Button asChild variant="secondary" size="md">
            <Link href="/students">{t.cancel}</Link>
          </Button>
          <Button type="submit" size="md" disabled={pending || created !== null} aria-busy={pending}>
            {pending ? t.submitting : t.submit}
          </Button>
        </div>
      </form>

      <CredentialsDialog
        credentials={created && !closed ? { role, username: created.username, password: created.password } : null}
        kind="created"
        appUrl={appUrl}
        onClose={() => {
          setClosed(true);
          if (created) router.push(`/students/${created.profileId}`);
        }}
      />
    </>
  );
}
