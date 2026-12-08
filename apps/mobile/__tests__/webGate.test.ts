// Spec §7.3 on the student web (the one site): where the session gate sends a visitor, as a pure decision.
import { webGateTarget, webLoginTarget, type WebGateInput, type WebGateProfile } from '../src/lib/webGate';

const session = { user: { id: 'u1' } };
const at = { pathname: '/app/today', search: '' };
const profile = (over: Partial<WebGateProfile> = {}): WebGateProfile => ({
  role: 'student',
  is_active: true,
  is_tracked: true,
  ...over,
});
const gate = (over: Partial<WebGateInput>) =>
  webGateTarget({ session, profile: profile(), loading: false, error: null, ...at, ...over });

const render = { kind: 'render' } as const;
const notice = { kind: 'notice' } as const;
const to = (path: string) => ({ kind: 'navigate', to: path }) as const;

describe('webGateTarget: the routing table (spec §7.3)', () => {
  it.each([
    // [name, input, expected]
    ['signed out on /app/today goes to the one sign-in page, coming back here', { session: null, profile: null }, to('/login?next=%2Fapp%2Ftoday')],
    [
      'signed out keeps the whole /app path and its query in next',
      { session: null, profile: null, pathname: '/app/log/daily/2026-12-01', search: '?from=link&x=1' },
      to('/login?next=%2Fapp%2Flog%2Fdaily%2F2026-12-01%3Ffrom%3Dlink%26x%3D1'),
    ],
    // Final fix wave B1: the student app's own login route (an old saved link) hands over to /login keeping the next it
    // was given, and the tabs' gate under it decides the same — never /login?next=/app/login.
    ['signed out on /app/login goes where that route goes: /login, with no next of its own', { session: null, profile: null, pathname: '/app/login' }, to('/login')],
    [
      'signed out on /app/login keeps the next it was given',
      { session: null, profile: null, pathname: '/app/login', search: '?next=%2Fapp%2Fweekly' },
      to('/login?next=%2Fapp%2Fweekly'),
    ],
    ['signed out on /app/login/ (a trailing slash) is the same route', { session: null, profile: null, pathname: '/app/login/' }, to('/login')],
    ['a tracked student stays in the student app', {}, render],
    ['a student whose tracking is paused gets the notice, not a redirect', { profile: profile({ is_tracked: false }) }, notice],
    ['a tracked supervisor stays in the student app', { profile: profile({ role: 'supervisor' }) }, render],
    ['a tracked admin stays in the student app', { profile: profile({ role: 'admin' }) }, render],
    ['an untracked supervisor goes to the dashboard', { profile: profile({ role: 'supervisor', is_tracked: false }) }, to('/')],
    ['an untracked admin goes to the dashboard', { profile: profile({ role: 'admin', is_tracked: false }) }, to('/')],
  ] as const)('%s', (_name, input, expected) => {
    expect(gate(input)).toEqual(expected);
  });
});

describe('webGateTarget: nothing crosses while the role is unknown (the no-loop rule)', () => {
  it('while the session is loading: renders (the splash), even with no session yet', () => {
    expect(gate({ loading: true, session: null, profile: null })).toEqual(render);
    expect(gate({ loading: true, profile: null })).toEqual(render);
    expect(gate({ loading: true, profile: profile({ role: 'admin', is_tracked: false }) })).toEqual(render);
  });

  it('signed in while the profile is still on its way: renders (the splash)', () => {
    expect(gate({ profile: null })).toEqual(render);
  });

  it('a profile that failed to load: renders (the error screen, retry and sign-out)', () => {
    expect(gate({ profile: null, error: new Error('offline') })).toEqual(render);
  });

  it.each(['student', 'supervisor', 'admin'] as const)('an inactive %s: renders (the inactive screen), tracked or not', (role) => {
    expect(gate({ profile: profile({ role, is_active: false }) })).toEqual(render);
    expect(gate({ profile: profile({ role, is_active: false, is_tracked: false }) })).toEqual(render);
  });
});

describe('webGateTarget: no row both navigates and loops', () => {
  const roles = ['student', 'supervisor', 'admin'] as const;
  const bools = [true, false] as const;
  const paths = ['/app/today', '/app/settings', '/app/log/weekly/2026-11-29', '/app/login'];
  const cases: Array<[string, WebGateInput]> = [];
  for (const loading of bools)
    for (const signedIn of bools)
      for (const failed of bools)
        for (const role of [...roles, null])
          for (const is_active of bools)
            for (const is_tracked of bools)
              for (const pathname of paths) {
                const p = role === null ? null : { role, is_active, is_tracked };
                cases.push([
                  `loading=${loading} signedIn=${signedIn} failed=${failed} role=${role} active=${is_active} tracked=${is_tracked} ${pathname}`,
                  {
                    loading,
                    session: signedIn ? session : null,
                    profile: signedIn ? p : null,
                    error: failed ? new Error('x') : null,
                    pathname,
                    search: '?a=1',
                  },
                ]);
              }

  it.each(cases)('%s', (_name, input) => {
    const target = webGateTarget(input);
    if (target.kind !== 'navigate') return;
    // Never while loading, never on a failed profile, never for an inactive account.
    expect(input.loading).toBe(false);
    if (input.session === null) {
      // The student app's own login route: the one sign-in page with the next that route was given (B1), never itself.
      if (input.pathname === '/app/login') {
        expect(target.to).toBe(webLoginTarget(input.search));
        return;
      }
      // Signed out: the one sign-in page, which sends the user back under /app once signed in.
      expect(target.to.startsWith('/login?next=')).toBe(true);
      expect(decodeURIComponent(target.to.slice('/login?next='.length))).toBe(`${input.pathname}${input.search}`);
      return;
    }
    expect(input.error).toBeNull();
    expect(input.profile?.is_active).toBe(true);
    // A staff target is never the student app; a student is never sent to the dashboard.
    expect(input.profile?.role).not.toBe('student');
    expect(target.to === '/app' || target.to.startsWith('/app/')).toBe(false);
    expect(target.to).toBe('/');
  });
});

describe('webLoginTarget: the student web login route hands over to the one sign-in page', () => {
  it.each([
    ['', '/login'],
    ['?next=%2Fapp%2Fweekly', '/login?next=%2Fapp%2Fweekly'],
    ['?next=/app/log/daily/2026-12-01%3Fx%3D1', '/login?next=%2Fapp%2Flog%2Fdaily%2F2026-12-01%3Fx%3D1'],
    ['?other=1', '/login'],
    ['?next=', '/login'],
  ])('%s → %s', (search, expected) => {
    expect(webLoginTarget(search)).toBe(expected);
  });
});
