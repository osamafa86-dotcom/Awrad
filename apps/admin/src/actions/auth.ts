'use server';

import { isValidUsername, normalizePassword, normalizeUsername, usernameToEmail } from '@awrad/domain';
import { redirect } from 'next/navigation';

import { resolveAccess, safeNext } from '@/lib/access';
import { classifyAuthError, passwordGrant, type AuthErrorCode, type AuthResult } from '@/lib/auth';
import { fetchProfile, type CurrentProfile } from '@/lib/supabase/profile';
import { createClient } from '@/lib/supabase/server';

// Actions return typed codes, never display text: the client components map them through ar.ts.
const fail = (code: AuthErrorCode): AuthResult => ({ ok: false, code });

const field = (form: FormData, name: string) => String(form.get(name) ?? '');

/**
 * Username + password sign-in through GoTrue's password grant. The typed username is normalized and mapped to its
 * internal address; the password is normalized (trimmed — a paste from a chat adds whitespace — with Arabic-Indic
 * digits as ASCII), and one saved with Arabic digits before that is tried once more as typed (passwordGrant). Nothing
 * is sent for a username that cannot exist or an empty password. Then the user goes where they were headed.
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
  const access = resolveAccess({ pathname: target.split(/[?#]/)[0] ?? '/', signedIn: true, profile });
  redirect(access.kind === 'redirect' ? access.to : target);
}

export async function signOut(): Promise<void> {
  try {
    const supabase = await createClient();
    await supabase.auth.signOut();
  } catch {
    // Signing out of an unreachable server still leaves this browser; go to the login page anyway.
  }
  redirect('/login');
}
