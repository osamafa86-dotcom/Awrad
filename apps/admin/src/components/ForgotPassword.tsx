'use client';

import { useActionState, useId, useState } from 'react';

import { requestPasswordReset } from '@/actions/auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { forgotErrorText } from '@/lib/auth';
import { ar } from '@/messages/ar';

const t = ar.auth.forgot;

/**
 * «نسيت كلمة المرور؟» under the login form: a quiet button that opens a small panel, where the username (starting from
 * the one typed in the login form) goes to the account's supervisor. The status reads the same whether or not the
 * username exists; only a username that cannot exist, or the network, shows an error.
 */
export function ForgotPassword({ typedUsername }: { typedUsername: string }) {
  const toggleId = useId();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col items-center gap-12">
      <Button
        id={toggleId}
        type="button"
        variant="quiet"
        size="md"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((shown) => !shown)}
      >
        {t.button}
      </Button>
      {/* Mounted on each opening, so it starts again from the login form's username. */}
      {open ? <ForgotPanel id={panelId} labelledBy={toggleId} initialUsername={typedUsername} /> : null}
    </div>
  );
}

function ForgotPanel({ id, labelledBy, initialUsername }: { id: string; labelledBy: string; initialUsername: string }) {
  const [state, action, pending] = useActionState(requestPasswordReset, null);
  const fieldId = useId();
  const explainId = useId();
  const errorId = useId();
  // Controlled so what was typed survives React's form reset after the action.
  const [username, setUsername] = useState(initialUsername);
  // The message describes the last request only: typing again, or the next request on its way, hides it.
  const [edited, setEdited] = useState(false);
  const shown = edited || pending ? null : state;
  const error = forgotErrorText(shown);
  const invalid = shown !== null && !shown.ok && shown.code === 'INVALID';
  const sent = shown?.ok === true;

  return (
    <form
      id={id}
      aria-labelledby={labelledBy}
      aria-describedby={explainId}
      action={action}
      onSubmit={() => setEdited(false)}
      noValidate
      className="flex w-full flex-col gap-16 rounded-lg border border-line-subtle bg-sunken p-16"
    >
      <p id={explainId} className="t-body-sm text-fg-secondary">
        {t.explain}
      </p>
      <div className="flex flex-col gap-8">
        <label htmlFor={fieldId} className="t-label-md text-fg-primary">
          {t.usernameLabel}
        </label>
        <Input
          id={fieldId}
          name="username"
          dir="ltr"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={username}
          onChange={(event) => {
            setEdited(true);
            setUsername(event.target.value);
          }}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={error ? errorId : undefined}
        />
        {error ? (
          <p id={errorId} role="alert" className="t-body-sm text-status-notdone">
            {error}
          </p>
        ) : null}
      </div>
      <Button type="submit" variant="secondary" size="md" disabled={pending} aria-busy={pending}>
        {pending ? t.sending : t.submit}
      </Button>
      {/* Always in the accessibility tree (empty, it is only taken out of the layout), so the text is announced. */}
      <p role="status" className="t-body-sm text-status-done empty:sr-only">
        {sent ? t.sent : null}
      </p>
    </form>
  );
}
