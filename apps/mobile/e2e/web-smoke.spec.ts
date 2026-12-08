import tokens from '@awrad/design-tokens/tokens.json';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import path from 'node:path';

import { formatDayMonth } from '../src/lib/format';
import { ar } from '../src/messages/ar';
import { PREVIEW_SUPPORT_OPEN, PREVIEW_USERNAME, PREVIEW_WEEK_REVIEW, previewGroup, previewProfile } from '../src/preview/fixtures';

// Task 2.8 web smoke test, against the preview export (PREVIEW-2: fake data client, fixed "today"
// 2026-11-26, student «أحمد محمد» with a 12-day streak), served under /app as on the one site (spec §7.1): every
// route is /app/…, the preview routes /app/__preview/…. Screenshots go to e2e/screenshots (git-ignored,
// uploaded by CI).

const SCREENSHOTS = path.join(__dirname, 'screenshots');
/** The fixture week (Sunday start) around the preview's today. */
const WEEK_TITLE = ar.weekly.title(formatDayMonth('2026-11-22'), formatDayMonth('2026-11-28'));

/** Collects console errors and uncaught page errors from the moment it is attached. */
function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  return errors;
}

/**
 * Nothing sticks out sideways. RN-web's ScrollView clips its content (`overflow-x: hidden`), so the
 * document width alone proves nothing: every visible element must sit inside the viewport, and no
 * vertical scroll container may hide wider content.
 */
async function expectNoHorizontalOverflow(page: Page) {
  const problems = await page.evaluate(() => {
    const out: string[] = [];
    const vw = window.innerWidth;
    const describe = (el: Element) =>
      `<${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? ` data-testid=${el.getAttribute('data-testid')}` : ''}> ${(el.textContent ?? '').trim().slice(0, 40)}`;
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden') continue;
      if (rect.left < -1 || rect.right > vw + 1) {
        out.push(`outside viewport [${Math.round(rect.left)}, ${Math.round(rect.right)}] of ${vw}: ${describe(el)}`);
      }
      if (/(auto|scroll)/.test(style.overflowY) && el.scrollWidth > el.clientWidth + 1) {
        out.push(`scroll container wider than its box (${el.scrollWidth} > ${el.clientWidth}): ${describe(el)}`);
      }
    }
    return out;
  });
  expect(problems, 'content overflows sideways').toEqual([]);
}

// expo-router keeps the anchor `(tabs)` stack mounted (hidden) under a /__preview route, so every
// lookup is narrowed to the visible copy.
const visibleTestId = (page: Page, testId: string) => page.getByTestId(testId).filter({ visible: true });

/** The element's text fits its box (nothing clipped on the inline axis). */
async function expectNotClipped(page: Page, testId: string) {
  const el = visibleTestId(page, testId);
  await expect(el).toBeVisible();
  const { scrollWidth, clientWidth } = await el.evaluate((node) => ({
    scrollWidth: node.scrollWidth,
    clientWidth: node.clientWidth,
  }));
  expect(scrollWidth, `${testId} is clipped`).toBeLessThanOrEqual(clientWidth);
}

/**
 * Route, DESIGN.md §8 frame, a piece of Arabic copy proving the screen rendered, and one fixture DATA
 * value proving the fake client's data arrived (src/preview/fixtures.ts).
 */
const SCREENS: ReadonlyArray<{ name: string; frame: string; key(p: Page): Locator; data(p: Page): Promise<void> }> = [
  {
    name: 'today',
    frame: 'm10-today-new',
    key: (p) => visibleTestId(p, 'date-header-title'),
    data: (p) => expect(p.getByLabel(ar.today.streak(12), { exact: true }).filter({ visible: true })).toBeVisible(),
  },
  {
    name: 'weekly',
    frame: 'm20-weekly',
    key: (p) => visibleTestId(p, 'week-title').filter({ hasText: WEEK_TITLE }),
    data: (p) => expect(p.getByLabel(ar.weekly.reviewLabel, { exact: true }).filter({ visible: true })).toHaveValue(PREVIEW_WEEK_REVIEW),
  },
  {
    name: 'summary',
    frame: 'm21-summary',
    key: (p) => p.getByText(ar.summary.stats.currentStreak, { exact: true }).filter({ visible: true }),
    data: (p) => expect(visibleTestId(p, 'stat-days')).toHaveAccessibleName(`${ar.summary.stats.daysLogged}: 28`),
  },
  {
    name: 'history',
    frame: 'm22-history',
    key: (p) => p.getByRole('heading', { name: ar.tabs.history }).filter({ visible: true }),
    data: (p) => expect(visibleTestId(p, 'history-row-2026-11-25')).toBeVisible(),
  },
  {
    name: 'settings',
    frame: 'm24-settings',
    key: (p) => p.getByText(ar.settings.dailyReminder, { exact: true }).filter({ visible: true }).first(),
    data: (p) =>
      expect(p.getByLabel(ar.settings.reminderTime, { exact: true }).filter({ visible: true })).toHaveValue(
        previewProfile.reminder_time?.slice(0, 5) ?? '',
      ),
  },
];

