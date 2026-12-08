import { addDays, dayOfWeek, todayIn } from '@awrad/domain';
import { expect, test, type BrowserContext, type Cookie, type Locator, type Page } from '@playwright/test';

import { ar as studentAr } from '../../mobile/src/messages/ar';
import { ar } from '../src/messages/ar';

import { hasStack, LEGACY_PORT, ONE_SITE_PORT } from './helpers';
import { resetOneSiteFixtures, serviceClient } from './seed';
import { E2E_PASSWORD, ONE_SITE_NOTE, ONE_SITE_USERS, TEST_HABIT_PREFIXES, TEST_TIMEZONE, type OneSiteUserKey } from './users';

// The one site end to end (one-site plan, Task 6): the dashboard (Next) and the student web (its production export,
// built against this very stack) on one origin, as Caddy serves them (e2e/one-site-server.mjs), with real GoTrue and
// one session cookie. Each test is a row of the routing table (spec §7.3) or a review-focus item of the plan, and says
// which. Nothing here stubs either app: a page that shows is the page the app rendered.
//
// The old student address is the same server's second port, reached as `localhost` (another host, so its own cookies,
// as on the real two hosts). Its `/__e2e/legacy-host` switch turns it from the old app (before the one site) into
// Caddy's block (the deploy), for the old-worker test.

const SITE = `http://127.0.0.1:${ONE_SITE_PORT}`;
const OLD = `http://localhost:${LEGACY_PORT}`;
/** How long a page must stay put before it counts as settled: a redirect loop loads another document within it. */
const QUIET_MS = 2_000;
const at = (pathAndQuery: string) => `${SITE}${pathAndQuery}`;
const loginFor = (next: string) => at(`/login?next=${encodeURIComponent(next)}`);

/**
 * Every document the tab requests from now on, redirect hops included (a server redirect is a request of its own, a
 * full navigation of the student app is one too), as a path for the one site and a full URL elsewhere. A loop between
 * the two apps would keep adding to it. Read from the browser's own network log (DevTools protocol): while a test has
 * a route set, Playwright's request events leave out a redirect into the student worker's scope (/login → /app/today).
 */
async function trackDocuments(page: Page): Promise<string[]> {
  const loads: string[] = [];
  const cdp = await page.context().newCDPSession(page);
  const { frameTree } = await cdp.send('Page.getFrameTree');
  const tab = frameTree.frame.id;
  cdp.on('Network.requestWillBeSent', ({ type, frameId, request }) => {
    if (type !== 'Document' || frameId !== tab) return;
    const url = new URL(request.url);
    loads.push(url.origin === SITE ? `${url.pathname}${url.search}` : url.href);
  });
  await cdp.send('Network.enable');
  return loads;
}

/**
 * The tab ends on `url` with `ready` shown, and stays there: nothing more is loaded for QUIET_MS, and no more than `max`
 * documents were requested since `from` (an index into `loads`) — one hop across the two apps, never a loop. Every
 * request counts, the same URL twice included: a page that reloads itself is a loop too.
 */
async function expectSettled(
  page: Page,
  loads: string[],
  { url, ready, max, from = 0, timeout }: { url: string; ready: Locator; max: number; from?: number; timeout?: number },
) {
  await expect(page).toHaveURL(url, { timeout });
  await expect(ready).toBeVisible({ timeout });
  const before = loads.length;
  await page.waitForTimeout(QUIET_MS);
  expect(loads.slice(before), `documents after ${url} showed`).toEqual([]);
  await expect(page).toHaveURL(url);
  const way = loads.slice(from);
  expect(way.length, `documents on the way: ${way.join(' → ')}`).toBeLessThanOrEqual(max);
}

// What each side shows once it has decided (the app's own copy, not a stand-in).
const loginForm = (page: Page) => page.getByRole('heading', { name: ar.auth.loginTitle });
const dashboard = (page: Page) => page.getByRole('navigation', { name: ar.nav.label });
/** A tab of the student app: expo-router keeps the others mounted but hidden. */
const visible = (locator: Locator) => locator.filter({ visible: true });
const todayScreen = (page: Page) => visible(page.getByTestId('date-header-title'));
const weekScreen = (page: Page) => visible(page.getByTestId('week-title'));
const notFound = (page: Page) => page.getByRole('heading', { name: ar.boundaries.notFoundTitle });

