import { expect, test, type Page } from '@playwright/test';

import { ar } from '../src/messages/ar';

import { hasStack, signIn } from './helpers';
import { serviceClient } from './seed';
import { E2E_PASSWORD, TEST_USERS } from './users';

const SECTIONS = ['نظرة عامة', 'الطلاب', 'الحضور', 'طلبات الدعم', 'العادات', 'التقارير', 'الإعدادات'];

/** The exact copy for any wrong username or password, a lock included (spec §7.4, the same in both apps). */
const INVALID = 'اسم المستخدم أو كلمة المرور غير صحيحة. إن تكرّر ذلك فتواصل مع مشرفك.';

/** The sign-in error under the form (scoped to <main>: Next's route announcer is an alert too). */
const loginError = (page: Page) => page.getByRole('main').getByRole('alert');

/** The «نسيت كلمة المرور؟» panel under the form, once opened. */
const forgotPanel = (page: Page) => page.getByRole('form', { name: 'نسيت كلمة المرور؟' });

/** What the panel says after a request, whether or not the username exists. */
const FORGOT_SENT = 'وصل طلبك إلى مشرفك، وسيرسل لك كلمة مرور جديدة. إن تأخّر فتواصل معه مباشرة.';

const OVERVIEW = /127\.0\.0\.1:\d+\/$/;

// ───────────── Tier (a): signed out — runs everywhere ─────────────

