import { sessionCookieOptions, type CookieOptions } from '@awrad/supabase-client';

/**
 * Attributes of the dashboard's Supabase session cookie. It is the one cookie, `sb-awrad-session`, that the student
 * web also reads, because both apps now live under one origin and one sign-in (spec §7.2).
 * Trade-off (spec §7.2): it is no longer HttpOnly. The student web reads the session in the browser, so a script on
 * the page can read the staff refresh token too. The owner accepted this for one site; the dashboard has no
 * script-injection surface beyond its own bundle (the CSP today only sets frame-ancestors, so it is no mitigation).
 * Secure whenever the Supabase URL is https; SameSite=Lax; the whole site.
 */
export function adminCookieOptions(supabaseUrl: string): CookieOptions {
  return sessionCookieOptions(supabaseUrl);
}

/**
 * The dashboard's session cookie before the one site (c7531ad): @supabase/ssr's default, which supabase-js names after
 * the Supabase host's first label — `sb-awrad-api-auth-token` in production (awrad-api.emdatra.org), chunked as `.0`,
 * `.1`… when long. It was HttpOnly, so no script can remove it, and it lives up to 400 days holding a refresh token.
 */
export function legacySessionCookiePrefix(supabaseUrl: string): string {
  return `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`;
}

/** The attributes the old cookie was set with (adminCookieOptions before c7531ad), to expire it with: Max-Age=0. */
export function legacySessionCookieExpiry(supabaseUrl: string) {
  return {
    path: '/',
    maxAge: 0,
    httpOnly: true,
    secure: supabaseUrl.startsWith('https:'),
    sameSite: 'lax',
  } as const;
}