test.describe('login', () => {
  test('is Arabic (lang=ar, dir=rtl), branded, and logs no errors', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/app/__preview/login');
    await expect(page.getByRole('heading', { name: ar.auth.loginTitle }).filter({ visible: true })).toBeVisible();
    await expect(page.getByText(ar.app.name, { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(page.getByText(ar.app.tagline, { exact: true }).filter({ visible: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.dir)).toBe('rtl');
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('ar');
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: path.join(SCREENSHOTS, `login-${test.info().project.name.replace('mobile-', '')}.png`), fullPage: true });
    expect(errors).toEqual([]);
  });

  test('has username and password fields, and a wrong password shows the exact message', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/app/__preview/login');
    const username = page.getByLabel(ar.auth.usernameLabel, { exact: true }).filter({ visible: true });
    const password = page.getByLabel(ar.auth.passwordLabel, { exact: true }).filter({ visible: true });
    await expect(username).toBeVisible();
    await expect(password).toHaveAttribute('type', 'password');
    const toggle = page.getByRole('button', { name: ar.auth.showPassword }).filter({ visible: true });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(toggle).toHaveText(ar.auth.show);
    await toggle.click();
    await expect(password).not.toHaveAttribute('type', 'password');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle).toHaveText(ar.auth.show);
    await username.fill(PREVIEW_USERNAME);
    await password.fill('not-the-password');
    await page.getByRole('button', { name: ar.auth.signIn }).filter({ visible: true }).click();
    await expect(page.getByText(ar.auth.errors.INVALID, { exact: true }).filter({ visible: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    expect(errors).toEqual([]);
  });
});

for (const screen of SCREENS) {
  test(`${screen.name} (${screen.frame}) renders the fixture data without errors or overflow`, async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto(`/app/__preview/${screen.name}`);
    await expect(screen.key(page)).toBeVisible();
    await screen.data(page);
    await expectNoHorizontalOverflow(page);
    const scheme = test.info().project.name.replace('mobile-', '');
    await page.screenshot({ path: path.join(SCREENSHOTS, `${screen.name}-${scheme}.png`), fullPage: true });
    expect(errors).toEqual([]);
  });
}

// Large-text check (limitation): RN-web sizes text in px, so browser font scaling cannot emulate the
// OS "larger text" setting. The pragmatic proxy is the smallest phone (320×568): nothing may scroll
// sideways and the date / week titles must wrap rather than clip. The 150% check stays manual (brief step 6).
test.describe('smallest phone', () => {
  test.use({ viewport: { width: 320, height: 568 } });

  test('today: header title is not clipped', async ({ page }) => {
    await page.goto('/app/__preview/today');
    await expectNotClipped(page, 'date-header-title');
    await expectNoHorizontalOverflow(page);
  });

  test('weekly: week title is not clipped', async ({ page }) => {
    await page.goto('/app/__preview/weekly');
    await expect(visibleTestId(page, 'week-title')).toHaveText(WEEK_TITLE);
    await expectNotClipped(page, 'week-title');
    await expectNoHorizontalOverflow(page);
  });

  test('summary: stat cards fit the width (no sideways scroll)', async ({ page }) => {
    await page.goto('/app/__preview/summary');
    await expect(page.getByText(ar.summary.stats.currentStreak, { exact: true }).filter({ visible: true })).toBeVisible();
    for (const card of ['stat-days', 'stat-completion', 'stat-attendance']) await expectNotClipped(page, card);
    await expectNoHorizontalOverflow(page);
  });
});

test.describe('accessibility (axe)', () => {
  for (const route of ['/app/__preview/login', '/app/__preview/today']) {
    test(`${route} has no serious or critical violations`, async ({ page }) => {
      await page.goto(route);
      await expect(page.getByRole('heading').filter({ visible: true }).first()).toBeVisible();
      if (route.endsWith('today')) await expect(visibleTestId(page, 'date-header-title')).toBeVisible();
      const { violations } = await new AxeBuilder({ page }).analyze();
      const blocking = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      for (const v of violations.filter((x) => !blocking.includes(x))) {
        console.log(`[axe ${v.impact ?? 'n/a'}] ${v.id}: ${v.help} (${v.nodes.length} node(s))`);
      }
      expect(
        blocking.map((v) => `${v.impact} ${v.id}: ${v.help} (${v.nodes.length} node(s), e.g. ${v.nodes[0]?.html.slice(0, 160) ?? ''})`),
      ).toEqual([]);
    });
  }
});

// ───────────────────────── QA staging fixes (2026-11-29) ─────────────────────────

/** The element's own box (DOMRect, physical axes: `x` = its left edge, `x2` = its right edge). */
async function rectOf(locator: Locator) {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, x: r.x, x2: r.x + r.width, width: r.width, height: r.height };
  });
}

