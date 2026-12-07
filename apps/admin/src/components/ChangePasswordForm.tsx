'use client';

import { useActionState, useState } from 'react';

import { changePassword } from '@/actions/account';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  ERROR_FIELD,
  STAFF_MIN_PASSWORD,
  changePasswordErrorText,
  type ChangePasswordResult,
  type PasswordField,
} from '@/lib/account';
import { ar } from '@/messages/ar';

const t = ar.account.password;

// The new password's fields say `off`: a browser-generated password is one its owner never sees.
const FIELDS: ReadonlyArray<{ name: PasswordField; label: string; autoComplete: string }> = [
  { name: 'current', label: t.current, autoComplete: 'current-password' },
  { name: 'next', label: t.next, autoComplete: 'off' },
  { name: 'confirm', label: t.confirm, autoComplete: 'off' },
];

const EMPTY: Record<PasswordField, string> = { current: '', next: '', confirm: '' };

/**
 * «حسابي» → «تغيير كلمة المرور»: the current password, then the new one twice (staff minimum 10), the button last.
 * The new one has the login form's show/hide toggle. The error sits under the field it is about; a success says so and
 * empties the three fields. The passwords live in this component's state only.
 */
export function ChangePasswordForm({ username }: { username: string | null }) {
  // Controlled so the fields survive React's form reset after a failed attempt; emptied on success.
  const [values, setValues] = useState(EMPTY);
  const [reveal, setReveal] = useState(false);
  const [state, action, pending] = useActionState(
    async (previous: ChangePasswordResult | null, form: FormData) => {
      const result = await changePassword(previous, form);
      if (result.ok) setValues(EMPTY);
      return result;
    },
    null,
  );
  // A message describes the last attempt only: it goes once a field changes.
  const [edited, setEdited] = useState(false);
  const shown = edited ? null : state;
  const error = changePasswordErrorText(shown);
  // The field the error is about (aria-invalid), and where the message sits: under that field, or under the last
  // one when the whole attempt failed (RATE_LIMITED, FAILED).
  const invalidField = shown && !shown.ok ? ERROR_FIELD[shown.code] : null;
  const errorAt: PasswordField | null = error ? (invalidField ?? 'confirm') : null;

  return (
    <form
      action={action}
      onSubmit={() => setEdited(false)}
      noValidate
      className="flex max-w-480 flex-col gap-20 rounded-xl border border-line-subtle bg-surface p-24"
    >
      {/* For password managers: the account the new password belongs to. */}
      {username ? <input type="text" autoComplete="username" value={username} readOnly hidden /> : null}
      {FIELDS.map(({ name, label, autoComplete }) => {
        const describedBy = [name === 'next' ? 'next-hint' : null, errorAt === name ? 'password-error' : null]
          .filter(Boolean)
          .join(' ');
        return (
          <div key={name} className="flex flex-col gap-8">
            <Label htmlFor={`password-${name}`}>{label}</Label>
            <Input
              id={`password-${name}`}
              name={name}
              type={name === 'next' && reveal ? 'text' : 'password'}
              dir="ltr"
              autoComplete={autoComplete}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={values[name]}
              onChange={(event) => {
                setEdited(true);
                const value = event.target.value;
                setValues((v) => ({ ...v, [name]: value }));
              }}
              aria-invalid={invalidField === name ? true : undefined}
              aria-describedby={describedBy || undefined}
            />
            {name === 'next' ? (
              <>
                <div className="flex justify-start">
                  <Button
                    type="button"
                    variant="quiet"
                    size="md"
                    className="px-8 aria-pressed:bg-action-tint"
                    aria-controls="password-next"
                    // A toggle button: a constant label inside a constant name (WCAG 2.5.3); aria-pressed (tinted) says it shows.
                    aria-label={ar.auth.showPassword}
                    aria-pressed={reveal}
                    onClick={() => setReveal((shown) => !shown)}
                  >
                    {ar.auth.show}
                  </Button>
                </div>
                <p id="next-hint" className="t-body-sm text-fg-secondary">
                  {t.nextHint(STAFF_MIN_PASSWORD)}
                </p>
              </>
            ) : null}
            {errorAt === name ? (
              <p id="password-error" role="alert" className="t-body-sm text-status-notdone">
                {error}
              </p>
            ) : null}
          </div>
        );
      })}
      {/* Always rendered, so screen readers announce the notice when it appears. */}
      <p role="status" className="t-body-md text-status-done empty:hidden">
        {state?.ok && !edited ? t.saved : null}
      </p>
      <Button type="submit" disabled={pending} aria-busy={pending} className="self-start">
        {pending ? t.saving : t.save}
      </Button>
    </form>
  );
}