/**
 * The /login page is the tab's settled document: loaded, then no other document requested for half a second. A form
 * filled in on a page that another navigation is about to replace would be lost with it. Documents still arriving
 * after ten such rounds is a loop, not a slow page: it fails here, with the last documents, instead of filling a form
 * that is about to go.
 */
async function loginSettled(page: Page, loads: string[]) {
  const ROUNDS = 10;
  let settled = false;
  for (let round = 0; round < ROUNDS && !settled; round += 1) {
    await page.waitForLoadState('load');
    const seen = loads.length;
    await page.waitForTimeout(500);
    settled = loads.length === seen;
  }
  if (!settled) {
    throw new Error(
      `/login never settled: documents kept arriving through ${ROUNDS} rounds of 500 ms (last: ${loads.slice(-4).join(' → ')}; now ${page.url()})`,
    );
  }
  await expect(page).toHaveURL(/\/login(\?|$)/);
  await expect(loginForm(page)).toBeVisible();
}

/**
 * Signs `who` in through the dashboard's /login form, on the page the tab is on (a `next` in its URL is kept), once
 * that page has settled. GoTrue shares one token bucket among every sign-in of the run (it refills one every ten
 * seconds): a «محاولات كثيرة» refusal is waited out and sent again. A sign-in that does not leave /login fails here,
 * with the URL and what the page said; where it lands is the caller's to assert.
 */
async function signInAs(page: Page, loads: string[], who: OneSiteUserKey) {
  await loginSettled(page, loads);
  const limited = page.getByRole('main').getByRole('alert').filter({ hasText: ar.auth.errors.RATE_LIMITED });
  for (let attempt = 1; ; attempt += 1) {
    await page.getByLabel(ar.auth.usernameLabel, { exact: true }).fill(ONE_SITE_USERS[who].username);
    await page.getByLabel(ar.auth.passwordLabel, { exact: true }).fill(E2E_PASSWORD);
    await page.getByRole('button', { name: ar.auth.signIn, exact: true }).click();
    const outcome = await Promise.race([
      page.waitForURL((url) => url.pathname !== '/login', { timeout: 20_000 }).then(() => 'left' as const),
      limited.waitFor({ timeout: 20_000 }).then(() => 'limited' as const),
    ]).catch(() => 'stayed' as const);
    if (outcome === 'left') return;
    if (outcome === 'limited' && attempt < 6) {
      await page.waitForTimeout(10_000);
      continue;
    }
    const said = (await page.getByRole('alert').allInnerTexts()).map((text) => text.trim()).filter(Boolean);
    throw new Error(`signing in as ${who} stayed on ${page.url()} (attempt ${attempt}); alerts: ${said.join(' | ') || 'none'}`);
  }
}

/** The legacy port's mode: the old app as it was, or Caddy's block (one-site-server.mjs). */
async function oldAddressServes(mode: 'old' | 'caddy') {
  const answer = await fetch(`${OLD}/__e2e/legacy-host`, { method: 'PUT', body: mode });
  expect(answer.status, `switch the old address to ${mode}`).toBe(204);
}

// ───────────── The shared session cookie, to put a session into a state ─────────────

const SESSION_COOKIE = /^sb-awrad-session(\.\d+)?$/;
/** @supabase/ssr's cookie encoding and chunk size (both apps write the cookie through it). */
const BASE64 = 'base64-';
const CHUNK = 3180;

interface StoredSession {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  [key: string]: unknown;
}

/** The session the browser holds for the one site, and the cookies it is stored in. */
async function storedSession(context: BrowserContext): Promise<{ session: StoredSession; cookies: Cookie[] }> {
  const cookies = (await context.cookies(SITE)).filter((cookie) => SESSION_COOKIE.test(cookie.name));
  const chunk = (cookie: Cookie) => Number(cookie.name.split('.').at(-1) ?? -1);
  const whole = cookies.find((cookie) => !cookie.name.includes('.'));
  const value = whole ? whole.value : [...cookies].sort((a, b) => chunk(a) - chunk(b)).map((c) => c.value).join('');
  expect(value.startsWith(BASE64), 'a signed-in session cookie').toBe(true);
  let session: StoredSession;
  try {
    session = JSON.parse(Buffer.from(value.slice(BASE64.length), 'base64url').toString('utf8')) as StoredSession;
  } catch {
    // Not the parser's message: it quotes the text it choked on, a piece of the tokens.
    throw new Error('the session cookie does not hold a session');
  }
  return { session, cookies };
}

