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
