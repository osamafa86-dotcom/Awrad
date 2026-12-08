import { defineConfig } from '@playwright/test';

// Admin e2e (Ruling E2E-1). Tier (a) runs everywhere against `next build && next start`: with nothing
// listening at the default Supabase URL every request counts as signed out. Tier (b) (signed-in
// scenarios) needs a Supabase stack: E2E_SUPABASE_URL + E2E_SERVICE_ROLE_KEY, and the app built
// against that stack through NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY (CI job
// `admin-e2e`). E2E_SKIP_BUILD=1 reuses an existing `.next` build.
const PORT = 3100;
const start = `pnpm exec next start -p ${PORT}`;
const command = process.env.E2E_SKIP_BUILD === '1' ? start : `pnpm exec next build && ${start}`;
const DOCS_SPEC = /docs-screenshots\.spec\.ts$/;
const signedInTier = Boolean(process.env.E2E_SUPABASE_URL && process.env.E2E_SERVICE_ROLE_KEY);

// The credentials dialog shows a generated password, and the HTML report is a public artifact (Global Constraints: no
// password in test snapshots). So nothing records the page on its own: no trace (its DOM snapshots cannot be masked),
// no screenshot or video on failure, and no «copy prompt» page snapshot (Playwright writes the page's accessibility
// tree, text included, into error-context.md of a failed test unless this is set; the runner and its workers read it).
// The specs' own screenshots mask the password (students.spec.ts phoneShot), and no assertion prints one.
process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';

export default defineConfig({
  testDir: './e2e',
  // Seeds the tier (b) users; a no-op without a Supabase stack.
  globalSetup: './e2e/seed.ts',
  fullyParallel: true,
  // why: the signed-in specs share one seeded stack and change it (settings, support requests, deleted and
  // re-created accounts, auth.spec's password change and lock), and every password grant of the run draws on
  // GoTrue's one per-IP token bucket; one worker keeps them in a known order.
  workers: signedInTier ? 1 : undefined,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', noCopyPrompt: true }]] : [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    browserName: 'chromium',
    locale: 'ar',
    // Off, on purpose (see above): a trace or a failure screenshot would carry a readable generated password.
    trace: 'off',
    screenshot: 'off',
    video: 'off',
    // Optional local override, e.g. PW_CHROMIUM_EXECUTABLE=/opt/pw-browsers/chromium.
    launchOptions: process.env.PW_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PW_CHROMIUM_EXECUTABLE } : {},
  },
  projects: [
    // Signs admin, sup1 and sup2 in once and saves their sessions to e2e/.auth (Ruling E2E-2); skips without a stack.
    { name: 'setup', testMatch: /auth\.setup\.ts$/ },
    {
      name: 'desktop',
      testIgnore: DOCS_SPEC,
      use: { viewport: { width: 1440, height: 900 } },
      dependencies: ['setup'],
    },
    { name: 'mobile', testIgnore: DOCS_SPEC, use: { viewport: { width: 390, height: 844 } }, dependencies: ['setup'] },
    // Ruling DOC-1: the admin manual's screenshots (.github/workflows/docs-screenshots.yml), light, at 2x.
    {
      name: 'docs',
      testMatch: DOCS_SPEC,
      use: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'light' },
      dependencies: ['setup'],
    },
  ],
  webServer: {
    command,
    url: `http://127.0.0.1:${PORT}/login`,
    env: {
      NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? 'e2e-dummy-anon-key',
      // Only the credentials message links it (deploy: https://$ADMIN_HOST); nothing is served there in e2e.
      NEXT_PUBLIC_STUDENT_APP_URL: process.env.NEXT_PUBLIC_STUDENT_APP_URL ?? 'http://127.0.0.1:8081',
      NEXT_TELEMETRY_DISABLED: '1',
    },
    timeout: 240_000,
    reuseExistingServer: !process.env.CI,
    // The server's own log (e.g. a failed PostgREST read a page only logs) shows up in the test output.
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