/**
 * The browser's session with its access token past `expires_at` — what a tab finds after the app was left closed for
 * longer than the token lives. The tokens themselves are unchanged: GoTrue decides what the refresh token is worth.
 */
async function expireAccessToken(context: BrowserContext): Promise<StoredSession> {
  const { session, cookies } = await storedSession(context);
  const expired = { ...session, expires_at: Math.floor(Date.now() / 1000) - 120 };
  const value = BASE64 + Buffer.from(JSON.stringify(expired), 'utf8').toString('base64url');
  const like = cookies[0]!;
  await context.clearCookies({ name: SESSION_COOKIE });
  const parts = value.length <= CHUNK ? [value] : Array.from({ length: Math.ceil(value.length / CHUNK) }, (_, i) => value.slice(i * CHUNK, (i + 1) * CHUNK));
  await context.addCookies(
    parts.map((part, i) => ({
      name: parts.length === 1 ? 'sb-awrad-session' : `sb-awrad-session.${i}`,
      value: part,
      domain: like.domain,
      path: like.path,
      expires: like.expires,
      httpOnly: like.httpOnly,
      secure: like.secure,
      sameSite: like.sameSite,
    })),
  );
  return session;
}

/** Ends the session on the server, as signing out elsewhere does: GoTrue drops it and refuses its refresh token. */
async function endOnServer(session: StoredSession) {
  const ended = await serviceClient()!.auth.admin.signOut(session.access_token, 'local');
  if (ended.error) throw ended.error;
}

// ───────────── Signed out: runs wherever the project runs ─────────────

test.describe('signed out', () => {
  test('a dashboard page sends to /login with the page as next, and /APP/… is the dashboard’s (row: signed out, dashboard page)', async ({
    page,
  }) => {
    const loads = await trackDocuments(page);
    await page.goto('/students?q=1');
    await expectSettled(page, loads, { url: loginFor('/students?q=1'), ready: loginForm(page), max: 2 });
    // /app is matched case-sensitively, as Caddy's path_regexp does: /APP/today is a dashboard path, guarded by Next.
    const from = loads.length;
    await page.goto('/APP/today');
    await expectSettled(page, loads, { url: loginFor('/APP/today'), ready: loginForm(page), max: 2, from });
  });

  test('a page of the student app hands over to /login with that page as next, in one hop (row: signed out, /app page)', async ({
    page,
  }) => {
    const loads = await trackDocuments(page);
    await page.goto('/app/weekly?from=link');
    await expectSettled(page, loads, { url: loginFor('/app/weekly?from=link'), ready: loginForm(page), max: 2 });
    // A bare /app is not the app (it sits outside the worker's scope): 308 to /app/, the app's index, kept as next.
    const from = loads.length;
    await page.goto('/app');
    await expectSettled(page, loads, { url: loginFor('/app/'), ready: loginForm(page), max: 3, from });
    expect(loads.slice(from)).toEqual(['/app', '/app/', `/login?next=${encodeURIComponent('/app/')}`]);
  });

  // Final fix wave B1: /app/login (an old saved link) mounts the tabs' gate under the login route, and both hand off.
  // One document after it: /login with the next it was given (none: plain /login), never /login?next=/app/login.
  test('the student app\'s old /app/login hands over to /login in one hop, keeping the next it was given (row: signed out, /app/login)', async ({
    page,
  }) => {
    const loads = await trackDocuments(page);
    await page.goto('/app/login?next=%2Fapp%2Fweekly');
    await expectSettled(page, loads, { url: loginFor('/app/weekly'), ready: loginForm(page), max: 2 });
    expect(loads).toEqual(['/app/login?next=%2Fapp%2Fweekly', `/login?next=${encodeURIComponent('/app/weekly')}`]);
    const from = loads.length;
    await page.goto('/app/login');
    await expectSettled(page, loads, { url: at('/login'), ready: loginForm(page), max: 2, from });
    expect(loads.slice(from)).toEqual(['/app/login', '/login']);
  });

  test('the old address answers every path with a 301 to the same path and query under /app on the one site (focus 1)', async ({
    page,
    request,
  }) => {
    const day = addDays(todayIn(TEST_TIMEZONE), -1);
    for (const [path, to] of [
      [`/log/daily/${day}?src=home-screen`, `/app/log/daily/${day}?src=home-screen`],
      ['/', '/app/'],
      ['/weekly', '/app/weekly'],
    ] as const) {
      const answer = await request.get(`${OLD}${path}`, { maxRedirects: 0 });
      expect(answer.status(), path).toBe(301);
      expect(answer.headers().location, path).toBe(at(to));
    }
    // In the browser the old link reaches the student app's page, which asks for the one sign-in.
    const loads = await trackDocuments(page);
    await page.goto(`${OLD}/log/daily/${day}`);
    const login = loginFor(`/app/log/daily/${day}`);
    await expectSettled(page, loads, { url: login, ready: loginForm(page), max: 3 });
    expect(loads).toEqual([`${OLD}/log/daily/${day}`, `/app/log/daily/${day}`, login.slice(SITE.length)]);
  });
});

