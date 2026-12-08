import { describe, expect, it } from 'vitest';

import { resolveAccess, safeNext, type AccessProfile } from '@/lib/access';

// Admins and supervisors here do not record their own awrad (is_tracked = false) unless named «tracked».
const admin: AccessProfile = { role: 'admin', isActive: true, isTracked: false };
const supervisor: AccessProfile = { role: 'supervisor', isActive: true, isTracked: false };
const trackedAdmin: AccessProfile = { role: 'admin', isActive: true, isTracked: true };
const trackedSupervisor: AccessProfile = { role: 'supervisor', isActive: true, isTracked: true };
const student: AccessProfile = { role: 'student', isActive: true, isTracked: true };
const untrackedStudent: AccessProfile = { role: 'student', isActive: true, isTracked: false };
const inactiveAdmin: AccessProfile = { role: 'admin', isActive: false, isTracked: false };
const inactiveSupervisor: AccessProfile = { role: 'supervisor', isActive: false, isTracked: true };
const inactiveStudent: AccessProfile = { role: 'student', isActive: false, isTracked: true };

const allow = { kind: 'allow' } as const;
const to = (path: string) => ({ kind: 'redirect', to: path }) as const;

type Row = [string, string, boolean, AccessProfile | null, ReturnType<typeof resolveAccess>];