test.describe('signed out', () => {
  test('the overview redirects to the login page', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/login(\?|$)/);
  });

  test('the document is Arabic with dir=rtl', async ({ page }) => {
    await page.goto('/login');
    await expect(page.locator('html[lang="ar"][dir="rtl"]')).toHaveCount(1);
  });

  test('the login form: brand, an LTR username field, a password field with show/hide, «دخول», no email', async ({ page }) => {
    await page.goto('/login');
    // Scoped to <main>: Next's route announcer (role=alert) can repeat page text after a client navigation.
    const main = page.getByRole('main');
    await expect(main.getByText(ar.app.name, { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
    await expect(main.getByText(ar.app.tagline)).toBeVisible();
    const username = page.getByLabel('اسم المستخدم', { exact: true });
    await expect(username).toBeVisible();
    await expect(username).toHaveAttribute('dir', 'ltr');
    await expect(username).toHaveAttribute('autocomplete', 'username');
    await expect(username).toHaveAttribute('autocapitalize', 'none');
    const password = page.getByLabel('كلمة المرور', { exact: true });
    await expect(password).toHaveAttribute('type', 'password');
    await expect(password).toHaveAttribute('autocomplete', 'current-password');
    await password.fill('secret-pass');
    // A toggle button: constant label «إظهار», constant name; aria-pressed says whether the password shows.
    const toggle = page.getByRole('button', { name: 'إظهار كلمة المرور' });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(toggle).toHaveText('إظهار');
    await toggle.click();
    await expect(password).toHaveAttribute('type', 'text');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle).toHaveText('إظهار');
    await toggle.click();
    await expect(password).toHaveAttribute('type', 'password');
    await expect(page.getByRole('button', { name: 'دخول', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'نسيت كلمة المرور؟' })).toHaveAttribute('aria-expanded', 'false');
    await expect(main.getByText(/مدير اللوحة/)).toHaveCount(0);
    await expect(main.getByText(/البريد/)).toHaveCount(0);
    await expect(page.locator('input[type="email"]')).toHaveCount(0);
  });

  test('a username that cannot exist shows the one sign-in message, and the typed username stays', async ({ page }) => {
    // Refused before any request (Arabic letters are never a username), so this runs without a stack too.
    await signIn(page, 'أنس', 'secret-pass');
    await expect(loginError(page)).toHaveText(INVALID);
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByLabel('اسم المستخدم', { exact: true })).toHaveValue('أنس');
  });

  test('«نسيت كلمة المرور؟» opens a panel with the typed username; one that cannot exist is refused before any request', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByLabel('اسم المستخدم', { exact: true }).fill('أنس');
    await page.getByRole('button', { name: 'نسيت كلمة المرور؟' }).click();
    const panel = forgotPanel(page);
    const field = panel.getByLabel('اسم المستخدم', { exact: true });
    await expect(field).toHaveValue('أنس');
    await expect(field).toHaveAttribute('dir', 'ltr');
    await panel.getByRole('button', { name: 'أرسل الطلب إلى مشرفي' }).click();
    await expect(panel.getByRole('alert')).toHaveText(ar.auth.forgot.errors.INVALID);
    await expect(panel.getByRole('status')).toHaveText('');
  });

  test('/verify is gone: the email-code page now asks for sign-in like any other page', async ({ page }) => {
    await page.goto('/verify');
    await expect(page).toHaveURL(/\/login\?next=%2Fverify$/);
  });

  test('the token fonts resolve to the loaded Markazi Text and IBM Plex Sans Arabic', async ({ page }) => {
    await page.goto('/login');
    const fonts = await page.evaluate(async () => {
      await document.fonts.ready;
      const style = getComputedStyle(document.documentElement);
      const first = (stack: string) => stack.split(',')[0]?.trim().replace(/^['"]|['"]$/g, '') ?? '';
      const ui = style.getPropertyValue('--font-ui');
      const display = style.getPropertyValue('--font-display');
      const loaded = (family: string) =>
        [...document.fonts].some((face) => face.family.replace(/^['"]|['"]$/g, '') === family && face.status === 'loaded');
      return { ui, display, uiLoaded: loaded(first(ui)), displayLoaded: loaded(first(display)) };
    });
    expect(fonts.ui).toContain('IBM Plex');
    expect(fonts.display).toContain('Markazi');
    // The first family in each stack is the self-hosted next/font face, and it has actually loaded.
    expect(fonts.uiLoaded).toBe(true);
    expect(fonts.displayLoaded).toBe(true);
  });

  test('the theme follows the system colour scheme (D20)', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/login');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });

  test('/unauthorized redirects to the login page', async ({ page }) => {
    await page.goto('/unauthorized');
    await expect(page).toHaveURL(/\/login\?next=%2Funauthorized$/);
  });

  // Final review admin M-3: no site may frame the dashboard (clickjacking of one-click actions).
  test('responses forbid framing and sniffing and do not name the framework', async ({ page }) => {
    const response = await page.goto('/login');
    const headers = response!.headers();
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-powered-by']).toBeUndefined();
  });
});

// ───────────── Tier (b): signed in — needs a Supabase stack ─────────────

/** On the phone the sidebar lives in a drawer: it is hidden until the header button opens it. */
async function openSidebar(page: Page) {
  if (test.info().project.name === 'mobile') {
    await expect(page.getByRole('navigation', { name: 'أقسام اللوحة' })).toBeHidden();
    await page.getByRole('button', { name: 'فتح القائمة' }).click();
  }
  const nav = page.getByRole('navigation', { name: 'أقسام اللوحة' });
  await expect(nav).toBeVisible();
  return nav;
}

test.describe('signed in', () => {
  test.skip(!hasStack, 'needs a Supabase stack');

  test('a wrong password and an unknown username both show the one message (no username is revealed)', async ({ page }) => {
    await signIn(page, TEST_USERS.p1.username, 'not-the-password');
    await expect(loginError(page)).toHaveText(INVALID);
    await expect(page).toHaveURL(/\/login$/);
    await signIn(page, 'e2e.nobody', 'not-the-password');
    await expect(loginError(page)).toHaveText(INVALID);
  });

  test('«نسيت كلمة المرور؟»: a seeded student and an unknown username read the same, and only the student gets a request', async ({
    page,
  }) => {
    // Server state, not layout: once, in the desktop project.
    test.skip(test.info().project.name !== 'desktop', 'server behaviour: once, in the desktop project');
    const db = serviceClient()!;
    const id = await userIdOf(TEST_USERS.p1.email);
    const requests = async () => {
      const rows = await db.from('password_reset_requests').select('user_id, request_count').eq('user_id', id);
      if (rows.error) throw rows.error;
      return rows.data;
    };
    const close = async () => {
      const closed = await db.from('password_reset_requests').delete().eq('user_id', id);
      if (closed.error) throw closed.error;
    };
    await close();
    try {
      await page.goto('/login');
      await page.getByRole('button', { name: 'نسيت كلمة المرور؟' }).click();
      const panel = forgotPanel(page);
      const field = panel.getByLabel('اسم المستخدم', { exact: true });
      // Typed as a phone would: a capital and spaces.
      await field.fill(` ${TEST_USERS.p1.username.toUpperCase()} `);
      await panel.getByRole('button', { name: 'أرسل الطلب إلى مشرفي' }).click();
      await expect(panel.getByRole('status')).toHaveText(FORGOT_SENT);
      await expect(panel.getByRole('alert')).toHaveCount(0);
      expect(await requests()).toEqual([{ user_id: id, request_count: 1 }]);

      await field.fill('e2e.nobody.here');
      await expect(panel.getByRole('status')).toHaveText('');
      await panel.getByRole('button', { name: 'أرسل الطلب إلى مشرفي' }).click();
      await expect(panel.getByRole('status')).toHaveText(FORGOT_SENT);
      await expect(panel.getByRole('alert')).toHaveCount(0);
      // Asked again within ten minutes: still the one request, counted once.
      await field.fill(TEST_USERS.p1.username);
      await panel.getByRole('button', { name: 'أرسل الطلب إلى مشرفي' }).click();
      await expect(panel.getByRole('status')).toHaveText(FORGOT_SENT);
      expect(await requests()).toEqual([{ user_id: id, request_count: 1 }]);
    } finally {
      // The overview of the specs after this one must not show p1 in «طلاب لا يستطيعون الدخول».
      await close();
    }
  });

  test('a username typed with capitals, spaces and Arabic-Indic digits, and a pasted password, sign in', async ({ page }) => {
    // Review focus 1 and 2: «  E2E.Sup١ » is e2e.sup1; a password pasted from a chat brings spaces around it (an input
    // drops a pasted newline itself, so spaces are what reaches the form).
    await signIn(page, '  E2E.Sup١ ', ` ${E2E_PASSWORD} `);
    await expect(page).toHaveURL(OVERVIEW);
  });

  // Where each role lands after signing in, the student app's own pages included, is proven on the one site itself
  // (e2e/one-site.spec.ts): Next alone here has no /app to land on, and a stand-in page would prove nothing about it.

  test('an admin sees the sidebar with the seven sections', async ({ page }) => {
    await signIn(page, TEST_USERS.admin.username, E2E_PASSWORD);
    await expect(page).toHaveURL(OVERVIEW);
    const nav = await openSidebar(page);
    await expect(nav.getByRole('link')).toHaveText(SECTIONS);
    await expect(nav.getByRole('link', { name: 'نظرة عامة' })).toHaveAttribute('aria-current', 'page');
  });

  test('signing in goes where the user was headed (next)', async ({ page }) => {
    await page.goto('/reports');
    await expect(page).toHaveURL(/\/login\?next=%2Freports$/);
    await page.getByLabel('اسم المستخدم', { exact: true }).fill(TEST_USERS.admin.username);
    await page.getByLabel('كلمة المرور', { exact: true }).fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'دخول', exact: true }).click();
    await expect(page).toHaveURL(/\/reports$/);
  });

  // Final review admin M-2 and I-4.
  test('an unknown URL shows the Arabic not-found page; the shared session cookie is not HttpOnly (spec §7.2) and is SameSite=Lax', async ({
    page,
  }) => {
    await signIn(page, TEST_USERS.admin.username, E2E_PASSWORD);
    await expect(page).toHaveURL(OVERVIEW);
    const session = (await page.context().cookies()).filter((cookie) => cookie.name.startsWith('sb-awrad-session'));
    expect(session.length).toBeGreaterThan(0);
    for (const cookie of session) {
      expect(cookie.httpOnly).toBe(false);
      expect(cookie.sameSite).toBe('Lax');
    }
    await page.goto('/no-such-page');
    await expect(page.getByRole('heading', { level: 1, name: ar.boundaries.notFoundTitle })).toBeVisible();
    await expect(page.getByRole('link', { name: ar.boundaries.backHome })).toHaveAttribute('href', '/');
  });

  test('a supervisor signs in, lands on the overview and does not see habits or settings', async ({ page }) => {
    await signIn(page, TEST_USERS.sup1.username, E2E_PASSWORD);
    await expect(page).toHaveURL(OVERVIEW);
    const nav = await openSidebar(page);
    await expect(nav.getByRole('link')).toHaveText(['نظرة عامة', 'الطلاب', 'الحضور', 'طلبات الدعم', 'التقارير']);
    await expect(nav.getByRole('link', { name: 'العادات' })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'الإعدادات' })).toHaveCount(0);
  });

  test('«حسابي»: a supervisor changes their password; the new one signs in and the old one no longer does', async ({
    page,
  }) => {
    const db = serviceClient()!;
    const user = TEST_USERS.account;
    const id = await userIdOf(user.email);
    // This account is auth.spec's own: start from the known password (a previous run, or the other project, changed it).
    const reset = await db.auth.admin.updateUserById(id, { password: E2E_PASSWORD });
    if (reset.error) throw reset.error;

    await signIn(page, user.username, E2E_PASSWORD);
    await expect(page).toHaveURL(OVERVIEW);
    await openSidebar(page);
    await page.getByRole('link', { name: 'حسابي' }).click();
    await expect(page).toHaveURL(/\/account$/);
    await expect(page.getByRole('heading', { level: 1, name: 'حسابي' })).toBeVisible();
    await expect(page.getByTestId('account-username')).toHaveText(user.username);
    const form = page.getByRole('main');
    await expect(form.getByText(user.fullName, { exact: true })).toBeVisible();

    const t = ar.account.password;
    // Staff choose at least 10 characters: 9 is refused with the exact copy.
    await form.getByLabel(t.current, { exact: true }).fill(E2E_PASSWORD);
    await form.getByLabel(t.next, { exact: true }).fill('123456789');
    await form.getByLabel(t.confirm, { exact: true }).fill('123456789');
    await form.getByRole('button', { name: t.save }).click();
    await expect(form.getByRole('alert')).toHaveText('كلمة المرور الجديدة قصيرة: اكتب 10 أحرف على الأقل.');

    const fresh = `e2e-new-${Date.now()}`;
    await form.getByLabel(t.next, { exact: true }).fill(fresh);
    await form.getByLabel(t.confirm, { exact: true }).fill(fresh);
    await form.getByRole('button', { name: t.save }).click();
    await expect(form.getByRole('status')).toHaveText(t.saved, { timeout: 20_000 });
    await expect(form.getByLabel(t.current, { exact: true })).toHaveValue('');

    // The next sign-in: the old password is now wrong, the new one works.
    await page.context().clearCookies();
    await signIn(page, user.username, E2E_PASSWORD);
    await expect(loginError(page)).toHaveText(INVALID);
    await signIn(page, user.username, fresh);
    await expect(page).toHaveURL(OVERVIEW);
  });

  test('ten wrong passwords lock the account: the right one then reads as wrong, until the lock ends', async ({ page }) => {
    // The lock is server state, not layout: once, in the desktop project, so the run asks GoTrue for fewer grants.
    test.skip(test.info().project.name !== 'desktop', 'server behaviour: once, in the desktop project');
    const db = serviceClient()!;
    const user = TEST_USERS.locked;
    const id = await userIdOf(user.email);
    // A previous run leaves it locked: start with nothing counted.
    const cleared = await db.from('login_failures').delete().eq('user_id', id);
    if (cleared.error) throw cleared.error;

    for (let attempt = 1; attempt <= 10; attempt += 1) {
      await signIn(page, user.username, `wrong-pass-${attempt}`);
      await expect(loginError(page)).toHaveText(INVALID);
    }
    const lock = await db.from('login_failures').select('locked_until').eq('user_id', id).single();
    if (lock.error) throw lock.error;
    expect(new Date(lock.data.locked_until as string).getTime()).toBeGreaterThan(Date.now());

    // Locked: the right password gets the very same message.
    await signIn(page, user.username, E2E_PASSWORD);
    await expect(loginError(page)).toHaveText(INVALID);
    await expect(page).toHaveURL(/\/login$/);

    // The 15 minutes are over (moved back here): the right password signs in, and the count is gone.
    const ended = await db
      .from('login_failures')
      .update({ locked_until: new Date(Date.now() - 60_000).toISOString() })
      .eq('user_id', id);
    if (ended.error) throw ended.error;
    await signIn(page, user.username, E2E_PASSWORD);
    await expect(page).toHaveURL(OVERVIEW);
    const after = await db.from('login_failures').select('user_id').eq('user_id', id);
    if (after.error) throw after.error;
    expect(after.data).toEqual([]);
  });
});

/** The auth user id of a seeded account, by its internal address (service role). */
async function userIdOf(email: string): Promise<string> {
  const listed = await serviceClient()!.auth.admin.listUsers({ perPage: 1000 });
  if (listed.error) throw listed.error;
  const id = listed.data.users.find((user) => user.email?.toLowerCase() === email)?.id;
  if (!id) throw new Error(`no seeded user ${email}`);
  return id;
}
