import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

import { ar } from '../src/messages/ar';

// PWA brief §A.3: a new deploy never leaves a student on the old build. Two PRODUCTION exports (no preview code, an
// unreachable Supabase URL: signed out), whose bundles differ, are served in turn from one origin the way Caddy serves
// them (deploy/vps/awrad.caddy.tmpl: the file, then .html, then index.html; the /log rewrite). Runs when both are given:
//   PWA_UPDATE_A=<export dir> PWA_UPDATE_B=<export dir> pnpm --filter mobile exec playwright test pwa-update
// (CI's mobile-web job builds them; see .github/workflows/ci.yml.)
const A = process.env.PWA_UPDATE_A;
const B = process.env.PWA_UPDATE_B;
test.skip(!A || !B, 'needs two production exports: PWA_UPDATE_A and PWA_UPDATE_B');
// One switchable server: the tests run one after the other.
test.describe.configure({ mode: 'serial' });

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
};

/** A static server whose root can be swapped (a deploy), with Caddy's lookup order. */
function caddyLike() {
  const state = { root: A! };
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    if (/^\/log\/(daily|weekly)\/[^/]+$/.test(p)) p = '/log/[period]/[date].html';
    const candidates = [p, `${p}.html`, path.posix.join(p, 'index.html'), '/index.html'];
    for (const c of candidates) {
      const file = path.join(state.root, c);
      if (file.startsWith(state.root) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': type, ...(type.startsWith('text/html') ? { 'Cache-Control': 'no-cache' } : {}) });
        fs.createReadStream(file).pipe(res);
        return;
      }
    }
    res.writeHead(404).end();
  });
  return { state, server };
}

/** The entry bundle a document loads (each export has its own). */
const entryOf = (dir: string) => /\/_expo\/static\/js\/web\/entry-[0-9a-f]+\.js/.exec(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'))![0];

let origin = '';
const { state, server } = caddyLike();
test.beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

test('the installed app opens on /today and, signed out, lands on the login screen', async ({ page }) => {
  state.root = A!;
  await page.goto(`${origin}/today`);
  await expect(page.getByRole('heading', { name: ar.auth.loginTitle })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test('a new deploy takes over at the next load: new worker, new bundle, old caches gone', async ({ page }) => {
  expect(entryOf(A!), 'the two exports differ').not.toBe(entryOf(B!));
  state.root = A!;
  await page.goto(`${origin}/login`);
  await expect(page.getByRole('heading', { name: ar.auth.loginTitle })).toBeVisible();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? '')).toMatch(/\/sw\.js\?v=/);
  const before = await page.evaluate(() => navigator.serviceWorker.controller!.scriptURL);
  const cachesBefore = await page.evaluate(() => caches.keys());
  expect(cachesBefore).toEqual([`awrad-${new URL(before).searchParams.get('v')}`]);

  // Deploy B (web-build swaps the root at once).
  state.root = B!;
  await page.reload();
  // Network first: the very first load after the deploy already runs B's bundle, under A's worker.
  expect(await page.evaluate(() => Array.from(document.scripts, (s) => s.src).filter((s) => s.includes('/entry-')))).toEqual([
    `${origin}${entryOf(B!)}`,
  ]);
  await expect(page.getByRole('heading', { name: ar.auth.loginTitle })).toBeVisible();
  // B registers its own worker, which activates without waiting for the tab to close and claims it.
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? ''), { timeout: 15_000 }).not.toBe(before);
  const after = await page.evaluate(() => navigator.serviceWorker.controller!.scriptURL);
  expect(after).toMatch(/\/sw\.js\?v=[0-9a-f]{8}$/);
  // A's cache is deleted; only B's remains.
  await expect.poll(() => page.evaluate(() => caches.keys())).toEqual([`awrad-${new URL(after).searchParams.get('v')}`]);
  // Nothing of A is served any more, even from a fresh tab.
  const fresh = await page.context().newPage();
  await fresh.goto(`${origin}/login`);
  await expect(fresh.getByRole('heading', { name: ar.auth.loginTitle })).toBeVisible();
  expect(await fresh.evaluate(() => Array.from(document.scripts, (s) => s.src).filter((s) => s.includes('/entry-')))).toEqual([
    `${origin}${entryOf(B!)}`,
  ]);
});