const rows: Row[] = [
  // Signed out: every dashboard route and /unauthorized go to the login page, remembering where.
  ['signed out on the overview goes to login', '/', false, null, to('/login?next=%2F')],
  ['signed out on a section goes to login with next', '/students', false, null, to('/login?next=%2Fstudents')],
  ['signed out on a nested route keeps the full path', '/students/abc', false, null, to('/login?next=%2Fstudents%2Fabc')],
  ['signed out on /unauthorized goes to login', '/unauthorized', false, null, to('/login?next=%2Funauthorized')],
  ['signed out may open the login page', '/login', false, null, allow],
  // The email-code page is gone (username + password sign-in): /verify is an ordinary, unknown path.
  ['signed out on /verify goes to login like any other page', '/verify', false, null, to('/login?next=%2Fverify')],

  // Spec §7.3: a student who opens any dashboard page is sent to the student app, not refused.
  ['a student on the overview goes to /app/today', '/', true, student, to('/app/today')],
  ['a student on a section goes to /app/today', '/attendance', true, student, to('/app/today')],
  ['a student on a nested dashboard route goes to /app/today', '/students/abc', true, student, to('/app/today')],
  ['a student on an admin-only section goes to /app/today', '/habits', true, student, to('/app/today')],
  ['a signed-in student on the login page goes to /app/today', '/login', true, student, to('/app/today')],
  ['an active student on /unauthorized goes to /app/today (it is no longer theirs)', '/unauthorized', true, student, to('/app/today')],
  ['a student whose tracking is paused still goes to the student app (its notice is there)', '/', true, untrackedStudent, to('/app/today')],
  ['a path that only starts with "app" is a dashboard page', '/apps', true, student, to('/app/today')],

  // The student app itself (proxy.ts never sees /app: Caddy serves it; signIn asks about a next under /app).
  ['signed out on the student app goes to login with next', '/app/today', false, null, to('/login?next=%2Fapp%2Ftoday')],
  ['a student may open the student app', '/app/today', true, student, allow],
  ['a student may open any page of the student app', '/app/log/daily/2026-12-01', true, student, allow],
  ['a paused student may open the student app (the notice is shown there)', '/app/today', true, untrackedStudent, allow],
  ['a tracked supervisor may open the student app', '/app/today', true, trackedSupervisor, allow],
  ['a tracked admin may open the student app', '/app/weekly', true, trackedAdmin, allow],
  ['an untracked supervisor on the student app goes to the overview', '/app/today', true, supervisor, to('/')],
  ['an untracked admin on the student app goes to the overview', '/app/settings', true, admin, to('/')],
  ['the bare /app is the student app too', '/app', true, admin, to('/')],

  // No cross redirect unless the role is known (spec §7.3): an inactive account or a missing/failed profile stays on
  // /unauthorized, in place, whatever it opened.
  ['an inactive admin is sent to /unauthorized', '/', true, inactiveAdmin, to('/unauthorized')],
  ['an inactive supervisor is sent to /unauthorized', '/students', true, inactiveSupervisor, to('/unauthorized')],
  ['an inactive student is sent to /unauthorized, not to the student app', '/', true, inactiveStudent, to('/unauthorized')],
  ['an inactive account may stay on /unauthorized', '/unauthorized', true, inactiveAdmin, allow],
  ['an inactive student may stay on /unauthorized', '/unauthorized', true, inactiveStudent, allow],
  ['an inactive student headed for the student app stays on /unauthorized', '/app/today', true, inactiveStudent, to('/unauthorized')],
  ['an inactive tracked supervisor headed for the student app stays on /unauthorized', '/app/today', true, inactiveSupervisor, to('/unauthorized')],
  ['a signed-in user without a profile row is sent to /unauthorized', '/', true, null, to('/unauthorized')],
  ['no profile row may stay on /unauthorized', '/unauthorized', true, null, allow],
  ['no profile row headed for the student app stays on /unauthorized', '/app/today', true, null, to('/unauthorized')],

  // Supervisors do not manage habits or system settings (spec §5).
  ['a supervisor on /habits goes to the overview', '/habits', true, supervisor, to('/')],
  ['a supervisor on a nested habits route goes to the overview', '/habits/archive', true, supervisor, to('/')],
  ['a supervisor on /settings goes to the overview', '/settings', true, supervisor, to('/')],
  ['a supervisor may open students', '/students', true, supervisor, allow],
  ['a supervisor may open attendance', '/attendance', true, supervisor, allow],
  ['a supervisor may open support requests', '/support', true, supervisor, allow],
  ['a supervisor may open reports', '/reports', true, supervisor, allow],
  ['a supervisor may open the overview', '/', true, supervisor, allow],
  ['a path that only starts with "habits" is not the habits section', '/habitsx', true, supervisor, allow],

  // «حسابي» (change one's own password) is open to every active staff member.
  ['a supervisor may open their account page', '/account', true, supervisor, allow],
  ['an admin may open their account page', '/account', true, admin, allow],
  ['signed out on /account goes to login', '/account', false, null, to('/login?next=%2Faccount')],
  ['a student on /account goes to /app/today', '/account', true, student, to('/app/today')],
  ['an inactive supervisor on /account is sent to /unauthorized', '/account', true, inactiveSupervisor, to('/unauthorized')],

  // Staff never see the sign-in pages or the refusal page.
  ['signed-in admin on /login goes to the overview', '/login', true, admin, to('/')],
  ['signed-in supervisor on /verify is left to the not-found page', '/verify', true, supervisor, allow],
  ['signed-in admin on /unauthorized goes to the overview', '/unauthorized', true, admin, to('/')],
  ['a tracked supervisor on /login goes to the overview, not the student app', '/login', true, trackedSupervisor, to('/')],
  ['a tracked supervisor may open the overview', '/', true, trackedSupervisor, allow],
  ['a path that only starts with "app" is a dashboard page for staff', '/application', true, admin, allow],

  // Admins see everything.
  ['an admin may open /habits', '/habits', true, admin, allow],
  ['an admin may open /settings', '/settings', true, admin, allow],
  ['an admin may open the overview', '/', true, admin, allow],

  // Route handlers answer for themselves with a JSON status (EXP-1), never a redirect to an HTML page.
  ['signed out on an API route is left to the route (401)', '/api/export', false, null, allow],
  ['a student on an API route is left to the route (403)', '/api/export', true, student, allow],
  ['an inactive account on an API route is left to the route (403)', '/api/export', true, inactiveAdmin, allow],
  ['a path that only starts with "api" is a page', '/apix', false, null, to('/login?next=%2Fapix')],
  ['an API route not on the list still sends a signed-out user to login', '/api/other', false, null, to('/login?next=%2Fapi%2Fother')],
  ['a path under the export route is not the export route', '/api/export/x', false, null, to('/login?next=%2Fapi%2Fexport%2Fx')],

  // The privacy policy (F-80) is public: the mobile app and the stores link to it, signed in or not.
  ['signed out may open the privacy policy', '/privacy', false, null, allow],
  ['a signed-in admin may open the privacy policy', '/privacy', true, admin, allow],
  ['a signed-in supervisor may open the privacy policy', '/privacy', true, supervisor, allow],
  ['a signed-in student may open the privacy policy', '/privacy', true, student, allow],
  ['a path that only starts with "privacy" is a dashboard page', '/privacyx', false, null, to('/login?next=%2Fprivacyx')],
];

