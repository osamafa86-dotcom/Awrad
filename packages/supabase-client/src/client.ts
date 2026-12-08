import { createClient, type SupabaseClient, type SupportedStorage } from '@supabase/supabase-js';
import {
  createBrowserClient as createSsrBrowserClient,
  createServerClient as createSsrServerClient,
  type CookieOptions,
} from '@supabase/ssr';
import type { Database } from './database.types';

export type { Database };
export type TypedClient = SupabaseClient<Database>;

/** Browser / native client. Expo passes a SecureStore adapter; web omits it (localStorage default). */
export function createBrowserClient(
  url: string,
  anonKey: string,
  storage?: SupportedStorage,
): TypedClient {
  return createClient<Database>(url, anonKey, {
    auth: {
      storage,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
}

/** The one session cookie both apps share on the web (dashboard and student app live under one origin). */
export const SESSION_COOKIE_NAME = 'sb-awrad-session';

/**
 * Attributes of the shared session cookie. `name` makes @supabase/ssr use it as the cookie (and storage) key in both
 * the server and the browser client. Not HttpOnly: the student web reads the session in the browser (spec §7.2).
 * Secure whenever the Supabase URL is https; a local http stack cannot set a Secure cookie.
 */
export function sessionCookieOptions(supabaseUrl: string): CookieOptions & { name: string } {
  return {
    name: SESSION_COOKIE_NAME,
    path: '/',
    sameSite: 'lax',
    secure: supabaseUrl.startsWith('https:'),
    httpOnly: false,
  };
}

/** Web client for the student app: the session lives in the shared cookie, so the dashboard server sees it too. */
export function createCookieBrowserClient(url: string, anonKey: string): TypedClient {
  return createSsrBrowserClient<Database>(url, anonKey, {
    cookieOptions: sessionCookieOptions(url),
    auth: { detectSessionInUrl: false },
  });
}

export interface CookieAdapter {
  getAll(): { name: string; value: string }[];
  // why: options are opaque cookie attributes owned by @supabase/ssr; we only forward them. `headers`
  // (cache-control etc.) is optional so simple callers may ignore it; middleware should apply it.
  setAll(
    cookies: {
      name: string;
      value: string;
      options?: Record<string, unknown>;
    }[],
    headers?: Record<string, string>,
  ): void;
}

export type { CookieOptions };

/**
 * Server-side client (Next.js admin) that persists the session in cookies via @supabase/ssr. `cookieOptions`
 * (name, path, Secure, SameSite…) are merged over the library's defaults for every session cookie it writes. The admin
 * passes sessionCookieOptions: the shared cookie is deliberately not HttpOnly, so the student web can read it in the
 * browser (spec §7.2).
 */
export function createServerClient(
  url: string,
  anonKey: string,
  cookies: CookieAdapter,
  cookieOptions?: CookieOptions,
): TypedClient {
  return createSsrServerClient<Database>(url, anonKey, {
    cookies: {
      getAll: () => cookies.getAll(),
      setAll: (toSet, headers) => cookies.setAll(toSet, headers),
    },
    ...(cookieOptions ? { cookieOptions } : {}),
  });
}
