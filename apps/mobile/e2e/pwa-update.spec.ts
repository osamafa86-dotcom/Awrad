import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { ar } from '../src/messages/ar';
import { STUDENT_BASE } from '../src/pwa/assets';
import { studentWebHandler } from './student-web.mjs';

// PWA brief §A.3: a new deploy never leaves a student on the old build, whatever it changed. PRODUCTION exports (no
// preview code, an unreachable Supabase URL: signed out), each stamped by scripts/stamp-sw.mjs, are served in turn from
// one origin under /app, the way Caddy serves them on the one site (e2e/student-web.mjs: the prefix stripped,
// the file, then .html, then index.html, then the export's /index.html; the /app/log rewrite). Three kinds of deploy:
//   A → B  route code differs, so the entry bundle that names its chunk differs too;
//   A → C  only the shared bundle __common-*.js differs (review Important #1: same entry, same CSS, same route chunks);
//   A → D  only the offline page differs.
// B, C and D are made here from A, each as the export step would write it (see routeDeploy, sharedOnlyDeploy), and
// stamped again. C used to be a third export with another value read by shared code only, but Metro writes identical
// inputs in one of two module orders (and ids), so about every other run every chunk of it, the entry too, had other
// bytes and another name than A's: «same entry bundle» failed at random (final wave (c)). B was a second export with
// another EXPO_PUBLIC_ADMIN_URL, read by route code; on the one site the web build reads it nowhere (its links are
// relative, spec §7.6), so the two exports had identical inputs and B's entry differed only every other run.
// Signed out, every page of these exports hands the visitor over to the dashboard's /login (spec §7.3: the one sign-in
// page; see caddyLike), so the app having booted shows as that request, not as a login form of its own.
// Runs when the export is given (CI's mobile-web job builds it; see .github/workflows/ci.yml):
//   PWA_UPDATE_A=<dir> pnpm --filter mobile exec playwright test pwa-update
const A = process.env.PWA_UPDATE_A;
test.skip(!A, 'needs a production export: PWA_UPDATE_A');
// One switchable server per worker: the tests of a file run one after the other.
test.describe.configure({ mode: 'serial' });

/** The dashboard's sign-in page, outside /app; the student app sends a signed-out visitor there. */
const DASHBOARD_LOGIN = '/login';

/**
 * One server whose export can be swapped (a deploy), with Caddy's lookup order and no-cache HTML and sw.js. The
 * dashboard is not here: its /login answers 204 No Content, and a 204 does not navigate (the HTML spec aborts the
 * navigation), so the browser stays on the /app page the worker controls and the checks below run on it. The request
 * itself is what the tests read: the student app booted, found no session and handed over to the one sign-in page.
 */
function caddyLike() {
  const state = { root: '' };
  const student = studentWebHandler(() => state.root);
  const server = http.createServer((req, res) => {
    if (new URL(req.url ?? '/', 'http://localhost').pathname === DASHBOARD_LOGIN) {
      res.writeHead(204).end();
      return;
    }
    student(req, res);
  });
  return { state, server };
}

const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), 'utf8');
/** The build files a document of the export loads, by kind, as URLs under /app (each export has its own hashes). */
const fileOf = (dir: string, kind: 'entry' | '__common' | 'css/web') =>
  new RegExp(`${STUDENT_BASE}/_expo/static/(?:js/web|css)/${kind.replace('css/', '')}-[0-9a-f]+\\.(?:js|css)`).exec(read(dir, 'index.html'))![0];
/** Where a URL under /app sits in the export, from its root. */
const inExport = (url: string) => {
  expect(url.startsWith(`${STUDENT_BASE}/`), url).toBe(true);
  return url.slice(STUDENT_BASE.length + 1);
};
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
/** Set by B's login route chunk only: a page that has it ran B's route code. */
const ROUTE_MARK = '__awradRouteDeploy';

/** `file` (an export path) with `code` as its bytes, under its content-hashed name (<name>-<md5 of the bytes>.js). */
function rehash(dir: string, file: string, code: string): string {
  const next = file.replace(/[0-9a-f]+\.js$/, `${createHash('md5').update(code).digest('hex')}.js`);
  fs.rmSync(path.join(dir, file));
  fs.writeFileSync(path.join(dir, next), code);
  return next;
}
/** Every page of the export names `after` where it named `before`. */
function renamePages(dir: string, before: string, after: string) {
  for (const file of filesOf(dir).filter((f) => f.endsWith('.html'))) {
    fs.writeFileSync(path.join(dir, file), read(dir, file).replaceAll(before, after));
  }
}

/**
 * B: `from` after a deploy that changes route code (the login route's), written as Metro and the export step write
 * one: that route's chunk gets other bytes and so another name; the entry names every route chunk, so it gets other
 * bytes and another name too; every page names the new entry (and the login pages the new chunk); the shared bundle,
 * the other chunks, the stylesheet and the assets stay byte for byte; the worker is stamped again.
 */
function routeDeploy(from: string): string {
  const to = fs.mkdtempSync(path.join(os.tmpdir(), 'awrad-pwa-B-'));
  fs.cpSync(from, to, { recursive: true });
  const entry = inExport(fileOf(from, 'entry'));
  const chunk = /_expo\/static\/js\/web\/login-[0-9a-f]+\.js/.exec(read(from, entry))![0];
  const newChunk = rehash(to, chunk, `${read(from, chunk)}\n;globalThis.${ROUTE_MARK} = true;\n`);
  const newEntry = rehash(to, entry, read(from, entry).replaceAll(chunk, newChunk));
  renamePages(to, `${STUDENT_BASE}/${chunk}`, `${STUDENT_BASE}/${newChunk}`);
  renamePages(to, `${STUDENT_BASE}/${entry}`, `${STUDENT_BASE}/${newEntry}`);
  stamp(to);
  return to;
}

