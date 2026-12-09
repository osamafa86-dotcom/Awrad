'use client';

import { useActionState, useEffect, useState } from 'react';

import { signIn } from '@/actions/auth';
import { ForgotPassword } from '@/components/ForgotPassword';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { authErrorText } from '@/lib/auth';
import { replaceLocation } from '@/lib/navigate';
import { ar } from '@/messages/ar';

/**
 * a-login (spec §7.4): username (LTR, no autocorrect or capitals) and password with a show/hide toggle, «دخول» last,
 * then «نسيت كلمة المرور؟», which opens a request to the supervisor (ForgotPassword). One message for any wrong
 * username or password; it goes once a field changes.
 */
export function LoginForm({ next }: { next: string | null }) {
  const [state, action, pending] = useActionState(signIn, null);
  // Signed in, bound for the student app (another app on this site): a full navigation that takes this page's place.
  useEffect(() => {
    if (state?.ok) replaceLocation(state.to);
  }, [state]);
  const busy = pending || state?.ok === true;
  // Controlled so what was typed survives React's form reset after a failed attempt.
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [reveal, setReveal] = useState(false);
  // The message describes the last attempt only: typing again hides it until the next one.
  const [edited, setEdited] = useState(false);
  const error = edited ? null : authErrorText(state);
  const invalid = !edited && state !== null && !state.ok && state.code === 'INVALID';
  const fieldState = {
    'aria-invalid': invalid ? true : undefined,
    'aria-describedby': error ? 'login-error' : undefined,
  } as const;

  return (
    <div className="flex flex-col gap-24">
      <form action={action} onSubmit={() => setEdited(false)} noValidate className="flex flex-col gap-16">
        {next ? <input type="hidden" name="next" value={next} /> : null}
        <div className="flex flex-col gap-8">
          <label htmlFor="username" className="t-label-md text-fg-primary">
            {ar.auth.usernameLabel}
          </label>
          <Input
            id="username"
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
            {...fieldState}
          />
        </div>
        <div className="flex flex-col gap-8">
          <label htmlFor="password" className="t-label-md text-fg-primary">
            {ar.auth.passwordLabel}
          </label>
          <Input
            id="password"
            name="password"
            type={reveal ? 'text' : 'password'}
            dir="ltr"
            autoComplete="current-password"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={password}
            onChange={(event) => {
              setEdited(true);
              setPassword(event.target.value);
            }}
            {...fieldState}
          />
          <div className="flex justify-start">
            <Button
              type="button"
              variant="quiet"
              size="md"
              className="px-8 aria-pressed:bg-action-tint"
              aria-controls="password"
              // A toggle button: a constant label inside a constant name (WCAG 2.5.3); aria-pressed (tinted) says it shows.
              aria-label={ar.auth.showPassword}
              aria-pressed={reveal}
              onClick={() => setReveal((shown) => !shown)}
            >
              {ar.auth.show}
            </Button>
          </div>
          {error ? (
            <p id="login-error" role="alert" className="t-body-sm text-status-notdone">
              {error}
            </p>
          ) : null}
        </div>
        <Button type="submit" disabled={busy} aria-busy={busy}>
          {busy ? ar.auth.signingIn : ar.auth.signIn}
        </Button>
      </form>
      <ForgotPassword typedUsername={username} />
    </div>
  );
}