// QA-02: the labels under the tab icons were cut in half (a 10 px box for 13/20 text) on every phone width.
test.describe('tab bar labels are whole (QA-02)', () => {
  for (const viewport of [
    { width: 320, height: 568 },
    { width: 360, height: 740 },
    { width: 390, height: 844 },
  ]) {
    test(`at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto('/app/today');
      await expect(visibleTestId(page, 'date-header-title')).toBeVisible();
      for (const name of Object.values(ar.tabs)) {
        const label = page.getByText(name, { exact: true }).filter({ visible: true }).last();
        await expect(label).toBeVisible();
        const box = await label.evaluate((el) => ({
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight,
          bottom: el.getBoundingClientRect().bottom,
        }));
        expect(box.scrollHeight, `${name} label is clipped`).toBeLessThanOrEqual(box.clientHeight);
        expect(box.clientHeight, `${name} label box`).toBeGreaterThanOrEqual(18);
        expect(box.bottom, `${name} label below the screen`).toBeLessThanOrEqual(viewport.height);
      }
      if (viewport.width === 390) {
        await page.screenshot({
          path: path.join(SCREENSHOTS, `tab-bar-${test.info().project.name.replace('mobile-', '')}.png`),
          clip: { x: 0, y: viewport.height - 90, width: viewport.width, height: 90 },
        });
      }
    });
  }
});

// QA-07 / QA-18: on web each switch was two focusable role=switch nodes (the first unnamed), with its thumb
// floating outside the track.
test('settings switches: one named switch each, thumb on the track, on and off (QA-07, QA-18)', async ({ page }) => {
  await page.goto('/app/__preview/settings');
  await expect(page.getByText(ar.settings.dailyReminder, { exact: true }).filter({ visible: true }).first()).toBeVisible();
  const switches = page.getByRole('switch').filter({ visible: true });
  await expect(switches).toHaveCount(2);
  await expect(switches.nth(0)).toHaveAccessibleName(ar.settings.dailyReminder);
  await expect(switches.nth(1)).toHaveAccessibleName(ar.settings.weeklyReminder);
  // Only the inputs take focus: one tab stop per switch.
  const focusableSwitchNodes = await page.evaluate(
    () =>
      Array.from(document.querySelectorAll('[role="switch"]')).filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && (el as HTMLElement).tabIndex >= 0;
      }).length,
  );
  expect(focusableSwitchNodes).toBe(2);

  const thumbOnTrack = async (index: number) => {
    const input = switches.nth(index);
    const [track, thumb, root] = await input.evaluate((el) => {
      const parent = el.parentElement!;
      const kids = Array.from(parent.children) as HTMLElement[];
      const box = (n: Element) => {
        const r = n.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, x: r.x, x2: r.x + r.width };
      };
      return [box(kids[0]!), box(kids[1]!), box(parent)];
    });
    expect(thumb.x).toBeGreaterThanOrEqual(root.x - 1);
    expect(thumb.x2).toBeLessThanOrEqual(root.x2 + 1);
    expect(thumb.top).toBeGreaterThanOrEqual(root.top - 1);
    expect(thumb.bottom).toBeLessThanOrEqual(root.bottom + 1);
    const middle = (thumb.top + thumb.bottom) / 2;
    expect(middle).toBeGreaterThan(track.top);
    expect(middle).toBeLessThan(track.bottom);
    return { thumb, root };
  };
  await expect(switches.nth(1)).toBeChecked();
  const on = await thumbOnTrack(1);
  await switches.nth(1).click();
  await expect(switches.nth(1)).not.toBeChecked();
  // RTL mirrors the switch: on = thumb at the end side (screen left), off = at the start side (after 0.1 s).
  await expect.poll(async () => (await thumbOnTrack(1)).thumb.x - on.thumb.x).toBeGreaterThan(10);
  expect(on.thumb.x).toBeLessThanOrEqual(on.root.x + 1);
});

// QA-03: «حُفظ ✓ …» used to appear at the top of the list, off-screen when the student saved from the bottom.
test('saving from the bottom shows the outcome on screen (QA-03)', async ({ page }) => {
  await page.goto('/app/__preview/today');
  await expect(visibleTestId(page, 'date-header-title')).toBeVisible();
  await page.getByRole('button', { name: ar.today.markAllDone }).filter({ visible: true }).click();
  const note = page.getByLabel(ar.today.noteLabel, { exact: true }).filter({ visible: true });
  await note.scrollIntoViewIfNeeded();
  await expect(visibleTestId(page, 'date-header-title')).not.toBeInViewport();
  await page.getByRole('button', { name: ar.today.save }).filter({ visible: true }).click();
  const line = visibleTestId(page, 'save-bar-reason');
  await expect(line).toHaveText(ar.today.banner.achieved, { timeout: 1000 });
  await expect(line).toBeInViewport();
});

// QA-06: Space did nothing on a radio or a checkbox, the arrows did nothing, and every radio was a tab stop.
test('keyboard: one tab stop per radiogroup, Space selects, arrows move, Space ticks a checkbox (QA-06)', async ({ page }) => {
  await page.goto('/app/__preview/today');
  await expect(visibleTestId(page, 'date-header-title')).toBeVisible();
  const groups = page.getByRole('radiogroup').filter({ visible: true });
  const count = await groups.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i += 1) {
    await expect(groups.nth(i).locator('[tabindex="0"]')).toHaveCount(1);
  }
  const group = groups.first();
  const radios = group.getByRole('radio');
  await group.locator('[tabindex="0"]').focus();
  // Space selects the focused option.
  const focusedIndex = await radios.evaluateAll((els) => els.findIndex((el) => el === document.activeElement));
  await page.keyboard.press('Space');
  await expect(radios.nth(focusedIndex)).toHaveAttribute('aria-checked', 'true');
  // ArrowLeft (RTL: towards the next option) moves focus and selects it.
  await page.keyboard.press('ArrowLeft');
  const next = (focusedIndex + 1) % 3;
  await expect(radios.nth(next)).toBeFocused();
  await expect(radios.nth(next)).toHaveAttribute('aria-checked', 'true');
  await expect(group.locator('[tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press('ArrowRight');
  await expect(radios.nth(focusedIndex)).toHaveAttribute('aria-checked', 'true');

  const box = page.getByRole('checkbox').filter({ visible: true }).first();
  const before = await box.getAttribute('aria-checked');
  await box.focus();
  await page.keyboard.press('Space');
  await expect(box).toHaveAttribute('aria-checked', before === 'true' ? 'false' : 'true');
});

// QA-19 / QA-20: visited tabs stayed in the accessibility tree; every title was an h1; «أوراد» on every route.
test('switching tabs leaves only the active screen exposed, one h1 each, and a title per tab (QA-19, QA-20)', async ({ page }) => {
  await page.goto('/app/today');
  await expect(visibleTestId(page, 'date-header-title')).toBeVisible();
  await expect(page).toHaveTitle(ar.app.documentTitle(ar.tabs.today));
  await expect(page.locator('h1').filter({ visible: true })).toHaveCount(1);
  await expect(page.getByRole('main')).toHaveCount(1);
  await page.getByRole('tab', { name: ar.tabs.settings }).or(page.getByRole('link', { name: ar.tabs.settings })).or(page.getByRole('button', { name: ar.tabs.settings })).first().click();
  await expect(page.getByRole('heading', { name: ar.tabs.settings, level: 1 })).toBeVisible();
  await expect(page).toHaveTitle(ar.app.documentTitle(ar.tabs.settings));
  await expect(page.getByRole('radio')).toHaveCount(0);
  await expect(page.getByRole('button', { name: ar.today.save })).toHaveCount(0);
  await expect(page.locator('h1').filter({ visible: true })).toHaveCount(1);
});

// QA-16: at 1280 the cards, controls and «حفظ اليوم» spanned the whole width.
test.describe('wide screen', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test('the content keeps a reading width (QA-16)', async ({ page }) => {
    await page.goto('/app/__preview/today');
    await expect(visibleTestId(page, 'date-header-title')).toBeVisible();
    const save = await rectOf(page.getByRole('button', { name: ar.today.save }).filter({ visible: true }));
    expect(save.width).toBeLessThan(400);
    const title = await rectOf(visibleTestId(page, 'date-header-title'));
    expect(title.width).toBeLessThanOrEqual(720);
  });
});

// QA-21: at 400% zoom (320×256 CSS px) the pinned bars left about 95 px for the habits.
test.describe('400% zoom', () => {
  test.use({ viewport: { width: 320, height: 256 } });
  test('the SaveBar scrolls with the content (QA-21)', async ({ page }) => {
    await page.goto('/app/__preview/today');
    await expect(visibleTestId(page, 'today-scroll')).toBeVisible();
    await expect(visibleTestId(page, 'today-scroll').getByTestId('save-bar')).toHaveCount(1);
  });
});

// QA-15 / QA-28 / QA-31: a past day loads straight from its URL without a hydration error, the back link says
// «رجوع», and today's streak is not shown on it.
test('a past day opened by URL hydrates cleanly; back is «رجوع»; no current streak (QA-15, QA-28, QA-31)', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/app/history');
  await expect(visibleTestId(page, 'history-row-2026-11-25')).toBeVisible();
  await visibleTestId(page, 'history-row-2026-11-25').click();
  await expect(page.getByRole('button', { name: ar.history.back, exact: true }).or(page.getByRole('link', { name: ar.history.back, exact: true })).first()).toBeVisible();
  await expect(page.getByLabel(ar.today.streak(12), { exact: true })).toHaveCount(0);

  await page.goto('/app/log/daily/2026-11-25');
  await expect(visibleTestId(page, 'date-header-title')).toBeVisible();
  await page.goto('/app/log/weekly/2026-11-15');
  await expect(visibleTestId(page, 'week-title')).toBeVisible();
  expect(errors.filter((e) => /418|hydrat/i.test(e))).toEqual([]);
});

// Review M5 (QA-20): a log page had two h1 — the header bar's title and the big date / week header.
test('a log page opened by URL has exactly one h1 (QA-20)', async ({ page }) => {
  for (const [url, testId] of [
    ['/app/log/daily/2026-11-25', 'date-header-title'],
    ['/app/log/weekly/2026-11-15', 'week-title'],
  ] as const) {
    await page.goto(url);
    await expect(visibleTestId(page, testId)).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 }).filter({ visible: true })).toHaveCount(1);
    await expect(visibleTestId(page, testId)).toHaveAttribute('aria-level', '2');
  }
});

// One site (spec §7.1): the student web lives under /app. Router paths in the code stay /today, /log/…; the export's
// base path (app.json experiments.baseUrl) must put the prefix back on every redirect and link the app makes itself.
test('the student web stays under /app: its index opens Today, a tab and a past day keep the prefix', async ({ page, request }) => {
  const errors = trackErrors(page);
  // A bare /app is not the app: it redirects to /app/, the worker's scope (Caddy's `handle /app/*` does not match it).
  for (const [from, to] of [['/app', '/app/'], ['/app?from=install', '/app/?from=install']] as const) {
    const res = await request.get(from, { maxRedirects: 0 });
    expect([301, 308], `${from} status`).toContain(res.status());
    const location = new URL(res.headers()['location'] ?? '', 'http://x');
    expect(location.pathname + location.search, `${from} location`).toBe(to);
  }
  await page.goto('/app/');
  await expect(visibleTestId(page, 'date-header-title')).toBeVisible();
  await expect(page).toHaveURL(/\/app\/today$/);
  await page.getByRole('tab', { name: ar.tabs.history }).or(page.getByRole('link', { name: ar.tabs.history })).first().click();
  await expect(visibleTestId(page, 'history-row-2026-11-25')).toBeVisible();
  await expect(page).toHaveURL(/\/app\/history$/);
  await visibleTestId(page, 'history-row-2026-11-25').click();
  await expect(page).toHaveURL(/\/app\/log\/daily\/2026-11-25$/);
  await expect(visibleTestId(page, 'date-header-title')).toBeVisible();
  // The build itself loads from /app/_expo (a root /_expo path would be the dashboard's).
  const scripts = await page.evaluate(() => Array.from(document.scripts, (s) => s.src).filter(Boolean).map((s) => new URL(s).pathname));
  expect(scripts.length).toBeGreaterThan(0);
  expect(scripts.filter((s) => !s.startsWith('/app/_expo/static/'))).toEqual([]);
  expect(errors).toEqual([]);
});

// e2e/student-web.mjs (reused by the one-site server) must answer odd URLs as Caddy would, never crash: a NUL byte and a
// segment longer than a file name gets a 404 or the index page, and the server goes on answering.
test('the /app server answers odd URLs (a NUL byte, a 300-character segment) and keeps serving', async ({ request }) => {
  const long = 'a'.repeat(300);
  for (const url of ['/app/%00', `/app/${long}`, `/app/log/${long}/x`, '/%00', `/${long}`]) {
    const res = await request.get(url, { maxRedirects: 0, timeout: 5000 });
    expect([200, 404], `${url.slice(0, 20)}… status`).toContain(res.status());
    if (res.status() === 200) expect(res.headers()['content-type'], `${url.slice(0, 20)}… is the index page`).toContain('text/html');
  }
  expect((await request.get('/app/', { timeout: 5000 })).status()).toBe(200);
});

// ...and sends the Cache-Control Caddy sends (deploy/vps/awrad.caddy.tmpl): every student page no-cache, no-transform
// (revalidated on each load; QA-01: Cloudflare injects nothing), the worker no-cache, the build's hashed files none.
test('the /app server sends Caddy’s Cache-Control: pages no-cache, no-transform; sw.js no-cache; build files none', async ({
  request,
}) => {
  for (const url of ['/app/', '/app/today', '/app/log/daily/2026-11-25', '/app/no-such-page']) {
    const res = await request.get(url);
    expect(res.headers()['content-type'], `${url} is a page`).toContain('text/html');
    expect(res.headers()['cache-control'], `${url} Cache-Control`).toBe('no-cache, no-transform');
  }
  expect((await request.get('/app/sw.js')).headers()['cache-control'], '/app/sw.js Cache-Control').toBe('no-cache');
  const entry = (await (await request.get('/app/')).text()).match(/\/app\/_expo\/static\/js\/web\/entry-[^"]+\.js/)?.[0] ?? '';
  expect(entry, 'the page loads its entry script from /app/_expo/static').not.toBe('');
  expect((await request.get(entry)).headers()['cache-control'], `${entry} Cache-Control`).toBeUndefined();
});

// ───────────────────────── Owner decisions (2026-11-30) ─────────────────────────

// OQ-3: under the support field, the student sees what became of the request (never the staff's note).
test('support request status: sent on this week, seen on a past week opened by URL (OQ-3)', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/app/__preview/weekly');
  await expect(page.getByLabel(ar.weekly.supportLabel, { exact: true }).filter({ visible: true })).toHaveValue(
    PREVIEW_SUPPORT_OPEN,
  );
  await expect(visibleTestId(page, 'support-status')).toHaveText(ar.weekly.supportStatus.open);
  await expectNoHorizontalOverflow(page);
  await page.goto('/app/log/weekly/2026-11-15');
  await expect(visibleTestId(page, 'week-title')).toBeVisible();
  await expect(visibleTestId(page, 'support-status')).toHaveText(ar.weekly.supportStatus.handled);
  expect(errors).toEqual([]);
});

// OQ-4: who is signed in, at the top of Settings; every line whole at the smallest phone width. The sign-in address is
// internal: the card shows the username and no email anywhere.
test.describe('settings account header (OQ-4)', () => {
  test.use({ viewport: { width: 320, height: 568 } });
  test('name, group and username at the top, wrapped, never clipped; no email', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/app/__preview/settings');
    const header = visibleTestId(page, 'account-header');
    await expect(header).toBeVisible();
    await expect(visibleTestId(page, 'account-name')).toHaveText(previewProfile.full_name);
    await expect(visibleTestId(page, 'account-group')).toHaveText(previewGroup.name);
    await expect(visibleTestId(page, 'account-username')).toContainText(PREVIEW_USERNAME);
    // Exactly the username (a copy carries no invisible isolates), laid out left to right.
    expect(await textLayout(visibleTestId(page, 'account-username'))).toEqual({
      text: PREVIEW_USERNAME,
      direction: 'ltr',
      firstLeftOfLast: true,
    });
    await expect(page.getByText('@users.awrad.local')).toHaveCount(0);
    expect(await page.locator('body').innerText()).not.toContain('@');
    const card = await rectOf(header);
    const username = await rectOf(visibleTestId(page, 'account-username'));
    expect(username.x, 'username starts inside the card').toBeGreaterThanOrEqual(card.x);
    expect(username.x2, 'username ends inside the card').toBeLessThanOrEqual(card.x2);
    for (const id of ['account-name', 'account-group', 'account-username']) {
      await expectNotClipped(page, id);
      const style = await visibleTestId(page, id).evaluate((el) => {
        const s = getComputedStyle(el);
        return { whiteSpace: s.whiteSpace, textOverflow: s.textOverflow };
      });
      expect(style.whiteSpace, `${id} white-space`).not.toBe('nowrap');
      expect(style.textOverflow, `${id} text-overflow`).not.toBe('ellipsis');
    }
    // Above the first section.
    const reminders = page.getByText(ar.settings.reminders, { exact: true }).filter({ visible: true }).first();
    expect((await rectOf(header)).bottom).toBeLessThanOrEqual((await rectOf(reminders)).top);
    await expectNoHorizontalOverflow(page);
    expect(errors).toEqual([]);
  });

  test('the password section has one visible field of at least 16 px with autocomplete off; it refuses a short one and shows the saved one', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/app/__preview/settings');
    const t = ar.settings.password;
    const section = visibleTestId(page, 'password-section');
    await section.scrollIntoViewIfNeeded();
    // One input only: no current password, no confirmation.
    await expect(section.locator('input')).toHaveCount(1);
    await expect(page.getByLabel('كلمة المرور الحالية', { exact: true })).toHaveCount(0);
    await expect(page.getByLabel('تأكيد كلمة المرور الجديدة', { exact: true })).toHaveCount(0);
    const field = section.getByLabel(t.next, { exact: true });
    // Visible by default (RN-web leaves out `type` for a plain text input).
    await expect(field).not.toHaveAttribute('type', 'password');
    await expect(field).toHaveAttribute('autocomplete', 'off');
    expect(await field.evaluate((el) => getComputedStyle(el).direction), 'new password direction').toBe('ltr');
    expect(parseFloat(await field.evaluate((el) => getComputedStyle(el).fontSize)), 'new password font size').toBeGreaterThanOrEqual(16);
    expect(await smallTextFields(page), 'text fields under 16 px').toEqual([]);
    await expect(section.getByText(t.helper(8), { exact: true })).toBeVisible();

    // The toggle hides and shows it: constant label «إظهار» in a constant name, aria-pressed says the password shows.
    const toggle = section.getByRole('button', { name: t.showLabel });
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle).toHaveText(t.show);
    await toggle.click();
    await expect(field).toHaveAttribute('type', 'password');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(toggle).toHaveText(t.show);
    await toggle.click();
    await expect(field).not.toHaveAttribute('type', 'password');

    await field.fill('short');
    await section.getByRole('button', { name: t.save }).click();
    await expect(section.getByText(t.errors.TOO_SHORT(8), { exact: true })).toBeVisible();

    // Arabic-Indic digits and the spaces around them: the note shows what was set.
    await field.fill(' ١٢٣٤-abcd ');
    await section.getByRole('button', { name: t.save }).click();
    await expect(section.getByText(t.saved, { exact: true })).toBeVisible();
    // Exactly the password: a copy of it must sign in, so no invisible isolate characters ride along.
    expect(await textLayout(visibleTestId(page, 'password-saved-value'))).toEqual({
      text: '1234-abcd',
      direction: 'ltr',
      firstLeftOfLast: true,
    });
    await expect(section.getByText(t.keepIt, { exact: true })).toBeVisible();
    await expect(field).toHaveValue('');
    await expectNoHorizontalOverflow(page);
    expect(errors).toEqual([]);
  });
});

// ───────────────────────── Installable web app, phone fit (PWA brief, 2026-11-30) ─────────────────────────

/** The six phone sizes of the brief (CSS px): iPhone SE 1, Android small, SE 2/3, 12–15, 11/XR, Pro Max. */
const PHONES = [
  { width: 320, height: 568 },
  { width: 360, height: 740 },
  { width: 375, height: 667 },
  { width: 390, height: 844 },
  { width: 414, height: 896 },
  { width: 430, height: 932 },
] as const;

const scheme = () => test.info().project.name.replace('mobile-', '') as 'light' | 'dark';

/**
 * Every screen of the student web app, opened the way a student reaches it: the tab routes carry the tab bar; a past
 * day/week is a direct URL (served as Caddy serves it, e2e/student-web.mjs); login is its preview route (the
 * preview session is signed in); the deletion sheet is opened from Settings.
 */
const PHONE_SCREENS: ReadonlyArray<{ name: string; tabs: boolean; open(p: Page): Promise<void> }> = [
  {
    name: 'login',
    tabs: false,
    open: async (p) => {
      await p.goto('/app/__preview/login');
      await expect(p.getByRole('heading', { name: ar.auth.loginTitle }).filter({ visible: true })).toBeVisible();
    },
  },
  {
    name: 'today',
    tabs: true,
    open: async (p) => {
      await p.goto('/app/today');
      await expect(visibleTestId(p, 'date-header-title')).toBeVisible();
    },
  },
  {
    name: 'weekly',
    tabs: true,
    open: async (p) => {
      await p.goto('/app/weekly');
      await expect(visibleTestId(p, 'week-title')).toHaveText(WEEK_TITLE);
    },
  },
  {
    name: 'summary',
    tabs: true,
    open: async (p) => {
      await p.goto('/app/summary');
      await expect(visibleTestId(p, 'stat-days')).toBeVisible();
    },
  },
  {
    name: 'history',
    tabs: true,
    open: async (p) => {
      await p.goto('/app/history');
      await expect(visibleTestId(p, 'history-row-2026-11-25')).toBeVisible();
    },
  },
  {
    name: 'log-day',
    tabs: false,
    open: async (p) => {
      await p.goto('/app/log/daily/2026-11-25');
      await expect(visibleTestId(p, 'date-header-title')).toBeVisible();
    },
  },
  {
    name: 'log-week',
    tabs: false,
    open: async (p) => {
      await p.goto('/app/log/weekly/2026-11-15');
      await expect(visibleTestId(p, 'week-title')).toBeVisible();
    },
  },
  {
    name: 'settings',
    tabs: true,
    open: async (p) => {
      await p.goto('/app/settings');
      await expect(visibleTestId(p, 'account-header')).toBeVisible();
      // The privacy link: on web it is the site's own /privacy (spec §7.6), with or without EXPO_PUBLIC_ADMIN_URL.
      await expect(p.getByText(ar.settings.privacy, { exact: true }).filter({ visible: true })).toBeVisible();
    },
  },
  {
    name: 'deletion-sheet',
    tabs: true,
    open: async (p) => {
      await p.goto('/app/settings');
      await p.getByText(ar.settings.requestDeletion, { exact: true }).filter({ visible: true }).click();
      const title = p.getByRole('heading', { name: ar.settings.deleteTitle }).filter({ visible: true });
      await expect(title).toBeInViewport();
      // The sheet slides up; measure it where it rests.
      await expect.poll(() => title.evaluate((el) => el.getBoundingClientRect().top), { timeout: 3000 }).toBeLessThan(844);
      await p.waitForTimeout(400);
    },
  },
];

/** An element's exact text, its CSS direction, and whether its first character is drawn left of its last (LTR order). */
async function textLayout(locator: Locator) {
  return locator.evaluate((el) => {
    const text = el.textContent ?? '';
    const node = Array.from(el.childNodes).find((n) => n.nodeType === Node.TEXT_NODE) ?? el.firstChild;
    const rectAt = (i: number) => {
      const range = document.createRange();
      range.setStart(node!, i);
      range.setEnd(node!, i + 1);
      return range.getBoundingClientRect();
    };
    const len = node?.textContent?.length ?? 0;
    return {
      text,
      direction: getComputedStyle(el).direction,
      firstLeftOfLast: len > 1 && rectAt(0).left < rectAt(len - 1).left,
    };
  });
}

/** Text fields (iOS zooms the page when one under 16 px takes focus); checkboxes, radios and switches do not count. */
async function smallTextFields(page: Page) {
  return page.evaluate(() => {
    const notText = ['checkbox', 'radio', 'hidden', 'range', 'button', 'submit', 'reset', 'image', 'file', 'color'];
    return Array.from(document.querySelectorAll('input, textarea, select'))
      .filter((el) => !(el instanceof HTMLInputElement) || !notText.includes(el.type))
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => ({
        field: el.getAttribute('aria-label') ?? el.getAttribute('name') ?? el.tagName.toLowerCase(),
        fontSize: parseFloat(getComputedStyle(el).fontSize),
      }))
      .filter((f) => f.fontSize < 16);
  });
}

/** Controls a double tap could zoom on: they must say `touch-action: manipulation` (no double-tap zoom, no delay). */
async function controlsWithoutManipulation(page: Page) {
  return page.evaluate(() => {
    const selector =
      'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="tab"], [role="radio"], [role="checkbox"], [role="switch"], [tabindex="0"]';
    return Array.from(document.querySelectorAll(selector))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
      })
      .filter((el) => !/manipulation|none/.test(getComputedStyle(el).touchAction))
      .map((el) => `<${el.tagName.toLowerCase()} role=${el.getAttribute('role') ?? '-'}> ${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)} (${getComputedStyle(el).touchAction})`);
  });
}

/** The five tab-bar items: links named after the tabs (History's own «أسبوعي» range tab is not a link). */
async function tabBoxes(page: Page) {
  return page.evaluate((names) => {
    return Array.from(document.querySelectorAll('a[role="tab"]'))
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => ({ el, name: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim() }))
      .filter(({ name }) => names.includes(name))
      .map(({ el, name }) => {
        const r = el.getBoundingClientRect();
        return { name, x: r.x, x2: r.x + r.width, top: r.top, bottom: r.bottom };
      });
  }, Object.values(ar.tabs) as string[]);
}

