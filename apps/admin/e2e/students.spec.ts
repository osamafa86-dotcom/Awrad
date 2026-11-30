import { addDays, PASSWORD_ALPHABET, todayIn } from '@awrad/domain';
import { expect, test, type Locator, type Page } from '@playwright/test';

import { ar } from '../src/messages/ar';

import { authFile, hasStack } from './helpers';
import { createFixtureAccount, groupIdOf, passwordGrant, removeAccounts, serviceClient } from './seed';
import { E2E_PASSWORD, OTHER_GROUP_NAME, TEST_GROUP_NAME, TEST_TIMEZONE, TEST_USERS } from './users';

// ───────────── Tier (a): signed out — runs everywhere ─────────────

test.describe('students, signed out', () => {
  test('/students redirects to the login page with next=/students', async ({ page }) => {
    await page.goto('/students');
    await expect(page).toHaveURL(/\/login\?next=%2Fstudents$/);
  });
});

// ───────────── Tier (b): signed in — needs a Supabase stack ─────────────

const n = ar.students.newAccount;
const c = ar.students.credentials;
/** A generated student password as the dialog shows it: two groups of four from PASSWORD_ALPHABET. */
const STUDENT_PASSWORD = new RegExp(`^[${PASSWORD_ALPHABET}]{4}-[${PASSWORD_ALPHABET}]{4}$`);
/** A generated staff password: three groups of four. */
const STAFF_PASSWORD = new RegExp(`^[${PASSWORD_ALPHABET}]{4}(-[${PASSWORD_ALPHABET}]{4}){2}$`);

/**
 * Checks something about a generated password without printing it. A failed expect prints its operands into the log
 * and the HTML report, and this repository is public (Global Constraints: no password in test snapshots): only a
 * boolean and the description reach them. Never hand the password, or text that holds it, to expect() itself.
 */
function expectQuietly(holds: boolean, what: string): void {
  expect(holds, what).toBe(true);
}

/** A username no run has used: `e2e.<tag>.<time><project initial>` (well under 30 characters). */
function freshUsername(tag: string): string {
  return `e2e.${tag}.${Date.now().toString(36)}${test.info().project.name[0]}`;
}

/**
 * A 390×844 picture for the report (mobile project only): the brief's screenshots come from CI's HTML report. The
 * credentials dialog's password is masked (a solid box): the report is a public artifact.
 */
async function phoneShot(page: Page, name: string, fullPage = false): Promise<void> {
  if (test.info().project.name !== 'mobile') return;
  // animations: 'disabled' ends the dialogs' fade-in first, so a picture never catches one half drawn.
  const body = await page.screenshot({
    fullPage,
    animations: 'disabled',
    mask: [page.getByTestId('credentials-password')],
  });
  await test.info().attach(name, { body, contentType: 'image/png' });
}

/** The id at the end of a student page URL. */
function idFromUrl(url: string): string {
  return url.split('/').pop()!.split('?')[0]!;
}

/**
 * Types the name, lets the username be suggested from it, then types `username` over the suggestion. The suggestion
 * lands when the name field loses focus: filling the username straight away would race it (the suggestion re-renders
 * between Playwright's select-all and its typing, and the typed text is appended).
 */
async function fillNameAndUsername(page: Page, fullName: string, username: string) {
  await page.getByLabel(n.fullName, { exact: true }).fill(fullName);
  const usernameField = page.getByLabel(n.username, { exact: true });
  await expect(usernameField).toHaveAttribute('dir', 'ltr');
  await usernameField.click();
  await expect(usernameField).not.toHaveValue('');
  await usernameField.fill(username);
  await expect(usernameField).toHaveValue(username);
}

/** Fills «حساب جديد» for a student and submits it; returns the credentials dialog. */
async function createStudent(page: Page, fullName: string, username: string, shot = false) {
  await fillNameAndUsername(page, fullName, username);
  const group = page.getByRole('combobox', { name: n.group });
  if ((await group.textContent())?.trim() !== TEST_GROUP_NAME) {
    await group.click();
    await page.getByRole('option', { name: TEST_GROUP_NAME }).click();
  }
  if (shot) await phoneShot(page, 'new-account-form', true);
  await page.getByRole('button', { name: n.submit }).click();
  const dialog = page.getByRole('dialog', { name: c.createdTitle });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  return dialog;
}

/** The password the credentials dialog shows (the only time it is shown). */
async function shownPassword(dialog: Locator): Promise<string> {
  return ((await dialog.getByTestId('credentials-password').textContent()) ?? '').trim();
}