// ───────────── Signed in: needs a Supabase stack ─────────────

test.describe('signed in', () => {
  test.skip(!hasStack, 'needs a Supabase stack');
  // Each test signs in through the form, which may have to wait out GoTrue's token bucket (signInAs).
  test.describe.configure({ timeout: 90_000 });

  test.beforeAll(async () => {
    await resetOneSiteFixtures();
  });

  test('a student signs in at /login and lands on «اليوم» of the student app, which reads their own log of today (row: student, /login; the shared cookie)', async ({
    page,
  }) => {
    const db = serviceClient()!;
    const today = todayIn(TEST_TIMEZONE);
    const habits = await db
      .from('habits')
      .select('name')
      .eq('frequency', 'daily')
      .lte('active_from', today)
      .or(`active_to.is.null,active_to.gte.${today}`)
      .order('sort_order');
    if (habits.error) throw habits.error;
    const seeded = habits.data.map((habit) => habit.name as string).filter((name) => !TEST_HABIT_PREFIXES.some((p) => name.startsWith(p)));
    expect(seeded.length, 'the seed has daily habits').toBeGreaterThan(0);

    const loads = await trackDocuments(page);
    await page.goto('/login');
    await signInAs(page, loads, 'student');
    await expectSettled(page, loads, { url: at('/app/today'), ready: todayScreen(page), max: 2 });
    await expect(notFound(page)).toHaveCount(0);
    // Their own row (RLS: only they and their staff may read it), read by the student web with the cookie the
    // dashboard's sign-in set; and today's habits from the seed.
    await expect(visible(page.getByLabel(studentAr.today.noteLabel, { exact: true }))).toHaveValue(ONE_SITE_NOTE);
    await expect(visible(page.getByText(seeded[0]!, { exact: true })).first()).toBeVisible();
  });

  test('a signed-in student who opens the dashboard — /, /students, /login, /unauthorized — is sent to /app/today, not /unauthorized (rows: student, / and any dashboard page)', async ({
    page,
  }) => {
    const loads = await trackDocuments(page);
    await page.goto('/login');
    await signInAs(page, loads, 'student');
    await expect(todayScreen(page)).toBeVisible();
    for (const path of ['/', '/students', '/login', '/unauthorized', '/reports?group=all']) {
      const from = loads.length;
      await page.goto(path);
      await expectSettled(page, loads, { url: at('/app/today'), ready: todayScreen(page), max: 2, from });
      expect(loads[from], path).toBe(path);
    }
  });

  test('staff who do not record their awrad land on the overview, and a page of the student app sends them back to it (rows: staff, /login; staff with is_tracked = false, /app)', async ({
    page,
  }) => {
    const loads = await trackDocuments(page);
    await page.goto('/login');
    await signInAs(page, loads, 'staff');
    await expectSettled(page, loads, { url: at('/'), ready: dashboard(page), max: 2 });
    await expect(page.getByRole('link', { name: ar.nav.myAwrad })).toHaveCount(0);
    for (const path of ['/app/today', '/app/weekly']) {
      const from = loads.length;
      await page.goto(path);
      await expectSettled(page, loads, { url: at('/'), ready: dashboard(page), max: 2, from });
    }
  });

  test('staff who record their awrad: one sign-in from /app/weekly lands there, «لوحة الإشراف» and «أورادي» go back and forth with no sign-in, and signing out on the dashboard signs the student app out (row: staff with is_tracked = true; focus 3; §7.8)', async ({
    page,
    context,
  }) => {
    const loads = await trackDocuments(page);
    await page.goto('/app/weekly');
    await expect(page).toHaveURL(loginFor('/app/weekly'));
    await signInAs(page, loads, 'tracked');
    await expectSettled(page, loads, { url: at('/app/weekly'), ready: weekScreen(page), max: 3 });
    const signedIn = loads.length;

    const settingsTab = page
      .getByRole('tab', { name: studentAr.tabs.settings })
      .or(page.getByRole('link', { name: studentAr.tabs.settings, exact: true }));
    for (let round = 1; round <= 3; round += 1) {
      await visible(settingsTab).first().click();
      await expect(page).toHaveURL(at('/app/settings'));
      await visible(page.getByRole('link', { name: studentAr.settings.dashboard })).click();
      await expect(page).toHaveURL(at('/'));
      await expect(dashboard(page)).toBeVisible();
      await page.getByRole('link', { name: ar.nav.myAwrad }).click();
      await expect(page).toHaveURL(at('/app/today'));
      await expect(todayScreen(page)).toBeVisible();
    }
    await page.waitForTimeout(QUIET_MS);
    expect(loads.slice(signedIn).filter((load) => load.startsWith('/login')), 'a sign-in page on the way').toEqual([]);
    await expect(page).toHaveURL(at('/app/today'));

    // Signing out anywhere signs out everywhere (spec §7.8): out on the dashboard, the student app asks to sign in.
    await page.goto('/');
    await page.getByRole('button', { name: ar.auth.signOut, exact: true }).click();
    await expect(page).toHaveURL(at('/login'));
    await expect(loginForm(page)).toBeVisible();
    expect((await context.cookies(SITE)).filter((cookie) => SESSION_COOKIE.test(cookie.name))).toEqual([]);
    const from = loads.length;
    await page.goto('/app/today');
    await expectSettled(page, loads, { url: loginFor('/app/today'), ready: loginForm(page), max: 2, from });
  });

  test('a student whose tracking is paused sees the notice and sign-out in place, with no redirect (row: student with is_tracked = false)', async ({
    page,
  }) => {
    const loads = await trackDocuments(page);
    await page.goto('/login');
    await signInAs(page, loads, 'paused');
    const notice = visible(page.getByText(studentAr.auth.trackingPaused, { exact: true }));
    await expectSettled(page, loads, { url: at('/app/today'), ready: notice, max: 2 });
    await expect(visible(page.getByRole('button', { name: studentAr.auth.signOut }))).toBeVisible();
    await expect(todayScreen(page)).toHaveCount(0);
  });

  test('a deactivated account is shown in place on each side: /unauthorized on the dashboard, the inactive screen in the student app (row: inactive account)', async ({
    page,
  }) => {
    const loads = await trackDocuments(page);
    await page.goto('/login');
    await signInAs(page, loads, 'inactive');
    const refused = page.getByRole('heading', { name: ar.unauthorized.inactiveTitle });
    await expectSettled(page, loads, { url: at('/unauthorized'), ready: refused, max: 2 });
    let from = loads.length;
    await page.goto('/app/today');
    const inactive = visible(page.getByText(studentAr.auth.inactiveTitle, { exact: true }));
    await expectSettled(page, loads, { url: at('/app/today'), ready: inactive, max: 1, from });
    from = loads.length;
    await page.goto('/');
    await expectSettled(page, loads, { url: at('/unauthorized'), ready: refused, max: 2, from });
  });

  test('a profile the student app cannot load is shown in place with a retry, and nothing navigates (row: profile failed to load)', async ({
    page,
  }) => {
    const loads = await trackDocuments(page);
    await page.goto('/login');
    await signInAs(page, loads, 'student');
    await expect(todayScreen(page)).toBeVisible();
    // The browser's read of the profile fails (the network refuses it); the session itself is fine.
    await page.route(/\/rest\/v1\/profiles\b/, (route) => route.abort('internetdisconnected'));
    const from = loads.length;
    await page.reload();
    const failed = visible(page.getByText(studentAr.auth.profileLoadFailed, { exact: true }));
    // The splash stays while supabase-js tries the read three more times (1, 2 and 4 seconds apart).
    await expectSettled(page, loads, { url: at('/app/today'), ready: failed, max: 1, from, timeout: 20_000 });
    await page.unroute(/\/rest\/v1\/profiles\b/);
    await visible(page.getByRole('button', { name: studentAr.auth.retry })).click();
    await expect(todayScreen(page)).toBeVisible();
    await expect(page).toHaveURL(at('/app/today'));
  });

  test('an old saved link on the old address lands on the same page under /app after one sign-in (focus 1)', async ({
    page,
  }) => {
    const day = addDays(todayIn(TEST_TIMEZONE), -1);
    const loads = await trackDocuments(page);
    await page.goto(`${OLD}/log/daily/${day}`);
    await expect(page).toHaveURL(loginFor(`/app/log/daily/${day}`));
    await signInAs(page, loads, 'student');
    await expectSettled(page, loads, { url: at(`/app/log/daily/${day}`), ready: todayScreen(page), max: 4 });
    expect(loads).toEqual([
      `${OLD}/log/daily/${day}`,
      `/app/log/daily/${day}`,
      `/login?next=${encodeURIComponent(`/app/log/daily/${day}`)}`,
      `/app/log/daily/${day}`,
    ]);
    // The linked day itself, not just a date: the log screen's header (DateHeader) writes that day in Gregorian under
    // the Hijri title, with its weekday above (after «أمس، », the day before the student's today) — today's page would
    // show today's date and weekday.
    const [y, m, d] = day.split('-').map(Number) as [number, number, number];
    const linked = studentAr.today.gregorianDate(d, studentAr.today.gregorianMonths[m - 1]!, y);
    const weekday = studentAr.today.weekdays[dayOfWeek(day)]!;
    await expect(visible(page.getByText(linked, { exact: true }))).toBeVisible();
    const dayLabel = new RegExp(`^(${studentAr.today.dayLabel(studentAr.today.relYesterday, '')})?${weekday}$`);
    await expect(visible(page.getByText(dayLabel))).toBeVisible();
  });

  test('an old installed app: one reload takes it to /app on the one site, and the old address keeps no worker and no cache (focus 2)', async ({
    page,
    context,
  }) => {
    // The old address's service workers and storage, seen from the browser itself (DevTools protocol): reading them
    // from a page of the old address would be a navigation into the old worker's scope, which updates it.
    const cdp = await context.newCDPSession(page);
    const registrations = new Map<string, { scopeURL: string; isDeleted: boolean }>();
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations: updated }) => {
      for (const registration of updated) registrations.set(registration.registrationId, registration);
    });
    await cdp.send('ServiceWorker.enable');
    const oldScopes = () => [...registrations.values()].filter((r) => !r.isDeleted && r.scopeURL.startsWith(`${OLD}/`)).map((r) => r.scopeURL);
    const oldStorage = async () => {
      const { usageBreakdown } = await cdp.send('Storage.getUsageAndQuota', { origin: OLD });
      const of = (type: string) => usageBreakdown.find((usage) => usage.storageType === type)?.usage ?? 0;
      return { caches: of('cache_storage'), workers: of('service_workers') };
    };

    const loads = await trackDocuments(page);
    await page.goto('/login');
    await signInAs(page, loads, 'student');
    await expect(todayScreen(page)).toBeVisible();

    await oldAddressServes('old');
    try {
      // The phone as it was: the old app open on the old address, its worker installed and in control, its cache filled.
      await page.goto(`${OLD}/today`);
      await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? '')).toBe(`${OLD}/sw.js`);
      await expect.poll(() => page.evaluate(() => caches.keys())).toEqual(['awrad-unstamped']);
      expect(oldScopes()).toEqual([`${OLD}/`]);
      await expect
        .poll(async () => {
          const { caches, workers } = await oldStorage();
          return caches > 0 && workers > 0;
        }, { message: 'the old cache and worker are measured' })
        .toBe(true);

      // The deploy: the old address is Caddy's block. One reload.
      await oldAddressServes('caddy');
      await page.reload();
      await expect(page).toHaveURL(at('/app/today'));
      await expect(todayScreen(page)).toBeVisible();
      await expect.poll(oldScopes, { timeout: 15_000 }).toEqual([]);
      await expect.poll(oldStorage, { timeout: 15_000 }).toEqual({ caches: 0, workers: 0 });
    } finally {
      await oldAddressServes('caddy');
    }
  });

  test('signing out in /app/settings lands on /login and / then shows /login; /app/weekly asks to sign in and comes back after it (focus 5; focus 4 signed out)', async ({
    page,
    context,
  }) => {
    const loads = await trackDocuments(page);
    await page.goto('/login');
    await signInAs(page, loads, 'student');
    await expect(todayScreen(page)).toBeVisible();
    await page.goto('/app/settings');
    let from = loads.length;
    await visible(page.getByRole('button', { name: studentAr.settings.signOut })).click();
    await expectSettled(page, loads, { url: at('/login'), ready: loginForm(page), max: 1, from });
    expect((await context.cookies(SITE)).filter((cookie) => SESSION_COOKIE.test(cookie.name))).toEqual([]);

    from = loads.length;
    await page.goto('/');
    await expectSettled(page, loads, { url: loginFor('/'), ready: loginForm(page), max: 2, from });
    await expect(dashboard(page)).toHaveCount(0);

    from = loads.length;
    await page.goto('/app/weekly');
    await expect(page).toHaveURL(loginFor('/app/weekly'));
    await signInAs(page, loads, 'student');
    await expectSettled(page, loads, { url: at('/app/weekly'), ready: weekScreen(page), max: 3, from });
  });

  test('an access token that expired while the app was closed is refreshed: /app/weekly opens with no sign-in (T3 skew: expired cookie, live refresh token)', async ({
    page,
    context,
  }) => {
    const loads = await trackDocuments(page);
    await page.goto('/app/weekly');
    await signInAs(page, loads, 'student');
    await expect(weekScreen(page)).toBeVisible();
    // Listening first: auth-js's own 30-second tick may be the one to refresh, before the reload.
    const refreshed = page.waitForRequest((request) => request.url().includes('/auth/v1/token?grant_type=refresh_token'));
    const before = await expireAccessToken(context);

    let from = loads.length;
    await page.reload();
    await refreshed;
    await expectSettled(page, loads, { url: at('/app/weekly'), ready: weekScreen(page), max: 1, from });
    const after = (await storedSession(context)).session;
    expect(after.expires_at * 1000).toBeGreaterThan(Date.now());
    // Compared, never printed: a failed toBe would write both tokens into the report.
    expect(after.access_token === before.access_token, 'a new access token').toBe(false);
    // And back (spec §7.8): the dashboard's server takes the session the browser refreshed — a student on / is sent to
    // their app, not asked to sign in.
    from = loads.length;
    await page.goto('/');
    await expectSettled(page, loads, { url: at('/app/today'), ready: todayScreen(page), max: 2, from });
  });

  test('a session that expired — access token past expires_at, refresh token refused by GoTrue — sends /app/weekly to /login, and one sign-in brings it back (focus 4)', async ({
    page,
    context,
  }) => {
    const loads = await trackDocuments(page);
    await page.goto('/app/weekly');
    await signInAs(page, loads, 'student');
    await expect(weekScreen(page)).toBeVisible();
    // Ended before it is expired: auth-js's 30-second tick refreshes an expired token, and must find nothing to renew.
    await endOnServer((await storedSession(context)).session);
    await expireAccessToken(context);

    const from = loads.length;
    await page.reload();
    await expectSettled(page, loads, { url: loginFor('/app/weekly'), ready: loginForm(page), max: 2, from });
    const again = loads.length;
    await signInAs(page, loads, 'student');
    await expectSettled(page, loads, { url: at('/app/weekly'), ready: weekScreen(page), max: 2, from: again });
  });

  test('a session that expires while /app/weekly stays open: on coming back to the tab it hands over to /login once, with no reload, and one sign-in brings it back (focus 4, the page left open)', async ({
    page,
    context,
  }) => {
    const loads = await trackDocuments(page);
    await page.goto('/app/weekly');
    await signInAs(page, loads, 'student');
    await expectSettled(page, loads, { url: at('/app/weekly'), ready: weekScreen(page), max: 3 });
    const from = loads.length; // before the expiry: auth-js's 30-second tick may notice it first, to the same effect
    await endOnServer((await storedSession(context)).session);
    await expireAccessToken(context);

    // The student comes back to the tab: the browser fires visibilitychange, auth-js recovers the stored session,
    // GoTrue refuses its refresh token, and the open page learns it is signed out (onAuthStateChange) — no reload.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })));
    await expectSettled(page, loads, { url: loginFor('/app/weekly'), ready: loginForm(page), max: 1, from });
    expect(loads.slice(from)).toEqual([`/login?next=${encodeURIComponent('/app/weekly')}`]);
    const again = loads.length;
    await signInAs(page, loads, 'student');
    await expectSettled(page, loads, { url: at('/app/weekly'), ready: weekScreen(page), max: 1, from: again });
  });

  test('a session ended on the server while the browser still holds an unexpired access token: the student app keeps it, the dashboard asks to sign in and drops it, and nothing loops (T3 skew: the server sees none, the browser one)', async ({
    page,
    context,
  }) => {
    const loads = await trackDocuments(page);
    await page.goto('/login');
    await signInAs(page, loads, 'student');
    await expect(todayScreen(page)).toBeVisible();
    await endOnServer((await storedSession(context)).session);

    // The browser trusts its unexpired token (no request to GoTrue): the student app stays. An accepted trade-off
    // (Task 6 concern 1): the student web reads the session with getSession and PostgREST checks only the JWT, so a
    // session revoked on the server keeps working there until its access token expires (jwt_expiry, an hour); the
    // dashboard drops it on its next page. Pinned here so a change to it is a decision, not an accident.
    let from = loads.length;
    await page.reload();
    await expectSettled(page, loads, { url: at('/app/today'), ready: todayScreen(page), max: 1, from });
    // The dashboard asks GoTrue, which no longer knows the session: sign in, and the stale cookie goes.
    from = loads.length;
    await page.goto('/');
    await expectSettled(page, loads, { url: loginFor('/'), ready: loginForm(page), max: 2, from });
    expect((await context.cookies(SITE)).filter((cookie) => SESSION_COOKIE.test(cookie.name))).toEqual([]);
    // Both sides now agree: the student app hands over to the sign-in too.
    from = loads.length;
    await page.goto('/app/today');
    await expectSettled(page, loads, { url: loginFor('/app/today'), ready: loginForm(page), max: 2, from });
  });

  test('a browser that cannot refresh an expired session the server can refresh settles in one bounce on the student app (T3 skew: the browser sees none, the server one)', async ({
    page,
    context,
  }) => {
    // auth-js retries a refresh that cannot reach GoTrue for up to 30 seconds before it gives up.
    test.setTimeout(180_000);
    const loads = await trackDocuments(page);
    await page.goto('/app/weekly');
    await signInAs(page, loads, 'student');
    await expect(weekScreen(page)).toBeVisible();
    // The browser cannot reach GoTrue (a dead spot on the phone's network); the server still can. Cut off before the
    // token expires, so auth-js's own tick cannot refresh it first.
    await page.route(/\/auth\/v1\/token\b/, (route) => route.abort('internetdisconnected'));
    await expireAccessToken(context);

    const from = loads.length;
    await page.reload();
    // Signed out as far as the browser knows: the one sign-in page. The server refreshes the session it still has and
    // sends the student to their app, whose page then reads the refreshed cookie and stays.
    await expect(page).toHaveURL(at('/app/today'), { timeout: 60_000 });
    await expectSettled(page, loads, { url: at('/app/today'), ready: todayScreen(page), max: 3, from });
    expect(loads.slice(from)).toEqual(['/app/weekly', `/login?next=${encodeURIComponent('/app/weekly')}`, '/app/today']);
  });
});
