import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { ar } from '../src/messages/ar';

// PWA brief §A.3: a new deploy never leaves a student on the old build, whatever it changed. PRODUCTION exports (no
// preview code, an unreachable Supabase URL: signed out), each stamped by scripts/stamp-sw.mjs, are served in turn from
// one origin the way Caddy serves them (deploy/vps/awrad.caddy.tmpl: the file, then .html, then index.html; the /log
// rewrite). Three kinds of deploy:
//   A → B  the entry bundle differs (an inlined value read by route code);
//   A → C  only the shared bundle __common-*.js differs (review Important #1: same entry, same CSS, same route chunks);
//   A → D  only the offline page differs.
// C and D are made here from A, each as the export step would write it (see sharedOnlyDeploy), and stamped again.
// C used to be a third export with another value read by shared code only, but Metro writes identical inputs in one of
// two module orders (and ids), so about every other run every chunk of it, the entry too, had other bytes and another
// name than A's: «same entry bundle» failed at random (final wave (c)).
// Runs when the two exports are given (CI's mobile-web job builds them; see .github/workflows/ci.yml):
//   PWA_UPDATE_A=<dir> PWA_UPDATE_B=<dir> pnpm --filter mobile exec playwright test pwa-update
const A = process.env.PWA_UPDATE_A;
const B = process.env.PWA_UPDATE_B;
test.skip(!A || !B, 'needs two production exports: PWA_UPDATE_A and PWA_UPDATE_B');
// One switchable server per worker: the tests of a file run one after the other.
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

/** A static server whose root can be swapped (a deploy), with Caddy's lookup order and no-cache HTML and sw.js. */
function caddyLike() {
  const state = { root: '' };
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    if (/^\/log\/(daily|weekly)\/[^/]+$/.test(p)) p = '/log/[period]/[date].html';
    for (const c of [p, `${p}.html`, path.posix.join(p, 'index.html'), '/index.html']) {
      const file = path.join(state.root, c);
      if (file.startsWith(state.root) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
        const revalidate = type.startsWith('text/html') || c === '/sw.js';
        res.writeHead(200, { 'Content-Type': type, ...(revalidate ? { 'Cache-Control': 'no-cache' } : {}) });
        fs.createReadStream(file).pipe(res);
        return;
      }
    }
    res.writeHead(404).end();
  });
  return { state, server };
}

const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), 'utf8');
/** The build files a document of the export loads, by kind (each export has its own hashes). */
const fileOf = (dir: string, kind: 'entry' | '__common' | 'css/web') =>
  new RegExp(`/_expo/static/(?:js/web|css)/${kind.replace('css/', '')}-[0-9a-f]+\\.(?:js|css)`).exec(read(dir, 'index.html'))![0];
/** The version stamped into the export's worker. */
const versionOf = (dir: string) => /^var VERSION = '([0-9a-f]{16})';/m.exec(read(dir, 'sw.js'))![1]!;
/** Every file of an export, as sorted paths from its root with forward slashes. */
function filesOf(dir: string, prefix = ''): string[] {
  return fs.readdirSync(path.join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? filesOf(dir, rel) : [rel];
  }).sort();
}
/** What the worker caches, as stamp-sw.mjs counts it: the build's files, assets, icons and the offline page. */
const cachedOf = (dir: string) => filesOf(dir).filter((f) => /^(_expo\/static|assets|icons)\//.test(f) || f === 'offline.html');
const stamp = (dir: string) => execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'stamp-sw.mjs'), dir]);

/** Set by C's shared bundle only: a page that has it ran C's shared code. */
const SHARED_ONLY_MARK = '__awradSharedOnlyDeploy';

/**
 * C: `from` after a deploy that changes only shared code, written as Metro and the export step write one (compared on
 * two real exports that came out in the same module order): the shared bundle gets other bytes, so another
 * content-hashed name (__common-<md5 of the bytes>.js); every page names the new file; the entry, the route chunks, the
 * stylesheet and the assets stay byte for byte; the worker is stamped again.
 */
function sharedOnlyDeploy(from: string): string {
  const to = fs.mkdtempSync(path.join(os.tmpdir(), 'awrad-pwa-C-'));
  fs.cpSync(from, to, { recursive: true });
  const before = fileOf(from, '__common');
  const code = `${read(from, before)}\n;globalThis.${SHARED_ONLY_MARK} = true;\n`;
  const after = before.replace(/[0-9a-f]+\.js$/, `${createHash('md5').update(code).digest('hex')}.js`);
  fs.rmSync(path.join(to, before));
  fs.writeFileSync(path.join(to, after), code);
  for (const file of filesOf(to).filter((f) => f.endsWith('.html'))) {
    fs.writeFileSync(path.join(to, file), read(to, file).replaceAll(before, after));
  }
  stamp(to);
  return to;
}

