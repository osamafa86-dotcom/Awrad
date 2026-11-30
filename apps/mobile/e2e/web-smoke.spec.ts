import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import path from 'node:path';

import { formatDayMonth } from '../src/lib/format';
import { ar } from '../src/messages/ar';
import { PREVIEW_EMAIL, PREVIEW_SUPPORT_OPEN, PREVIEW_WEEK_REVIEW, previewGroup, previewProfile } from '../src/preview/fixtures';

// Task 2.8 web smoke test, against the preview export (PREVIEW-2: fake data client, fixed "today"
// 2026-11-26, student «أحمد محمد» with a 12-day streak). Screenshots go to e2e/screenshots (git-ignored,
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
    await page.goto('/__preview/login');
    await expect(page.getByRole('heading', { name: ar.auth.loginTitle }).filter({ visible: true })).toBeVisible();
    await expect(page.getByText(ar.app.name, { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(page.getByText(ar.app.tagline, { exact: true }).filter({ visible: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.dir)).toBe('rtl');
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('ar');
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: path.join(SCREENSHOTS, `login-${test.info().project.name.replace('mobile-', '')}.png`), fullPage: true });
    expect(errors).toEqual([]);
  });
});

for (const screen of SCREENS) {
  test(`${screen.name} (${screen.frame}) renders the fixture data without errors or overflow`, async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto(`/__preview/${screen.name}`);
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
    await page.goto('/__preview/today');
    await expectNotClipped(page, 'date-header-title');
    await expectNoHorizontalOverflow(page);
  });

  test('weekly: week title is not clipped', async ({ page }) => {
    await page.goto('/__preview/weekly');
    await expect(visibleTestId(page, 'week-title')).toHaveText(WEEK_TITLE);
    await expectNotClipped(page, 'week-title');
    await expectNoHorizontalOverflow(page);
  });

  test('summary: stat cards fit the width (no sideways scroll)', async ({ page }) => {
    await page.goto('/__preview/summary');
    await expect(page.getByText(ar.summary.stats.currentStreak, { exact: true }).filter({ visible: true })).toBeVisible();
    for (const card of ['stat-days', 'stat-completion', 'stat-attendance']) await expectNotClipped(page, card);
    await expectNoHorizontalOverflow(page);
  });
});

test.describe('accessibility (axe)', () => {
  for (const route of ['/__preview/login', '/__preview/today']) {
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
      await page.goto('/today');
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
  await page.goto('/__preview/settings');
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
  await page.goto('/__preview/today');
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
  await page.goto('/__preview/today');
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
  await page.goto('/today');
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
    await page.goto('/__preview/today');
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
    await page.goto('/__preview/today');
    await expect(visibleTestId(page, 'today-scroll')).toBeVisible();
    await expect(visibleTestId(page, 'today-scroll').getByTestId('save-bar')).toHaveCount(1);
  });
});

// QA-15 / QA-28 / QA-31: a past day loads straight from its URL without a hydration error, the back link says
// «رجوع», and today's streak is not shown on it.
test('a past day opened by URL hydrates cleanly; back is «رجوع»; no current streak (QA-15, QA-28, QA-31)', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/history');
  await expect(visibleTestId(page, 'history-row-2026-11-25')).toBeVisible();
  await visibleTestId(page, 'history-row-2026-11-25').click();
  await expect(page.getByRole('button', { name: ar.history.back, exact: true }).or(page.getByRole('link', { name: ar.history.back, exact: true })).first()).toBeVisible();
  await expect(page.getByLabel(ar.today.streak(12), { exact: true })).toHaveCount(0);

  await page.goto('/log/daily/2026-11-25');
  await expect(visibleTestId(page, 'date-header-title')).toBeVisible();
  await page.goto('/log/weekly/2026-11-15');
  await expect(visibleTestId(page, 'week-title')).toBeVisible();
  expect(errors.filter((e) => /418|hydrat/i.test(e))).toEqual([]);
});

// Review M5 (QA-20): a log page had two h1 — the header bar's title and the big date / week header.
test('a log page opened by URL has exactly one h1 (QA-20)', async ({ page }) => {
  for (const [url, testId] of [
    ['/log/daily/2026-11-25', 'date-header-title'],
    ['/log/weekly/2026-11-15', 'week-title'],
  ] as const) {
    await page.goto(url);
    await expect(visibleTestId(page, testId)).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 }).filter({ visible: true })).toHaveCount(1);
    await expect(visibleTestId(page, testId)).toHaveAttribute('aria-level', '2');
  }
});

// ───────────────────────── Owner decisions (2026-11-30) ─────────────────────────

// OQ-3: under the support field, the student sees what became of the request (never the staff's note).
test('support request status: sent on this week, seen on a past week opened by URL (OQ-3)', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/__preview/weekly');
  await expect(page.getByLabel(ar.weekly.supportLabel, { exact: true }).filter({ visible: true })).toHaveValue(
    PREVIEW_SUPPORT_OPEN,
  );
  await expect(visibleTestId(page, 'support-status')).toHaveText(ar.weekly.supportStatus.open);
  await expectNoHorizontalOverflow(page);
  await page.goto('/log/weekly/2026-11-15');
  await expect(visibleTestId(page, 'week-title')).toBeVisible();
  await expect(visibleTestId(page, 'support-status')).toHaveText(ar.weekly.supportStatus.handled);
  expect(errors).toEqual([]);
});

// OQ-4: who is signed in, at the top of Settings; every line whole at the smallest phone width.
test.describe('settings account header (OQ-4)', () => {
  test.use({ viewport: { width: 320, height: 568 } });
  test('name, group and email at the top, wrapped, never clipped', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/__preview/settings');
    const header = visibleTestId(page, 'account-header');
    await expect(header).toBeVisible();
    await expect(visibleTestId(page, 'account-name')).toHaveText(previewProfile.full_name);
    await expect(visibleTestId(page, 'account-group')).toHaveText(previewGroup.name);
    await expect(visibleTestId(page, 'account-email')).toContainText(PREVIEW_EMAIL);
    // Review N1: a 51-character address wraps inside the card instead of running out of it (its start was cut off).
    const card = await rectOf(header);
    const email = await rectOf(visibleTestId(page, 'account-email'));
    expect(email.x, 'email starts inside the card').toBeGreaterThanOrEqual(card.x);
    expect(email.x2, 'email ends inside the card').toBeLessThanOrEqual(card.x2);
    expect(email.height, 'the long email takes more than one line').toBeGreaterThan(30);
    for (const id of ['account-name', 'account-group', 'account-email']) {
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
});