/** The page itself never pans sideways, bounces or zooms its text: html/body styles of the brief §A.4. */
async function rootStyles(page: Page) {
  return page.evaluate(() =>
    [document.documentElement, document.body].map((el) => {
      const s = getComputedStyle(el);
      return { el: el.tagName.toLowerCase(), overflowX: s.overflowX, overscrollX: s.overscrollBehaviorX, overscrollY: s.overscrollBehaviorY };
    }),
  );
}

test.describe('phone fit: every screen at every phone width (PWA §A.4)', () => {
  for (const viewport of PHONES) {
    for (const screen of PHONE_SCREENS) {
      test(`${screen.name} at ${viewport.width}×${viewport.height}`, async ({ page }) => {
        const errors = trackErrors(page);
        await page.setViewportSize(viewport);
        await screen.open(page);
        // Soft: one run lists every problem of the screen, not only the first.
        const widths = await page.evaluate(() => ({
          doc: document.documentElement.scrollWidth,
          body: document.body.scrollWidth,
          inner: window.innerWidth,
        }));
        expect.soft(widths.doc, 'document scrollWidth').toBeLessThanOrEqual(widths.inner);
        expect.soft(widths.body, 'body scrollWidth').toBeLessThanOrEqual(widths.inner);
        await test.step('no element outside the viewport', async () => {
          await expectNoHorizontalOverflow(page).catch((e: Error) => expect.soft(e.message).toBe(''));
        });
        expect.soft(await smallTextFields(page), 'text fields under 16 px (iOS zooms in on focus)').toEqual([]);
        expect.soft(await controlsWithoutManipulation(page), 'controls without touch-action: manipulation').toEqual([]);
        if (screen.tabs) {
          const tabs = await tabBoxes(page);
          expect.soft(tabs, 'five visible tabs').toHaveLength(5);
          for (const t of tabs) {
            expect.soft(t.x, `${t.name} starts on screen`).toBeGreaterThanOrEqual(0);
            expect.soft(t.x2, `${t.name} ends on screen`).toBeLessThanOrEqual(viewport.width);
            expect.soft(t.bottom, `${t.name} bottom edge`).toBeLessThanOrEqual(viewport.height);
          }
        }
        expect(errors).toEqual([]);
      });
    }
  }
});

