// @vitest-environment node
import { NextRequest } from 'next/server';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Final fix wave B4. Before the one site (c7531ad) the dashboard kept its session in @supabase/ssr's default cookie,
// named by supabase-js from the Supabase host's first label — `sb-awrad-api-auth-token` for awrad-api.emdatra.org,
// chunked as `.0`, `.1` when long — HttpOnly, Secure, SameSite=Lax, path /, for up to 400 days, holding a staff
// refresh token. Nothing reads it any more, so the role guard expires it wherever it still arrives, and never touches
// the shared `sb-awrad-session*` cookie.
const client = vi.hoisted(() => ({
  createServerClient: vi.fn(() => ({ auth: { getUser: async () => ({ data: { user: null }, error: null }) } })),
}));
vi.mock('@awrad/supabase-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@awrad/supabase-client')>()),
  ...client,
}));

import { config, proxy } from '../../proxy';
import { legacySessionCookiePrefix } from '@/lib/supabase/cookies';

const API = 'https://awrad-api.emdatra.org';
const SITE = 'https://awrad.emdatra.org';

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', API);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
});

function request(path: string, cookies: Record<string, string>) {
  const cookie = Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
  return new NextRequest(`${SITE}${path}`, { headers: cookie ? { cookie } : {} });
}

/** The response's Set-Cookie lines, by cookie name, each as its lower-cased attributes. */
function setCookies(response: Response): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const line of response.headers.getSetCookie()) {
    const [pair, ...attributes] = line.split(';').map((part) => part.trim());
    out.set(pair!.slice(0, pair!.indexOf('=')), [pair!, ...attributes.map((a) => a.toLowerCase())]);
  }
  return out;
}

const OLD = {
  'sb-awrad-api-auth-token.0': 'base64-AAAA',
  'sb-awrad-api-auth-token.1': 'BBBB',
  'sb-awrad-session.0': 'base64-NEW',
  'sb-awrad-session.1': 'NEW',
  theme: 'dark',
};

describe('the old session cookie (before one site)', () => {
  it('is named as supabase-js named it: sb-<the Supabase host\'s first label>-auth-token', () => {
    expect(legacySessionCookiePrefix(API)).toBe('sb-awrad-api-auth-token');
    expect(legacySessionCookiePrefix('http://127.0.0.1:54321')).toBe('sb-127-auth-token');
  });

  it.each(['/login', '/'])('a visit to %s expires every chunk with the attributes it was set with', async (path) => {
    const sent = setCookies(await proxy(request(path, OLD)));
    for (const name of ['sb-awrad-api-auth-token.0', 'sb-awrad-api-auth-token.1']) {
      const line = sent.get(name);
      expect(line, name).toBeDefined();
      expect(line![0]).toBe(`${name}=`);
      expect(line).toEqual(expect.arrayContaining(['path=/', 'max-age=0', 'httponly', 'secure', 'samesite=lax']));
    }
  });

  it('expires the unchunked cookie and anything else under the old prefix', async () => {
    const sent = setCookies(
      await proxy(request('/login', { 'sb-awrad-api-auth-token': 'base64-A', 'sb-awrad-api-auth-token-code-verifier': 'v' })),
    );
    expect([...sent.keys()].sort()).toEqual(['sb-awrad-api-auth-token', 'sb-awrad-api-auth-token-code-verifier']);
  });

  it('never touches the shared session cookie or any other cookie', async () => {
    const sent = setCookies(await proxy(request('/login', OLD)));
    expect([...sent.keys()].filter((name) => name.startsWith('sb-awrad-session'))).toEqual([]);
    expect(sent.has('theme')).toBe(false);
  });

  it('a request without the old cookie gets no Set-Cookie for it', async () => {
    const sent = setCookies(await proxy(request('/login', { 'sb-awrad-session.0': 'base64-NEW' })));
    expect([...sent.keys()]).toEqual([]);
  });

  it('a local http stack (no Secure then): expired without Secure, as it was set', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
    const sent = setCookies(await proxy(request('/login', { 'sb-127-auth-token': 'base64-A' })));
    const line = sent.get('sb-127-auth-token');
    expect(line).toEqual(expect.arrayContaining(['path=/', 'max-age=0', 'httponly', 'samesite=lax']));
    expect(line).not.toContain('secure');
  });

  it('the role guard runs on / and /login, so a typical visit cleans them', () => {
    for (const path of ['/', '/login', '/login?next=%2Fapp%2Ftoday']) {
      expect(unstable_doesMiddlewareMatch({ config, url: `${SITE}${path}` }), path).toBe(true);
    }
    // …and the matcher is the real one: the student app under /app stays Caddy's.
    expect(unstable_doesMiddlewareMatch({ config, url: `${SITE}/app/today` })).toBe(false);
  });
});