describe('resolveAccess (GUARD-1)', () => {
  it.each(rows)('%s', (_name, pathname, signedIn, profile, expected) => {
    expect(resolveAccess({ pathname, signedIn, profile })).toEqual(expected);
  });

  it('keeps the query string in next when sending a signed-out user to login', () => {
    expect(resolveAccess({ pathname: '/students', search: '?group=1&q=a', signedIn: false, profile: null })).toEqual(
      to('/login?next=%2Fstudents%3Fgroup%3D1%26q%3Da'),
    );
  });

  // Spec §7.3, the no-loop rule: a redirect crosses into the student app only for a known, active student, and a
  // redirect to the dashboard only for known, active staff; nobody is sent from one side to the other and back.
  describe('never crosses the / ↔ /app boundary unless the role is known', () => {
    const profiles: Record<string, AccessProfile | null> = {
      admin,
      supervisor,
      trackedAdmin,
      trackedSupervisor,
      student,
      untrackedStudent,
      inactiveAdmin,
      inactiveSupervisor,
      inactiveStudent,
      none: null,
    };
    const paths = ['/', '/students', '/habits', '/settings', '/account', '/login', '/unauthorized', '/privacy', '/api/export', '/apps'];
    const appPaths = ['/app', '/app/today', '/app/settings', '/app/log/daily/2026-12-01'];
    const inApp = (path: string) => path === '/app' || path.startsWith('/app/');
    const cases = Object.entries(profiles).flatMap(([name, profile]) =>
      [...paths, ...appPaths].map((path) => [name, path, profile] as const),
    );

    it.each(cases)('%s on %s', (_name, path, profile) => {
      const access = resolveAccess({ pathname: path, signedIn: true, profile });
      if (access.kind === 'allow') return;
      const known = profile !== null && profile.isActive;
      const role = known ? profile.role : null;
      if (inApp(access.to)) {
        // Only a known, active student is sent into the student app, and never from a page of it.
        expect(role).toBe('student');
        expect(inApp(path)).toBe(false);
      } else if (access.to === '/') {
        // Only known, active staff are sent to the overview.
        expect(role === 'admin' || role === 'supervisor').toBe(true);
      } else {
        // Everyone else stays where the dashboard can show their state: /unauthorized.
        expect(access.to).toBe('/unauthorized');
        expect(known).toBe(false);
      }
      // The target is never the page itself (a self-loop).
      expect(access.to).not.toBe(path);
    });
  });
});

describe('safeNext', () => {
  it.each([
    ['/students', '/students'],
    ['/students?group=1', '/students?group=1'],
    [null, '/'],
    [undefined, '/'],
    ['', '/'],
    ['https://evil.example', '/'],
    ['//evil.example', '/'],
    ['/\\evil.example', '/'],
    ['/\t/evil.example', '/'],
    ['/\n/evil.example', '/'],
    ['/\r/evil.example', '/'],
    ['/%09/evil.example', '/%09/evil.example'],
    ['/\\/evil.example', '/'],
    ['/students\\..\\..\\/evil.example', '/'],
    ['https:/evil.example', '/'],
    ['/students#row-3', '/students#row-3'],
    ['students', '/'],
    ['/login', '/'],
    ['/login?next=%2Fstudents', '/'],
    // The student app (spec §7.3): a same-origin /app path is a destination too.
    ['/app/x', '/app/x'],
    ['/app/today', '/app/today'],
    ['/app/log/daily/2026-12-01?from=link', '/app/log/daily/2026-12-01?from=link'],
    ['/app/../students', '/students'],
    ['//evil', '/'],
    ['https://evil', '/'],
    ['//evil/app/today', '/'],
  ])('%s → %s', (input, expected) => {
    expect(safeNext(input)).toBe(expected);
  });
});
