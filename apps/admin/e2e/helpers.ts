import path from 'node:path';

import type { Page } from '@playwright/test';

/** The one site's port (e2e/one-site-server.mjs): the student web at /app, the dashboard everywhere else. */
export const ONE_SITE_PORT = 3200;
/** The old student address's port on the same server; reached as `localhost`, another host with its own cookies. */
export const LEGACY_PORT = 3201;

/** True when the signed-in tier (b) can run: a Supabase stack and its service-role key. */
export const hasStack = Boolean(process.env.E2E_SUPABASE_URL && process.env.E2E_SERVICE_ROLE_KEY);

/**
 * Signs in through the real login form (username + password). It only submits: the caller asserts where it lands
 * (the overview, the student app, or the error under the form).
 */
export async function signIn(page: Page, username: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('اسم المستخدم', { exact: true }).fill(username);
  await page.getByLabel('كلمة المرور', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
}

/** The staff accounts the setup project signs in once per run (auth.setup.ts). */
export type SavedRole = 'admin' | 'sup1' | 'sup2';

/**
 * Where the setup project saves a role's signed-in browser state (git-ignored). Specs load it with
 * `test.use({ storageState: authFile('admin') })` instead of signing in again (Ruling E2E-2).
 */
export function authFile(role: SavedRole): string {
  // why: Playwright runs from the admin app (pnpm --filter admin e2e, and CI's working directory).
  return path.resolve('e2e/.auth', `${role}.json`);
}