test('html and body never pan sideways or bounce (PWA §A.4)', async ({ page }) => {
  await page.goto('/app/today');
  await expect(visibleTestId(page, 'date-header-title')).toBeVisible();
  for (const s of await rootStyles(page)) {
    expect(s.overflowX, `${s.el} overflow-x`).toBe('hidden');
    // none, not contain: the web app has no in-app pull-to-refresh, and a browser reload mid-edit helps nobody.
    expect(s.overscrollX, `${s.el} overscroll-behavior-x`).toBe('none');
    expect(s.overscrollY, `${s.el} overscroll-behavior-y`).toBe('none');
  }
});

/** iPhone 12–15 safe areas with the content under the status bar (the strictest case: top and bottom both inset). */
const NOTCH = { top: 47, bottom: 34 } as const;

async function emulateSafeArea(page: Page, insets: { top: number; bottom: number }) {
  const cdp = await page.context().newCDPSession(page);
  // why: Emulation.setSafeAreaInsetsOverride (Chromium 13x+) is newer than Playwright's protocol typings.
  await (cdp.send as (method: string, params: object) => Promise<unknown>)('Emulation.setSafeAreaInsetsOverride', {
    // eslint-disable-next-line no-restricted-syntax -- why: the protocol's field names (physical screen edges)
    insets: { top: insets.top, bottom: insets.bottom, left: 0, right: 0 },
  });
}