test.describe('students, signed in', () => {
  test.skip(!hasStack, 'needs a Supabase stack');

  /** Accounts this run created, by id and by every username they had; removed afterwards. */
  const createdIds: string[] = [];
  const usernames: string[] = [];

  test.afterAll(async () => {
    const db = serviceClient();
    if (db) await removeAccounts(db, createdIds, usernames);
  });

  test.describe('as the admin', () => {
    test.use({ storageState: authFile('admin') });

    test('the admin creates a student: the password shows once, copies, and signs in', async ({ page, context }) => {
      const username = freshUsername('new');
      const fullName = `طالب جديد ${username}`;
      usernames.push(username);

      await page.goto('/students');
      await page.getByRole('link', { name: ar.students.newAccountButton }).click();
      await expect(page).toHaveURL(/\/students\/new$/);
      await expect(page.getByRole('combobox', { name: n.role })).toHaveText(ar.students.roles.student);
      await expect(page.locator('input[type="email"]')).toHaveCount(0);

      const dialog = await createStudent(page, fullName, username, true);
      await expect(dialog.getByText(username, { exact: true })).toHaveAttribute('dir', 'ltr');
      // Not toContainText on the dialog: a failure would print its whole text, the password with it.
      await expect(dialog.getByText(c.once)).toBeVisible();
      const password = await shownPassword(dialog);
      expectQuietly(STUDENT_PASSWORD.test(password), 'the shown password is two groups of four from the alphabet');
      await phoneShot(page, 'credentials-dialog');

      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await dialog.getByRole('button', { name: c.copyPassword }).click();
      await expect(dialog.getByRole('status')).toHaveText(c.copiedPassword);
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      expectQuietly(copied === password, '«نسخ كلمة المرور» copies exactly the shown password');
      await dialog.getByRole('button', { name: c.copyMessageStudent }).click();
      const message = await page.evaluate(() => navigator.clipboard.readText());
      expectQuietly(message.includes(`اسم المستخدم: ${username}`), 'the message names the username');
      expectQuietly(message.includes(`كلمة المرور: ${password}`), 'the message carries the shown password');

      // The student signs in with exactly what the dialog showed.
      expect((await passwordGrant(username, password)).ok).toBe(true);

      await dialog.getByRole('button', { name: c.close }).click();
      await expect(page).toHaveURL(/\/students\/[0-9a-f-]{36}$/);
      createdIds.push(idFromUrl(page.url()));
      await expect(page.getByRole('heading', { level: 1, name: fullName })).toBeVisible();
      await expect(page.getByTestId('student-username')).toHaveText(username);
      await expect(page.getByTestId('credentials-password')).toHaveCount(0);

      await page.goto('/students');
      const row = page.getByRole('row', { name: new RegExp(fullName) });
      await expect(row.getByText(username, { exact: true })).toBeVisible();
      await expect(row.getByText(TEST_GROUP_NAME, { exact: true })).toBeVisible();
      await expect(row.getByText(ar.students.status.active, { exact: true })).toBeVisible();
    });

    test('a taken username is a field error, and no account is added', async ({ page }) => {
      const db = serviceClient()!;
      const profiles = async () => (await db.from('profiles').select('id', { count: 'exact', head: true })).count;
      const before = await profiles();

      await page.goto('/students/new');
      await fillNameAndUsername(page, `مكرّر ${freshUsername('dup')}`, TEST_USERS.p1.username);
      await page.getByRole('combobox', { name: n.group }).click();
      await page.getByRole('option', { name: TEST_GROUP_NAME }).click();
      await page.getByRole('button', { name: n.submit }).click();

      // Inside main: Next's route announcer is an alert too.
      await expect(page.getByRole('main').getByRole('alert')).toHaveText(ar.students.errors.USERNAME_TAKEN);
      await expect(page.getByLabel(n.username, { exact: true })).toHaveAttribute('aria-invalid', 'true');
      // What was chosen stays for the next try (the form is not reset after an attempt).
      await expect(page.getByRole('combobox', { name: n.group })).toHaveText(TEST_GROUP_NAME);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(await profiles()).toBe(before);
      // manage-user refuses before it writes: no invitation is left pending for that address either.
      const pending = await db
        .from('invitations')
        .select('id', { count: 'exact', head: true })
        .eq('email', TEST_USERS.p1.email)
        .is('accepted_at', null);
      expect(pending.count).toBe(0);
    });

    test('renaming a student: the new username signs in, the old one no longer does', async ({ page }) => {
      const db = serviceClient()!;
      const oldName = freshUsername('ren');
      const newName = `${oldName}x`;
      usernames.push(oldName, newName);
      const id = await createFixtureAccount(db, {
        username: oldName,
        fullName: `طالب يُعاد تسميته ${oldName}`,
        role: 'student',
        groupId: await groupIdOf(db, TEST_GROUP_NAME),
      });
      createdIds.push(id);

      await page.goto(`/students/${id}`);
      await expect(page.getByTestId('student-username')).toHaveText(oldName);
      await page.getByRole('button', { name: ar.students.rename.button }).click();
      const dialog = page.getByRole('dialog', { name: ar.students.rename.title });
      const field = dialog.getByLabel(ar.students.rename.label);
      await expect(field).toHaveValue(oldName);
      await field.fill(newName.toUpperCase());
      await dialog.getByRole('button', { name: ar.students.rename.save }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId('student-username')).toHaveText(newName);

      expect((await passwordGrant(newName, E2E_PASSWORD)).ok).toBe(true);
      expect((await passwordGrant(oldName, E2E_PASSWORD)).ok).toBe(false);
    });

    test.describe('the lock line', () => {
      // The line reads the viewer's clock: this browser's zone is pinned so the expected HH:MM is known.
      test.use({ timezoneId: TEST_TIMEZONE });

      test('after 10 wrong sign-ins the student page shows the lock; a reset lifts it', async ({ page }) => {
        const db = serviceClient()!;
        const username = freshUsername('lock');
        usernames.push(username);
        const id = await createFixtureAccount(db, {
          username,
          fullName: `طالب مقفل ${username}`,
          role: 'student',
          groupId: await groupIdOf(db, TEST_GROUP_NAME),
        });
        createdIds.push(id);

        if (test.info().project.name === 'desktop') {
          // Through GoTrue and its hook, as a guesser would.
          for (let i = 0; i < 10; i += 1) expect((await passwordGrant(username, 'wrong-pass-2026')).ok).toBe(false);
        } else {
          // The phone run checks the same line at 390 px; the hook itself is proved by the desktop run (and auth.spec),
          // so here the lock is written directly and the run's shared token bucket is spared ten grants.
          const until = new Date(Date.now() + 15 * 60_000).toISOString();
          const locked = await db.from('login_failures').upsert({ user_id: id, failures: 0, locked_until: until });
          if (locked.error) throw locked.error;
        }
        const row = await db.from('login_failures').select('locked_until').eq('user_id', id).single();
        if (row.error) throw row.error;
        const lockedUntil = row.data.locked_until as string;
        expect(new Date(lockedUntil).getTime()).toBeGreaterThan(Date.now());
        const clock = new Intl.DateTimeFormat('en-GB', {
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
          timeZone: TEST_TIMEZONE,
        }).format(new Date(lockedUntil));

        await page.goto(`/students/${id}`);
        await expect(page.getByRole('main').getByRole('status')).toHaveText(ar.students.lockedUntil(clock));
        await phoneShot(page, 'student-page-locked');

        await page.getByRole('button', { name: ar.students.reset.button }).click();
        await page.getByRole('button', { name: ar.students.reset.confirm }).click();
        const shown = page.getByRole('dialog', { name: c.resetTitle });
        await expect(shown).toBeVisible({ timeout: 20_000 });
        expectQuietly(STUDENT_PASSWORD.test(await shownPassword(shown)), 'the new password is a student password');
        await shown.getByRole('button', { name: c.close }).click();

        await expect(page.getByText(/الدخول مقفل مؤقتًا/)).toHaveCount(0);
        const after = await db.from('login_failures').select('user_id').eq('user_id', id);
        expect(after.data).toEqual([]);
      });
    });

    test('typing a name or a username in the search field filters the list', async ({ page }) => {
      await page.goto('/students');
      await expect(page.getByRole('link', { name: TEST_USERS.sup1.fullName })).toBeVisible();
      const search = page.getByRole('searchbox', { name: ar.students.searchLabel });
      await search.fill(TEST_USERS.p1.fullName);
      await expect(page.getByRole('link', { name: TEST_USERS.p1.fullName })).toBeVisible();
      await expect(page.getByRole('link', { name: TEST_USERS.sup1.fullName })).toHaveCount(0);
      await search.fill(TEST_USERS.sup1.username.toUpperCase());
      await expect(page.getByRole('link', { name: TEST_USERS.sup1.fullName })).toBeVisible();
      await expect(page.getByRole('link', { name: TEST_USERS.p1.fullName })).toHaveCount(0);
    });

    // Final review I3: the list is the way to a person's page, and spec §7.3 has another admin reset the sheikh there.
    test('the admin sees every admin in the list, marked «مدير», and opens their pages; no reset on their own', async ({
      page,
    }) => {
      const username = freshUsername('adm');
      const fullName = `مدير جديد ${username}`;
      usernames.push(username);

      await page.goto('/students/new');
      await page.getByRole('combobox', { name: n.role }).click();
      await page.getByRole('option', { name: ar.students.roles.admin, exact: true }).click();
      await expect(page.getByRole('combobox', { name: n.group })).toHaveCount(0);
      await fillNameAndUsername(page, fullName, username);
      await page.getByRole('button', { name: n.submit }).click();
      const dialog = page.getByRole('dialog', { name: c.createdTitle });
      await expect(dialog).toBeVisible({ timeout: 20_000 });
      expectQuietly(STAFF_PASSWORD.test(await shownPassword(dialog)), 'a staff password is three groups of four');
      await dialog.getByRole('button', { name: c.close }).click();
      await expect(page).toHaveURL(/\/students\/[0-9a-f-]{36}$/);
      createdIds.push(idFromUrl(page.url()));

      // Both admins are listed, untracked as they are, each marked with the role.
      await page.goto('/students');
      const created = page.getByRole('row', { name: new RegExp(fullName) });
      await expect(created.getByText(ar.students.roles.admin, { exact: true })).toBeVisible();
      const self = page.getByRole('row', { name: new RegExp(TEST_USERS.admin.fullName) });
      await expect(self.getByText(ar.students.roles.admin, { exact: true })).toBeVisible();
      const student = page.getByRole('row', { name: new RegExp(TEST_USERS.p1.fullName) });
      await expect(student.getByText(ar.students.roles.student, { exact: true })).toHaveCount(0);
      await phoneShot(page, 'students-with-staff', true);

      // The other admin's page, from the list: the account tools are there.
      await created.getByRole('link', { name: fullName }).click();
      await expect(page.getByRole('heading', { level: 1, name: fullName })).toBeVisible();
      await expect(page.getByRole('button', { name: ar.students.reset.button })).toBeVisible();
      await expect(page.getByRole('button', { name: ar.students.rename.button })).toBeVisible();

      // Their own page, from the list: no reset (their password changes on «حسابي», with the current one).
      await page.goto('/students');
      await page.getByRole('link', { name: TEST_USERS.admin.fullName, exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: TEST_USERS.admin.fullName })).toBeVisible();
      await expect(page.getByTestId('student-username')).toHaveText(TEST_USERS.admin.username);
      await expect(page.getByRole('button', { name: ar.students.reset.button })).toHaveCount(0);
    });
  });

  test.describe('as a supervisor', () => {
    test.use({ storageState: authFile('sup1') });

    test('sup1 creates a student in their group; the group list has no other group', async ({ page }) => {
      const db = serviceClient()!;
      const username = freshUsername('sup');
      const fullName = `طالب المشرف ${username}`;
      usernames.push(username);

      await page.goto('/students');
      await expect(page.getByRole('link', { name: TEST_USERS.p1.fullName })).toBeVisible();
      await page.getByRole('link', { name: ar.students.newAccountButton }).click();
      await expect(page).toHaveURL(/\/students\/new$/);
      await expect(page.getByRole('combobox', { name: n.role })).toHaveCount(0);

      const group = page.getByRole('combobox', { name: n.group });
      await group.click();
      await expect(page.getByRole('option', { name: TEST_GROUP_NAME })).toBeVisible();
      await expect(page.getByRole('option', { name: OTHER_GROUP_NAME })).toHaveCount(0);
      await page.keyboard.press('Escape');

      const dialog = await createStudent(page, fullName, username);
      expectQuietly(STUDENT_PASSWORD.test(await shownPassword(dialog)), 'the shown password is a student password');
      await dialog.getByRole('button', { name: c.close }).click();
      await expect(page).toHaveURL(/\/students\/[0-9a-f-]{36}$/);
      const id = idFromUrl(page.url());
      createdIds.push(id);

      const profile = await db.from('profiles').select('role, group_id').eq('id', id).single();
      expect(profile.data).toEqual({ role: 'student', group_id: await groupIdOf(db, TEST_GROUP_NAME) });
    });

    test('sup1 resets a student of their group; not the other group’s, not even by calling manage-user', async ({
      page,
    }) => {
      const db = serviceClient()!;
      const username = freshUsername('rst');
      usernames.push(username);
      const id = await createFixtureAccount(db, {
        username,
        fullName: `طالب لإعادة التعيين ${username}`,
        role: 'student',
        groupId: await groupIdOf(db, TEST_GROUP_NAME),
      });
      createdIds.push(id);

      await page.goto(`/students/${id}`);
      await expect(page.getByTestId('student-username')).toHaveText(username);
      await page.getByRole('button', { name: ar.students.reset.button }).click();
      await page.getByRole('button', { name: ar.students.reset.confirm }).click();
      const shown = page.getByRole('dialog', { name: c.resetTitle });
      await expect(shown).toBeVisible({ timeout: 20_000 });
      const password = await shownPassword(shown);
      expectQuietly(STUDENT_PASSWORD.test(password), 'the new password is a student password');
      await shown.getByRole('button', { name: c.close }).click();

      expect((await passwordGrant(username, E2E_PASSWORD)).ok).toBe(false);
      expect((await passwordGrant(username, password)).ok).toBe(true);

      // The other group's student: their page is «not found» to sup1, with no account tools on it.
      const p2 = await db.from('profiles').select('id').eq('username', TEST_USERS.p2.username).single();
      if (p2.error) throw p2.error;
      await page.goto(`/students/${p2.data.id}`);
      await expect(page.getByText(ar.students.detail.notFound)).toBeVisible();
      await expect(page.getByRole('button', { name: ar.students.reset.button })).toHaveCount(0);
      // sup1's own page (a supervisor, not a student): no reset or rename either.
      await page.goto('/students');
      await page.getByRole('link', { name: TEST_USERS.sup1.fullName, exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: TEST_USERS.sup1.fullName })).toBeVisible();
      await expect(page.getByRole('button', { name: ar.students.reset.button })).toHaveCount(0);
      await expect(page.getByRole('button', { name: ar.students.rename.button })).toHaveCount(0);

      // And the server says no on its own: manage-user called directly with sup1's token.
      const sup1 = await passwordGrant(TEST_USERS.sup1.username, E2E_PASSWORD);
      if (!sup1.ok) throw new Error(`sup1 could not sign in (${sup1.status})`);
      const res = await fetch(`${process.env.E2E_SUPABASE_URL}/functions/v1/manage-user`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sup1.accessToken}`,
          apikey: process.env.E2E_SUPABASE_ANON_KEY ?? '',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'reset_password', user_id: p2.data.id }),
      });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ code: 'FORBIDDEN' });
      // p2 still signs in with their own password.
      expect((await passwordGrant(TEST_USERS.p2.username, E2E_PASSWORD)).ok).toBe(true);
    });

    // Final review admin M-1: RLS is DB-tested, but these pages rely on it alone, so the boundary is asserted here
    // too — the other group's people are absent from the list, their page is «not found», and an export has none.
    test('sup1 cannot see the other group: not in the list, no page by URL, none in an export', async ({ page }) => {
      const db = serviceClient()!;
      const p2 = await db.auth.admin.listUsers({ perPage: 1000 });
      if (p2.error) throw p2.error;
      const p2Id = p2.data.users.find((user) => user.email === TEST_USERS.p2.email)?.id;
      expect(p2Id).toBeTruthy();

      await page.goto('/students');
      await expect(page.getByRole('link', { name: TEST_USERS.p1.fullName })).toBeVisible();
      await expect(page.getByRole('link', { name: TEST_USERS.p2.fullName })).toHaveCount(0);
      await expect(page.getByRole('link', { name: TEST_USERS.sup2.fullName })).toHaveCount(0);
      await expect(page.getByText(OTHER_GROUP_NAME, { exact: true })).toHaveCount(0);

      await page.goto(`/students/${p2Id}`);
      await expect(page.getByText(ar.students.detail.notFound)).toBeVisible();
      await expect(page.getByRole('heading', { level: 1, name: TEST_USERS.p2.fullName })).toHaveCount(0);

      const today = todayIn(TEST_TIMEZONE);
      const res = await page.request.get(`/api/export?kind=daily&from=${addDays(today, -9)}&to=${today}`);
      expect(res.status()).toBe(200);
      const csv = await res.text();
      expect(csv).toContain(TEST_USERS.p1.fullName);
      expect(csv).not.toContain(TEST_USERS.p2.fullName);
      expect(csv).not.toContain(OTHER_GROUP_NAME);
    });
  });
});
