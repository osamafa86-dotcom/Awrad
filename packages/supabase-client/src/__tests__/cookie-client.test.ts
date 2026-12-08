import { beforeEach, describe, expect, it, vi } from 'vitest';

// One session for both apps (spec §7.2): the dashboard (server) and the student web (browser) share one cookie.
const ssr = vi.hoisted(() => ({ createBrowserClient: vi.fn(() => ({ kind: 'cookie-client' })) }));
vi.mock('@supabase/ssr', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@supabase/ssr')>()),
  createBrowserClient: ssr.createBrowserClient,
}));

import { SESSION_COOKIE_NAME, createCookieBrowserClient, sessionCookieOptions } from '../client';

beforeEach(() => ssr.createBrowserClient.mockClear());

describe('sessionCookieOptions', () => {
  it('https: the shared name, whole site, Lax, Secure, readable by the student web (not HttpOnly)', () => {
    expect(sessionCookieOptions('https://x')).toEqual({
      name: 'sb-awrad-session',
      path: '/',
      sameSite: 'lax',
      secure: true,
      httpOnly: false,
    });
    expect(SESSION_COOKIE_NAME).toBe('sb-awrad-session');
  });

  it('a local http stack cannot use Secure', () => {
    expect(sessionCookieOptions('http://127.0.0.1:54321')).toMatchObject({ secure: false, httpOnly: false });
  });
});

describe('createCookieBrowserClient', () => {
  it('wraps @supabase/ssr createBrowserClient with the shared cookie options', () => {
    const client = createCookieBrowserClient('https://api.example.org', 'anon');
    expect(client).toEqual({ kind: 'cookie-client' });
    expect(ssr.createBrowserClient).toHaveBeenCalledWith(
      'https://api.example.org',
      'anon',
      expect.objectContaining({ cookieOptions: sessionCookieOptions('https://api.example.org') }),
    );
  });

  it('does not look for a session in the URL (as the native client)', () => {
    createCookieBrowserClient('https://api.example.org', 'anon');
    const options = (ssr.createBrowserClient.mock.calls[0] as unknown[])[2] as {
      auth?: { detectSessionInUrl?: boolean };
    };
    expect(options.auth?.detectSessionInUrl).toBe(false);
  });
});