test.describe('safe areas in standalone mode (PWA §A.4)', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  for (const screen of PHONE_SCREENS) {
    test(`${screen.name}: every control clears the status bar and the home indicator`, async ({ page }) => {
      const errors = trackErrors(page);
      await emulateSafeArea(page, NOTCH);
      await screen.open(page);
      const outside = await page.evaluate(({ top, bottom }) => {
        const selector =
          'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="tab"], [role="radio"], [role="checkbox"], [role="switch"], h1, [role="heading"]';
        const vh = window.innerHeight;
        // Only what is on screen at rest (the scroll content below the fold is reached by scrolling).
        return Array.from(document.querySelectorAll(selector))
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh && getComputedStyle(el).visibility !== 'hidden';
          })
          .filter((el) => {
            const r = el.getBoundingClientRect();
            // Scroll content can be under a bar when the student can scroll it clear: below the fold while the list goes
            // on, or above once it has been scrolled down. Anything pinned (headers, bars, sheets) must be clear.
            let scroller = el.parentElement;
            while (scroller && !(/(auto|scroll)/.test(getComputedStyle(scroller).overflowY) && scroller.scrollHeight > scroller.clientHeight)) {
              scroller = scroller.parentElement;
            }
            const underTop = r.top < top - 1 && !(scroller && scroller.scrollTop > 0);
            const underBottom =
              r.bottom > vh - bottom + 1 && !(scroller && scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1);
            return underTop || underBottom;
          })
          .map((el) => {
            const r = el.getBoundingClientRect();
            return `<${el.tagName.toLowerCase()} role=${el.getAttribute('role') ?? '-'}> ${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)} [${Math.round(r.top)}, ${Math.round(r.bottom)}]`;
          });
      }, NOTCH);
      expect.soft(outside, `controls under the status bar (< ${NOTCH.top}) or the home indicator (> ${844 - NOTCH.bottom})`).toEqual([]);
      if (screen.tabs) {
        // The bar itself reaches the bottom edge (its surface under the home indicator), its tabs end above it.
        const bar = await page.evaluate((names) => {
          const tabs = Array.from(document.querySelectorAll('a[role="tab"]')).filter(
            (el) => el.getClientRects().length > 0 && names.includes((el.getAttribute('aria-label') ?? el.textContent ?? '').trim()),
          );
          let row = tabs[0]?.parentElement ?? null;
          while (row && row.querySelectorAll('a[role="tab"]').length < tabs.length) row = row.parentElement;
          let box = row;
          while (box && box.getBoundingClientRect().bottom < window.innerHeight - 1) box = box.parentElement;
          return {
            rowTop: row?.getBoundingClientRect().top ?? -1,
            barTop: box?.getBoundingClientRect().top ?? -1,
            barBottom: box?.getBoundingClientRect().bottom ?? -1,
            tabsBottom: Math.max(...tabs.map((t) => t.getBoundingClientRect().bottom)),
          };
        }, Object.values(ar.tabs) as string[]);
        expect(bar.barBottom, 'tab bar reaches the bottom edge').toBe(844);
        expect(Math.abs(bar.barTop - bar.rowTop), 'that box is the tab bar, not the screen').toBeLessThanOrEqual(1);
        expect(bar.tabsBottom, 'tabs end above the home indicator').toBeLessThanOrEqual(844 - NOTCH.bottom);
      }
      // The installed app on a 390×844 iPhone: status-bar band on top, home-indicator band below.
      await page.screenshot({ path: path.join(SCREENSHOTS, 'pwa', `${screen.name}-${scheme()}.png`) });
      // Measuring the insets after hydration re-renders the screens; that must not cost a hydration error.
      expect(errors).toEqual([]);
    });
  }
});