/**
 * C: `from` after a deploy that changes only shared code, written as Metro and the export step write one (compared on
 * two real exports that came out in the same module order): the shared bundle gets other bytes, so another
 * content-hashed name (__common-<md5 of the bytes>.js); every page names the new file; the entry, the route chunks, the
 * stylesheet and the assets stay byte for byte; the worker is stamped again.
 */
function sharedOnlyDeploy(from: string): string {
  const to = fs.mkdtempSync(path.join(os.tmpdir(), 'awrad-pwa-C-'));
  fs.cpSync(from, to, { recursive: true });
  const before = inExport(fileOf(from, '__common'));
  const after = rehash(to, before, `${read(from, before)}\n;globalThis.${SHARED_ONLY_MARK} = true;\n`);
  renamePages(to, `${STUDENT_BASE}/${before}`, `${STUDENT_BASE}/${after}`);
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

/** Resolves with the URL the page hands over to the dashboard's /login with (set it up before the load). */
const handOver = (page: Page) =>
  page.waitForRequest((request) => new URL(request.url()).pathname === DASHBOARD_LOGIN).then((r) => new URL(r.url()));
const scriptsOf = (page: Page) => page.evaluate(() => Array.from(document.scripts, (s) => new URL(s.src || location.href).pathname));

/**
 * Serves `from`, lets its worker take the page, then deploys `to` and reloads once: the page runs `to`'s files at once
 * (navigations are network-first), `to`'s worker takes over without the tab being closed (a controllerchange on that
 * very page), and only `to`'s cache is left.
 */
async function deploy(page: Page, from: string, to: string) {
  expect(versionOf(to), 'the exports are different builds').not.toBe(versionOf(from));
  state.root = from;
  const booted = handOver(page);
  await page.goto(`${origin}/app/login`);
  await booted;
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? '')).toBe(`${origin}/app/sw.js`);
  await expect.poll(() => page.evaluate(() => caches.keys())).toEqual([`awrad-${versionOf(from)}`]);

  await page.addInitScript(() => {
    const w = window as unknown as { controllerChanges: number };
    w.controllerChanges = 0;
    navigator.serviceWorker?.addEventListener('controllerchange', () => (w.controllerChanges += 1));
  });
  state.root = to; // web-build swaps the root at once
  const rebooted = handOver(page);
  await page.reload();
  await rebooted;
  expect(await scriptsOf(page)).toEqual(expect.arrayContaining([fileOf(to, 'entry'), fileOf(to, '__common')]));
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { controllerChanges: number }).controllerChanges), { timeout: 15_000 })
    .toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => caches.keys())).toEqual([`awrad-${versionOf(to)}`]);
}

test('the installed app opens on /app/today and, signed out, hands over to the one sign-in page with /app/today as next', async ({ page }) => {
  state.root = A!;
  const login = handOver(page);
  await page.goto(`${origin}/app/today`);
  const to = await login;
  expect(`${to.pathname}${to.search}`).toBe('/login?next=%2Fapp%2Ftoday');
});

test('a deploy that changes route code, and so the entry bundle, takes over at the next load', async ({ page }) => {
  const B = routeDeploy(A!);
  expect(fileOf(B, 'entry'), 'another entry bundle').not.toBe(fileOf(A!, 'entry'));
  expect(fileOf(B, '__common'), 'same shared bundle').toBe(fileOf(A!, '__common'));
  // Of all the worker caches, only the entry and the login route's chunk changed.
  const [cachedA, cachedB] = [cachedOf(A!), cachedOf(B)];
  expect(cachedA.filter((f) => !cachedB.includes(f)).map((f) => f.replace(/-[0-9a-f]+\.js$/, ''))).toEqual([
    '_expo/static/js/web/entry',
    '_expo/static/js/web/login',
  ]);
  expect(cachedB.length).toBe(cachedA.length);
  await deploy(page, A!, B);
  expect(await page.evaluate((mark) => (globalThis as Record<string, unknown>)[mark], ROUTE_MARK)).toBe(true);
  // Nothing of A is served any more, even to a fresh tab.
  const fresh = await page.context().newPage();
  const booted = handOver(fresh);
  await fresh.goto(`${origin}/app/login`);
  await booted;
  expect(await scriptsOf(fresh)).toContain(fileOf(B, 'entry'));
});

test('a deploy that changes only shared code (same entry, same CSS) is a new worker too, and the old cache goes', async ({ page }) => {
  const C = sharedOnlyDeploy(A!);
  expect(fileOf(C, 'entry'), 'same entry bundle').toBe(fileOf(A!, 'entry'));
  expect(fileOf(C, 'css/web'), 'same stylesheet').toBe(fileOf(A!, 'css/web'));
  expect(fileOf(C, '__common'), 'another shared bundle').not.toBe(fileOf(A!, '__common'));
  // Of all the worker caches, only the shared bundle changed: the worker's own bytes are what must tell the deploy.
  const [cachedA, cachedC] = [cachedOf(A!), cachedOf(C)];
  expect(cachedA.filter((f) => !cachedC.includes(f))).toEqual([inExport(fileOf(A!, '__common'))]);
  expect(cachedC.filter((f) => !cachedA.includes(f))).toEqual([inExport(fileOf(C, '__common'))]);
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
  await page.goto(`${origin}/app/weekly`);
  await expect(page.getByRole('heading', { name: ar.pwa.offlineTitle })).toBeVisible();
  await expect(page.getByText(text)).toBeVisible();
  await context.setOffline(false);
});