let origin = '';
const { state, server } = caddyLike();
test.beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const loginHeading = (page: Page) => page.getByRole('heading', { name: ar.auth.loginTitle });
const scriptsOf = (page: Page) => page.evaluate(() => Array.from(document.scripts, (s) => new URL(s.src || location.href).pathname));

/**
 * Serves `from`, lets its worker take the page, then deploys `to` and reloads once: the page runs `to`'s files at once
 * (navigations are network-first), `to`'s worker takes over without the tab being closed (a controllerchange on that
 * very page), and only `to`'s cache is left.
 */
async function deploy(page: Page, from: string, to: string) {
  expect(versionOf(to), 'the exports are different builds').not.toBe(versionOf(from));
  state.root = from;
  await page.goto(`${origin}/login`);
  await expect(loginHeading(page)).toBeVisible();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? '')).toBe(`${origin}/sw.js`);
  await expect.poll(() => page.evaluate(() => caches.keys())).toEqual([`awrad-${versionOf(from)}`]);

  await page.addInitScript(() => {
    const w = window as unknown as { controllerChanges: number };
    w.controllerChanges = 0;
    navigator.serviceWorker?.addEventListener('controllerchange', () => (w.controllerChanges += 1));
  });
  state.root = to; // web-build swaps the root at once
  await page.reload();
  await expect(loginHeading(page)).toBeVisible();
  expect(await scriptsOf(page)).toEqual(expect.arrayContaining([fileOf(to, 'entry'), fileOf(to, '__common')]));
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { controllerChanges: number }).controllerChanges), { timeout: 15_000 })
    .toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => caches.keys())).toEqual([`awrad-${versionOf(to)}`]);
}

test('the installed app opens on /today and, signed out, lands on the login screen', async ({ page }) => {
  state.root = A!;
  await page.goto(`${origin}/today`);
  await expect(loginHeading(page)).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test('a deploy that changes the entry bundle takes over at the next load', async ({ page }) => {
  expect(fileOf(B!, 'entry')).not.toBe(fileOf(A!, 'entry'));
  await deploy(page, A!, B!);
  // Nothing of A is served any more, even to a fresh tab.
  const fresh = await page.context().newPage();
  await fresh.goto(`${origin}/login`);
  await expect(loginHeading(fresh)).toBeVisible();
  expect(await scriptsOf(fresh)).toContain(fileOf(B!, 'entry'));
});

test('a deploy that changes only shared code (same entry, same CSS) is a new worker too, and the old cache goes', async ({ page }) => {
  const C = sharedOnlyDeploy(A!);
  expect(fileOf(C, 'entry'), 'same entry bundle').toBe(fileOf(A!, 'entry'));
  expect(fileOf(C, 'css/web'), 'same stylesheet').toBe(fileOf(A!, 'css/web'));
  expect(fileOf(C, '__common'), 'another shared bundle').not.toBe(fileOf(A!, '__common'));
  // Of all the worker caches, only the shared bundle changed: the worker's own bytes are what must tell the deploy.
  const [cachedA, cachedC] = [cachedOf(A!), cachedOf(C)];
  expect(cachedA.filter((f) => !cachedC.includes(f))).toEqual([fileOf(A!, '__common').slice(1)]);
  expect(cachedC.filter((f) => !cachedA.includes(f))).toEqual([fileOf(C, '__common').slice(1)]);
  for (const f of cachedA.filter((f) => cachedC.includes(f))) {
    expect(fs.readFileSync(path.join(C, f)).equals(fs.readFileSync(path.join(A!, f))), `${f} is A's`).toBe(true);
  }
  await deploy(page, A!, C);
  expect(await page.evaluate((mark) => (globalThis as Record<string, unknown>)[mark], SHARED_ONLY_MARK)).toBe(true);
});

test('a deploy that changes only the offline page reaches installed phones', async ({ page, context }) => {
  // D = A with another offline text, stamped as the export step stamps every build.
  const D = fs.mkdtempSync(path.join(os.tmpdir(), 'awrad-pwa-D-'));
  fs.cpSync(A!, D, { recursive: true });
  const text = 'نص تجريبي لصفحة عدم الاتصال بعد النشر';
  fs.writeFileSync(path.join(D, 'offline.html'), read(A!, 'offline.html').replace(ar.pwa.offlineBody, text));
  stamp(D);
  await deploy(page, A!, D);
  await context.setOffline(true);
  await page.goto(`${origin}/weekly`);
  await expect(page.getByRole('heading', { name: ar.pwa.offlineTitle })).toBeVisible();
  await expect(page.getByText(text)).toBeVisible();
  await context.setOffline(false);
});