// PWA review (fix round 1, Minors #1–#2): each inset is applied exactly once. A past day/week sits under the stack header,
// which already clears the status bar; its pinned SaveBar clears the home indicator, and the list ends above the SaveBar.
test.describe('safe areas: each inset applied once (PWA review fix round 1)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  /** Where the screen's scrolling content starts, with the given insets emulated. */
  async function contentTop(page: Page, url: string, scrollId: string, insets: { top: number; bottom: number }, settle?: number) {
    await emulateSafeArea(page, insets);
    await page.goto(url);
    const scroll = visibleTestId(page, scrollId);
    await expect(scroll).toBeVisible();
    // The provider measures the insets after hydration; wait for the layout to take them.
    if (settle !== undefined) await expect.poll(async () => (await rectOf(scroll)).top).toBe(settle);
    return (await rectOf(scroll)).top;
  }

  for (const [name, url, scrollId] of [
    ['log-day', '/app/log/daily/2026-11-25', 'today-scroll'],
    ['log-week', '/app/log/weekly/2026-11-22', 'weekly-scroll'],
    ['today', '/app/today', 'today-scroll'],
    ['weekly', '/app/weekly', 'weekly-scroll'],
  ] as const) {
    test(`${name}: the content moves down by the top inset once, not twice`, async ({ page, context }) => {
      const flat = await contentTop(await context.newPage(), url, scrollId, { top: 0, bottom: 0 });
      // 47 lower than without insets: the header (or the screen) pads it; 94 would be the header and the screen both.
      await contentTop(page, url, scrollId, NOTCH, flat + NOTCH.top);
    });
  }

  for (const [name, url, scrollId] of [
    ['log-day', '/app/log/daily/2026-11-25', 'today-scroll'],
    ['log-week', '/app/log/weekly/2026-11-22', 'weekly-scroll'],
  ] as const) {
    test(`${name}: the pinned SaveBar takes the bottom inset, the end of the list does not take it again`, async ({ page }) => {
      await contentTop(page, url, scrollId, NOTCH);
      const bar = visibleTestId(page, 'save-bar');
      await expect.poll(() => bar.evaluate((el) => getComputedStyle(el).paddingBottom)).toBe(`${12 + NOTCH.bottom}px`);
      const listEnd = await visibleTestId(page, scrollId).evaluate((el) => getComputedStyle(el.firstElementChild!).paddingBottom);
      expect(listEnd).toBe('32px');
      // The bar's buttons end above the home indicator, and the bar's surface reaches the bottom edge.
      expect((await rectOf(bar)).bottom).toBe(844);
    });
  }

  test('a read-only past day has no SaveBar: the end of its list clears the home indicator itself', async ({ page }) => {
    await contentTop(page, '/app/log/daily/2026-11-23', 'today-scroll', NOTCH);
    await expect(visibleTestId(page, 'save-bar')).toHaveCount(0);
    await expect
      .poll(() => visibleTestId(page, 'today-scroll').evaluate((el) => getComputedStyle(el.firstElementChild!).paddingBottom))
      .toBe(`${32 + NOTCH.bottom}px`);
  });
});

/** A PNG's pixel size from its IHDR chunk (bytes 16–23). */
function pngSize(png: Buffer): { width: number; height: number; colorType: number } {
  expect(png.subarray(1, 4).toString('latin1'), 'PNG signature').toBe('PNG');
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20), colorType: png[25] ?? -1 };
}

