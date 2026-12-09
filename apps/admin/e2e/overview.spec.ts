import { addDays, PASSWORD_ALPHABET, toHijri, todayIn } from '@awrad/domain';
import { expect, test, type Page } from '@playwright/test';

import { ar } from '../src/messages/ar';

import { authFile, hasStack } from './helpers';
import { createFixtureAccount, groupIdOf, removeAccounts, requestPasswordReset, serviceClient } from './seed';
import { OTHER_GROUP_NAME, TEST_GROUP_NAME, TEST_TIMEZONE, TEST_USERS } from './users';

const t = ar.overview;

// Tier (a) has nothing to add here: auth.spec.ts already checks that `/` signed out goes to /login.

// ───────────── Tier (b): signed in — needs a Supabase stack ─────────────

function grid(page: Page) {
  return page.getByRole('table', { name: t.gridTitle });
}

/** The grid row whose name link is exactly `name`. */
function rowOf(page: Page, name: string) {
  return grid(page)
    .locator('tbody tr')
    .filter({ has: page.getByRole('link', { name, exact: true }) });
}

async function openOverview(page: Page) {
  await page.goto('/');
  await expect(grid(page)).toBeVisible();
}

test.describe('overview, signed in', () => {
  test.skip(!hasStack, 'needs a Supabase stack');

  test.describe('as the admin', () => {
    test.use({ storageState: authFile('admin') });

    test('14 day columns, each dated in Hijri and Gregorian, ending today', async ({ page }) => {
      await openOverview(page);
      await expect(page.getByText(t.periodLabel)).toBeVisible();

      const headers = grid(page).locator('thead th[data-date]');
      await expect(headers).toHaveCount(14);
      const today = todayIn(TEST_TIMEZONE);
      const last = headers.last();
      await expect(last).toHaveAttribute('data-date', today);
      await expect(last).toHaveAttribute('data-today', 'true');
      const [, month, day] = today.split('-').map(Number);
      await expect(last.locator('[data-calendar="hijri"]')).toHaveText(String(toHijri(today).day));
      await expect(last.locator('[data-calendar="gregorian"]')).toContainText(`${day}/${month}`);
      await expect(headers.first()).toHaveAttribute('data-date', addDays(today, -13));
    });

    test('a student silent for three days carries ⚠ and «منقطعون» counts the ⚠ rows', async ({ page }) => {
      await openOverview(page);
      const today = todayIn(TEST_TIMEZONE);

      const p1 = rowOf(page, TEST_USERS.p1.fullName);
      await expect(p1.getByRole('img', { name: t.inactiveMark })).toBeVisible();
      await expect(p1.locator(`[data-date="${addDays(today, -5)}"]`)).toHaveAttribute('data-state', 'achieved');
      await expect(p1.locator(`[data-date="${addDays(today, -6)}"]`)).toHaveAttribute('data-state', 'failed');
      await expect(p1.locator(`[data-date="${addDays(today, -1)}"]`)).toHaveAttribute('data-state', 'missing');

      const p3 = rowOf(page, TEST_USERS.p3.fullName);
      await expect(p3.locator(`[data-date="${addDays(today, -1)}"]`)).toHaveAttribute('data-state', 'achieved');
      await expect(p3.getByRole('img', { name: t.inactiveMark })).toHaveCount(0);

      const flagged = await grid(page).locator('tbody tr[data-inactive="true"]').count();
      expect(flagged).toBeGreaterThan(0);
      const kpi = page.getByRole('group', { name: t.kpis.inactive });
      await expect(kpi.locator('[data-kpi-value]')).toHaveText(String(flagged));
      await expect(kpi).toHaveAttribute('data-variant', 'alert');
    });

    test('a 40+ character name wraps instead of being clipped, and opens the student page', async ({ page }) => {
      await openOverview(page);
      const name = grid(page).getByRole('link', { name: TEST_USERS.p3.fullName, exact: true });
      await expect(name).toBeVisible();
      const box = await name.evaluate((el) => {
        const style = getComputedStyle(el);
        return {
          whiteSpace: style.whiteSpace,
          textOverflow: style.textOverflow,
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
          height: el.getBoundingClientRect().height,
          lineHeight: parseFloat(style.lineHeight),
          text: el.textContent,
        };
      });
      expect(box.whiteSpace).not.toBe('nowrap');
      expect(box.textOverflow).not.toBe('ellipsis');
      expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
      expect(box.text).toBe(TEST_USERS.p3.fullName);
      if (test.info().project.name === 'mobile') {
        // The phone's name column is narrow: the name must take two lines or more, not run on.
        expect(box.height).toBeGreaterThanOrEqual(2 * box.lineHeight);
      }

      await name.click();
      await expect(page).toHaveURL(/\/students\/[0-9a-f-]{36}$/);
      await expect(page.getByRole('heading', { level: 1, name: TEST_USERS.p3.fullName })).toBeVisible();
    });

    test('the group filter lists every group', async ({ page }) => {
      await openOverview(page);
      await page.getByLabel(t.groupFilter).click();
      await expect(page.getByRole('option', { name: TEST_GROUP_NAME })).toBeVisible();
      await expect(page.getByRole('option', { name: OTHER_GROUP_NAME })).toBeVisible();
    });

    // QA-22: the phone grid opens scrolled to today (it used to open on the oldest days); scrolling back to the oldest
    // days keeps the name column in view, and only the grid scrolls sideways, never the page.
    test('on the phone the grid opens at today beside the names, scrolls back inside its box, names stay in view', async ({
      page,
    }) => {
      test.skip(test.info().project.name !== 'mobile', 'phone layout (a20)');
      await openOverview(page);
      const scroller = page.locator('[data-overview-scroll]');
      const sizes = await scroller.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
      expect(sizes.scroll).toBeGreaterThan(sizes.client);
      const pageSideways = () =>
        page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth || window.scrollX !== 0);
      expect(await pageSideways()).toBe(false);

      // Measured before the page scrolls: the stacked KPI cards push the rows below the fold, and the grid must have
      // opened at today all the same (it measures x positions inside its own scroller only).
      const row = rowOf(page, TEST_USERS.p1.fullName);
      const nameCell = row.locator('th');
      const firstDay = row.locator('td [data-date]').first();
      const todayCell = row.locator('td [data-date]').last();
      const area = (await scroller.boundingBox())!;
      const names = (await nameCell.boundingBox())!;
      const openedAt = await scroller.evaluate((el) => el.scrollLeft);
      expect(openedAt).not.toBe(0);
      // Today (the row's last date) is inside the scroller and beside the sticky names (RTL: they are on the right),
      // not under them.
      const today = (await todayCell.boundingBox())!;
      expect(today.x).toBeGreaterThanOrEqual(area.x - 1);
      expect(today.x + today.width).toBeLessThanOrEqual(names.x + 1);
      // The oldest day is off past the names' edge.
      expect((await firstDay.boundingBox())!.x).toBeGreaterThanOrEqual(area.x + area.width - 1);

      // Back to the oldest days: the RTL start, scrollLeft 0.
      await row.scrollIntoViewIfNeeded();
      const moved = await scroller.evaluate((el) => {
        el.scrollLeft = 0;
        return el.scrollLeft;
      });
      expect(moved).toBe(0);

      // The name column stays put and in view…
      const name = (await nameCell.boundingBox())!;
      expect(name.x).toBeGreaterThanOrEqual(area.x - 1);
      expect(name.x + name.width).toBeLessThanOrEqual(area.x + area.width + 1);
      await expect(row.getByRole('link', { name: TEST_USERS.p1.fullName, exact: true })).toBeVisible();
      // …the oldest day sits beside it…
      const oldest = (await firstDay.boundingBox())!;
      expect(oldest.x).toBeGreaterThanOrEqual(area.x - 1);
      expect(oldest.x + oldest.width).toBeLessThanOrEqual(name.x + 1);
      // …today has scrolled out past the end edge (RTL: the left), and the page itself never scrolled sideways.
      expect((await todayCell.boundingBox())!.x + today.width).toBeLessThanOrEqual(area.x + 1);
      expect(await pageSideways()).toBe(false);
    });
  });

  test.describe('as a supervisor', () => {
    test.use({ storageState: authFile('sup1') });

    test.describe('«طلاب لا يستطيعون الدخول»', () => {
      // The reason's moment reads the viewer's clock: this browser's zone is pinned so the expected HH:MM is known.
      test.use({ timezoneId: TEST_TIMEZONE });

      const createdIds: string[] = [];
      const usernames: string[] = [];
      test.afterAll(async () => {
        const db = serviceClient();
        if (db) await removeAccounts(db, createdIds, usernames);
      });

      test('a «نسيت كلمة المرور» request is listed above the grid; a reset from its row takes it off', async ({
        page,
      }) => {
        const db = serviceClient()!;
        const username = `e2e.forgot.${Date.now().toString(36)}${test.info().project.name[0]}`;
        const fullName = `طالب نسي كلمة المرور ${username}`;
        usernames.push(username);
        const id = await createFixtureAccount(db, {
          username,
          fullName,
          role: 'student',
          groupId: await groupIdOf(db, TEST_GROUP_NAME),
        });
        createdIds.push(id);

        await requestPasswordReset(username);
        const request = await db.from('password_reset_requests').select('requested_at').eq('user_id', id).single();
        if (request.error) throw request.error;
        const clock = new Intl.DateTimeFormat('en-GB', {
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
          timeZone: TEST_TIMEZONE,
        }).format(new Date(request.data.requested_at as string));

        await openOverview(page);
        const panel = page.getByRole('region', { name: /^طلاب لا يستطيعون الدخول/ });
        await expect(panel).toBeVisible();
        const row = panel
          .getByRole('listitem')
          .filter({ has: page.getByRole('link', { name: fullName, exact: true }) });
        await expect(row.getByRole('link', { name: fullName, exact: true })).toHaveAttribute('href', `/students/${id}`);
        await expect(row.getByText(username, { exact: true })).toHaveAttribute('dir', 'ltr');
        await expect(row.getByRole('list', { name: t.loginTrouble.reasons })).toHaveText(
          t.loginTrouble.requested(ar.dates.moment.today(clock)),
        );

        await row.getByRole('button', { name: ar.students.reset.button }).click();
        await page.getByRole('button', { name: ar.students.reset.confirm }).click();
        const shown = page.getByRole('dialog', { name: ar.students.credentials.resetTitle });
        await expect(shown).toBeVisible({ timeout: 20_000 });
        // Never hand the password to expect() (it would reach the public report): only whether it has the shape.
        const password = ((await shown.getByTestId('credentials-password').textContent()) ?? '').trim();
        const studentPassword = new RegExp(`^[${PASSWORD_ALPHABET}]{4}-[${PASSWORD_ALPHABET}]{4}$`);
        expect(studentPassword.test(password), 'the new password is a student password').toBe(true);
        await shown.getByRole('button', { name: ar.students.credentials.close }).click();

        // revalidatePath('/') re-rendered the overview: the row is gone, and so is the request.
        await expect(row).toHaveCount(0);
        const after = await db.from('password_reset_requests').select('user_id').eq('user_id', id);
        expect(after.data).toEqual([]);
      });
    });

    test('the group filter offers only the supervised group', async ({ page }) => {
      await openOverview(page);
      await page.getByLabel(t.groupFilter).click();
      await expect(page.getByRole('option')).toHaveText([t.allGroups, TEST_GROUP_NAME]);
      await page.getByRole('option', { name: TEST_GROUP_NAME }).click();
      await expect(page).toHaveURL(/\?group=[0-9a-f-]{36}$/);
      await expect(rowOf(page, TEST_USERS.p1.fullName)).toBeVisible();
    });
  });
});
