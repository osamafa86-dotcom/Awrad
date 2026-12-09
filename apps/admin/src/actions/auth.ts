'use server';

import { isValidUsername, normalizePassword, normalizeUsername, usernameToEmail } from '@awrad/domain';
import { redirect } from 'next/navigation';

import { inStudentApp, resolveAccess, safeNext } from '@/lib/access';
import {
  classifyAuthError,
  passwordGrant,
  type AuthErrorCode,
  type AuthResult,
  type ForgotResult,
} from '@/lib/auth';
import { fetchProfile, type CurrentProfile } from '@/lib/supabase/profile';
import { createClient } from '@/lib/supabase/server';

// Actions return typed codes, never display text: the client components map them through ar.ts.
const fail = (code: AuthErrorCode): AuthResult => ({ ok: false, code });

const field = (form: FormData, name: string) => String(form.get(name) ?? '');

/**
 * Username + password sign-in through GoTrue's password grant. The typed username is normalized and mapped to its
 * internal address; the password is normalized (trimmed — a paste from a chat adds whitespace — with Arabic-Indic
 * digits as ASCII); a generated one typed without its hyphen is sent in its generated form first, then as typed, and
 * one saved with Arabic digits before that once more as typed (passwordGrant). Nothing is sent for a username that
 * cannot exist or an empty password. Then the user goes where they were headed.
 */
export async function signIn(_previous: AuthResult | null, form: FormData): Promise<AuthResult> {
  const username = normalizeUsername(field(form, 'username'));
  const typed = field(form, 'password');
  if (!isValidUsername(username) || normalizePassword(typed) === '') return fail('INVALID');
  let profile: CurrentProfile | null;
  try {
    const supabase = await createClient();
    const { data, error } = await passwordGrant(supabase.auth, usernameToEmail(username), typed);
    if (error) return fail(classifyAuthError(error));
    if (!data.user) return fail('FAILED');
    profile = await fetchProfile(supabase, data.user.id);
  } catch (thrown) {
    return fail(thrown instanceof TypeError ? 'NETWORK' : 'FAILED');
  }
  // why: a Server Action's redirect renders its target in the same request, without proxy.ts, so the guard is applied
  // here too, and the role decides where the one sign-in page lands (spec §7.3): a student in the student app (`next`
  // when it is a page of it, else /app/today — never a dashboard page); staff on `next` or the overview, and on a page
  // of the student app only when they record their own awrad; an inactive or unreadable account on /unauthorized.
  const target = safeNext(field(form, 'next').trim());
  const pathOf = (to: string) => to.split(/[?#]/)[0] ?? '/';
  const access = resolveAccess({ pathname: pathOf(target), signedIn: true, profile });
  const to = access.kind === 'redirect' ? access.to : target;
  // why: the student app is another app on this site (Caddy serves /app). redirect() would have Next fetch its RSC
  // payload from Next's own origin, which answers with the dashboard's 404 under /app/… (findings r1 F1); so the form
  // leaves for it with a full navigation (LoginForm), the session cookies already set by this response.
  if (inStudentApp(pathOf(to))) return { ok: true, to };
  redirect(to);
}

/**
 * «نسيت كلمة المرور؟» on the login page: the typed username (normalized as at sign-in) goes to request_password_reset,
 * which opens a request for the account's supervisor. No session is needed (the anon key), and the answer is the same
 * whether or not the username exists: ok, or a transport failure. Nothing is sent for a username that cannot exist.
 */
export async function requestPasswordReset(_previous: ForgotResult | null, form: FormData): Promise<ForgotResult> {
  const username = normalizeUsername(field(form, 'username'));
  if (!isValidUsername(username)) return { ok: false, code: 'INVALID' };
  try {
    const supabase = await createClient();
    const { error, status } = await supabase.rpc('request_password_reset', { p_username: username });
    // why: postgrest-js reports a failed fetch as an error with status 0 instead of throwing.
    if (error) return { ok: false, code: status === 0 ? 'NETWORK' : 'FAILED' };
    return { ok: true };
  } catch (thrown) {
    return { ok: false, code: thrown instanceof TypeError ? 'NETWORK' : 'FAILED' };
  }
}

/**
 * Spec §7.4: signing out clears the session cookies. auth-js keeps the session when the server cannot be told (it
 * returns or throws a network error), and /login would then send the user straight back, still signed in — on a shared
 * computer. So this browser signs out anyway: the local scope removes the session before it asks the server.
 */
export async function signOut(): Promise<void> {
  try {
    const supabase = await createClient();
    let ended = false;
    try {
      ended = !(await supabase.auth.signOut()).error;
    } catch {
      // Unreachable: sign out of this browser below.
    }
    if (!ended) await supabase.auth.signOut({ scope: 'local' });
  } catch {
    // Signing out of an unreachable server still leaves this browser; go to the login page anyway.
  }
  redirect('/login');
}