test.describe('installable (PWA §A.1–2, one-site spec §7.5)', () => {
  // The site has one manifest, at the root, served by the dashboard (apps/admin/app/manifest.ts; its content is the admin
  // e2e's). The student export links it and ships none of its own.
  test('the head links the root manifest, and the student web has no manifest of its own', async ({ page, request }) => {
    await page.goto('/app/__preview/login');
    expect(await page.locator('link[rel="manifest"]').getAttribute('href')).toBe('/manifest.webmanifest');
    // Not a file of the export: Caddy's catch-all answers with the app's index page, never a manifest.
    expect((await request.get('/app/manifest.webmanifest')).headers()['content-type'] ?? '').not.toContain('manifest');
  });

  // The root manifest's maskable icon (the dashboard serves /icons/; e2e/serve-student-web.mjs serves its public/ too).
  test('the maskable icon keeps the mark inside the 80% safe circle, on the brand green', async ({ page }) => {
    const src = '/icons/maskable-512.png';
    await page.goto('/app/__preview/login');
    const result = await page.evaluate(async ({ src, brand }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
      const [br, bg, bb] = [1, 3, 5].map((i) => parseInt(brand.slice(i, i + 2), 16));
      const r0 = 0.4 * width;
      let outsideMark = 0;
      let insideMark = 0;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const i = (y * width + x) * 4;
          const isBrand = Math.abs(data[i]! - br!) <= 3 && Math.abs(data[i + 1]! - bg!) <= 3 && Math.abs(data[i + 2]! - bb!) <= 3;
          const inCircle = Math.hypot(x + 0.5 - width / 2, y + 0.5 - height / 2) <= r0;
          if (!isBrand && !inCircle) outsideMark += 1;
          if (!isBrand && inCircle) insideMark += 1;
        }
      }
      return { outsideMark, insideMark, total: width * height };
    }, { src, brand: tokens.color['bg/brand'].light.hex });
    expect(result.outsideMark, 'mark pixels outside the safe circle').toBe(0);
    expect(result.insideMark / result.total, 'the mark is there').toBeGreaterThan(0.05);
  });

  for (const route of ['/app/__preview/login', '/app/today', '/app/log/daily/2026-11-25']) {
    test(`${route}: head tags for the home screen (iOS and Android), zoom left free`, async ({ page, request }) => {
      await page.goto(route);
      const head = await page.evaluate(() => {
        const meta = (name: string) => Array.from(document.querySelectorAll(`meta[name="${name}"]`)).map((m) => ({ content: m.getAttribute('content'), media: m.getAttribute('media') }));
        return {
          viewport: meta('viewport'),
          themeColor: meta('theme-color'),
          appleCapable: meta('apple-mobile-web-app-capable'),
          capable: meta('mobile-web-app-capable'),
          appleTitle: meta('apple-mobile-web-app-title'),
          statusBar: meta('apple-mobile-web-app-status-bar-style'),
          manifest: Array.from(document.querySelectorAll('link[rel="manifest"]')).map((l) => l.getAttribute('href')),
          touchIcon: Array.from(document.querySelectorAll('link[rel="apple-touch-icon"]')).map((l) => ({ href: l.getAttribute('href'), sizes: l.getAttribute('sizes') })),
        };
      });
      expect(head.viewport).toHaveLength(1);
      const viewport = head.viewport[0]!.content ?? '';
      expect(viewport).toContain('width=device-width');
      expect(viewport).toContain('initial-scale=1');
      expect(viewport).toContain('viewport-fit=cover');
      // Accessibility: the reader may always pinch-zoom.
      expect(viewport).not.toMatch(/maximum-scale|user-scalable/);
      // The bar over the app takes the canvas colour of the scheme, as the native app's status bar does.
      expect(head.themeColor).toEqual([
        { content: tokens.color['bg/canvas'].light.hex, media: '(prefers-color-scheme: light)' },
        { content: tokens.color['bg/canvas'].dark.hex, media: '(prefers-color-scheme: dark)' },
      ]);
      expect(head.appleCapable).toEqual([{ content: 'yes', media: null }]);
      expect(head.capable).toEqual([{ content: 'yes', media: null }]);
      expect(head.appleTitle).toEqual([{ content: ar.app.name, media: null }]);
      expect(head.statusBar).toEqual([{ content: 'default', media: null }]);
      expect(head.manifest).toEqual(['/manifest.webmanifest']);
      // At the root, served by the dashboard.
      expect(head.touchIcon).toEqual([{ href: '/icons/apple-touch-icon.png', sizes: '180x180' }]);
      const icon = await request.get(head.touchIcon[0]!.href!);
      expect(icon.status()).toBe(200);
      const size = pngSize(await icon.body());
      expect(size).toEqual({ width: 180, height: 180, colorType: 2 });
      // The page CSS keeps text at its size when the phone rotates (no -webkit text inflation).
      const html = await (await request.get(route)).text();
      expect(html).toMatch(/-webkit-text-size-adjust:\s*100%/);
      expect(html).not.toMatch(/100vh/);
    });
  }
});

test.describe('service worker and offline (PWA §A.3, one-site spec §7.5)', () => {
  test('registers /app/sw.js for /app/ after load, stamped with the build, and controls the page', async ({ page }) => {
    await page.goto('/app/today');
    await expect(visibleTestId(page, 'date-header-title')).toBeVisible();
    const reg = await page.evaluate(async () => {
      const r = await navigator.serviceWorker.ready;
      return { scope: r.scope, script: r.active?.scriptURL ?? '' };
    });
    expect(new URL(reg.scope).pathname).toBe('/app/');
    expect(new URL(reg.script).pathname + new URL(reg.script).search).toBe('/app/sw.js');
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
    // The export was stamped (scripts/stamp-sw.mjs): its cache is named after the whole build, not "unstamped".
    await expect.poll(() => page.evaluate(() => caches.keys())).toEqual([expect.stringMatching(/^awrad-[0-9a-f]{16}$/)]);
    // The same build registers the same version from any page (no reinstall per route).
    await page.goto('/app/log/daily/2026-11-25');
    await expect(visibleTestId(page, 'date-header-title')).toBeVisible();
    await page.waitForLoadState('load');
    const again = await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL ?? '');
    expect(again).toBe(reg.script);
  });

  test('offline after one online visit: a navigation shows the Arabic fallback page, which fits the phone', async ({ page, context }) => {
    await page.goto('/app/today');
    await expect(visibleTestId(page, 'date-header-title')).toBeVisible();
    await page.evaluate(async () => navigator.serviceWorker.ready);
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
    await context.setOffline(true);
    await page.goto('/app/weekly');
    await expect(page.getByRole('heading', { name: ar.pwa.offlineTitle })).toBeVisible();
    await expect(page.getByText(ar.pwa.offlineBody)).toBeVisible();
    // Its icon comes from the worker's cache, precached at /app/icons/icon-192.png.
    await expect.poll(() => page.locator('img').evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBe(192);
    await expect(page.getByRole('button', { name: ar.common.retry })).toBeVisible();
    expect(await page.evaluate(() => [document.documentElement.lang, document.documentElement.dir])).toEqual(['ar', 'rtl']);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: path.join(SCREENSHOTS, 'pwa', `offline-${scheme()}.png`) });
    // Back online: the page opens by itself.
    await context.setOffline(false);
    await expect(visibleTestId(page, 'week-title')).toBeVisible({ timeout: 10_000 });
  });

  test('caches only the build’s hashed files, fonts, icons and the fallback under /app — no pages, no data, no /app/log', async ({ page }) => {
    await page.goto('/app/today');
    await expect(visibleTestId(page, 'date-header-title')).toBeVisible();
    await page.evaluate(async () => navigator.serviceWorker.ready);
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
    await page.goto('/app/log/daily/2026-11-25');
    await expect(visibleTestId(page, 'date-header-title')).toBeVisible();
    await page.goto('/app/history');
    await expect(visibleTestId(page, 'history-row-2026-11-25')).toBeVisible();
    const cached = await page.evaluate(async () => {
      const out: string[] = [];
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const req of await cache.keys()) out.push(`${name} ${new URL(req.url).pathname}`);
      }
      return out;
    });
    expect(cached.length).toBeGreaterThan(0);
    const names = new Set(cached.map((c) => c.split(' ')[0]));
    expect(names.size, 'one cache, named after this build').toBe(1);
    for (const entry of cached) {
      const p = entry.split(' ')[1]!;
      expect(p, entry).toMatch(/^\/app\/(_expo\/static\/|assets\/.+\.[0-9a-f]{32}(@\dx)?\.\w+$|icons\/|offline\.html$)/);
      expect(p).not.toContain('/app/log/');
    }
  });
});
