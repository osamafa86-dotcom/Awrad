#!/usr/bin/env node
// The one site for the admin e2e (one-site plan, Task 6; Caddy: deploy/vps/awrad.caddy.tmpl), started by
// playwright.config.ts (webServer) for the `one-site` project:
//
//   node e2e/one-site-server.mjs
//
// Two ports, two origins, as Caddy serves two hosts:
//
// - ONE_SITE_PORT (the dashboard's host). /app and /app/… (Caddy's `path_regexp ^/app$` and `^/app/`: case-sensitive,
//   on the decoded path) are the student web's PRODUCTION export (STUDENT_EXPORT), served by the mobile e2e's own
//   implementation of Caddy's /app block (apps/mobile/e2e/student-web.mjs: the 308 of a bare /app, the prefix strip,
//   try_files with the /index.html catch-all, the /app/log rewrite, the cache headers). Everything else goes to Next
//   (NEXT_ORIGIN) as Caddy's reverse_proxy sends it: the method, the headers (Host as the browser sent it) and the body
//   as they are, plus X-Forwarded-For/-Proto/-Host; the answer comes back as it is, status, every Set-Cookie and a
//   redirect's Location included (never followed). Only hop-by-hop headers stop at the proxy, both ways.
//
// - LEGACY_PORT (the old student address, APP_HOST). The specs reach it as http://localhost:<port> and the one site as
//   http://127.0.0.1:<port>: two hosts, so the old address has its own cookies, like the two real hosts; both are
//   secure contexts, so both may have service workers. Caddy's block: /sw.js (its path matcher ignores case) answers
//   deploy/vps/legacy-sw.js byte for byte, text/javascript, no-cache — the one source the Caddy template carries too
//   (check-env.sh compares them) — and everything else is a 301 to <one site>/app{uri}.
//
// The old worker test needs the old address as it was BEFORE the one site, with the old app's worker installed, and
// then the switch to Caddy's block (the deploy). So the legacy port has two modes, and a test-only switch:
// `PUT /__e2e/legacy-host` with the body `old` or `caddy` (the default) answers 204. In `old` mode it serves
//   - /sw.js: the old student worker, as it shipped (e2e/fixtures/old-student-sw.js is
//     `git show 48e902d^:apps/mobile/public/sw.js`, byte for byte; never edit it);
//   - /offline.html and /icons/icon-192.png, which that worker precaches (it fails to install without them): the
//     export's own files, at the root where the old address served them;
//   - any other path: a stand-in for the old app's page, which registers the worker exactly as the old app did
//     (`git show 48e902d^:apps/mobile/src/pwa/register.ts`: /sw.js, scope /, updateViaCache none, then update()).
// The old app's own bundle is not served: what the test needs from the old address is its worker, its caches and its
// scope, which are all real; the page under them only has to register it.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { studentWebHandler } from '../../mobile/e2e/student-web.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ONE_SITE_PORT = Number(process.env.ONE_SITE_PORT ?? 3200);
const LEGACY_PORT = Number(process.env.LEGACY_PORT ?? 3201);
const NEXT_ORIGIN = new URL(process.env.NEXT_ORIGIN ?? 'http://127.0.0.1:3100');
const STUDENT_EXPORT = path.resolve(process.env.STUDENT_EXPORT ?? path.join(here, '..', '..', 'mobile', 'dist'));
/** Where the old address sends everything (Caddy: https://<ADMIN_HOST>). */
const ONE_SITE_ORIGIN = `http://127.0.0.1:${ONE_SITE_PORT}`;

/** The student web on the one site: `/app` and `/app/…`, not `/apps` or `/APP/…`. */
const STUDENT_PATH = /^\/app(\/|$)/;
/** The test-only switch of the legacy port's mode. */
const CONTROL_PATH = '/__e2e/legacy-host';

function required(file, what) {
  if (!fs.existsSync(file)) {
    console.error(`one-site server: ${what} is missing: ${file}`);
    process.exit(1);
  }
  return file;
}

required(path.join(STUDENT_EXPORT, 'index.html'), 'the student web export (pnpm --filter mobile build:web)');
const retiredWorker = fs.readFileSync(required(path.join(here, '..', '..', '..', 'deploy', 'vps', 'legacy-sw.js'), 'legacy-sw.js'));
const oldWorker = fs.readFileSync(required(path.join(here, 'fixtures', 'old-student-sw.js'), 'the old worker fixture'));

/** The request's path, decoded as Caddy's matchers see it (a path that does not decode is matched as it came). */
function pathOf(url) {
  const raw = (url ?? '/').split('?')[0];
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

const HOP_BY_HOP = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade'];

/** `raw` (a rawHeaders list: name, value, name, value…) without the hop-by-hop headers and those Connection names. */
function endToEnd(raw, drop = []) {
  const skip = new Set([...HOP_BY_HOP, ...drop]);
  for (let i = 0; i < raw.length; i += 2) {
    if (raw[i].toLowerCase() === 'connection') for (const name of raw[i + 1].split(',')) skip.add(name.trim().toLowerCase());
  }
  const kept = [];
  for (let i = 0; i < raw.length; i += 2) if (!skip.has(raw[i].toLowerCase())) kept.push(raw[i], raw[i + 1]);
  return kept;
}

/** Caddy's `reverse_proxy` to Next, without following anything. */
function dashboard(req, res) {
  const headers = endToEnd(req.rawHeaders, ['x-forwarded-for', 'x-forwarded-proto', 'x-forwarded-host']);
  headers.push('X-Forwarded-For', req.socket.remoteAddress ?? '', 'X-Forwarded-Proto', 'http', 'X-Forwarded-Host', req.headers.host ?? '');
  const upstream = http.request(
    { hostname: NEXT_ORIGIN.hostname, port: NEXT_ORIGIN.port, method: req.method, path: req.url, headers },
    (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.statusMessage, endToEnd(answer.rawHeaders));
      answer.on('error', () => res.destroy());
      answer.pipe(res);
    },
  );
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' }).end('bad gateway');
    else res.destroy();
  });
  // The browser left (a navigation replaced the page): so does the request to Next.
  res.on('close', () => {
    if (!res.writableFinished) upstream.destroy();
  });
  req.on('error', () => upstream.destroy());
  req.pipe(upstream);
}

const student = studentWebHandler(() => STUDENT_EXPORT);

const oneSite = http.createServer((req, res) => {
  if (STUDENT_PATH.test(pathOf(req.url))) student(req, res);
  else dashboard(req, res);
});

/** The old app's page, as far as its worker is concerned (see the header). */
const OLD_APP_PAGE = `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>أوراد</title></head>
<body><h1>التطبيق القديم (بديل الاختبار)</h1>
<script>
addEventListener('load', function () {
  navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })
    .then(function (registration) { return registration.update(); })
    .catch(function () {});
}, { once: true });
</script>
</body></html>
`;

/** What the old worker precaches, from the export's root (its install fails without them). */
const OLD_PRECACHE = {
  '/offline.html': ['offline.html', 'text/html; charset=utf-8'],
  '/icons/icon-192.png': [path.join('icons', 'icon-192.png'), 'image/png'],
};

let legacyMode = 'caddy';

function control(req, res) {
  if (req.method !== 'PUT') {
    res.writeHead(405, { Allow: 'PUT' }).end();
    return;
  }
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    const mode = body.trim();
    if (mode !== 'old' && mode !== 'caddy') {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('old or caddy');
      return;
    }
    legacyMode = mode;
    console.log(`one-site server: the old address now serves ${mode === 'old' ? 'the old app' : "Caddy's block"}`);
    res.writeHead(204).end();
  });
}

function oldAddress(req, res, pathname) {
  if (pathname === '/sw.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript', 'Cache-Control': 'no-cache' }).end(oldWorker);
    return;
  }
  const precached = OLD_PRECACHE[pathname];
  if (precached) {
    res.writeHead(200, { 'Content-Type': precached[1] }).end(fs.readFileSync(path.join(STUDENT_EXPORT, precached[0])));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }).end(OLD_APP_PAGE);
}

const legacy = http.createServer((req, res) => {
  try {
    const pathname = pathOf(req.url);
    if (pathname === CONTROL_PATH) return control(req, res);
    if (legacyMode === 'old') return oldAddress(req, res, pathname);
    // Caddy: `handle /sw.js { header …; respond <<JS … JS 200 }`, then `handle { redir https://<ADMIN_HOST>/app{uri} 301 }`.
    if (pathname.toLowerCase() === '/sw.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-cache' }).end(retiredWorker);
      return;
    }
    res.writeHead(301, { Location: `${ONE_SITE_ORIGIN}/app${req.url ?? '/'}` }).end();
  } catch {
    if (!res.headersSent) res.writeHead(500).end();
    else res.destroy();
  }
});

oneSite.listen(ONE_SITE_PORT, '127.0.0.1', () => {
  console.log(`one-site server: ${ONE_SITE_ORIGIN} — /app from ${STUDENT_EXPORT}, the rest from ${NEXT_ORIGIN.origin}`);
});
// No host: `localhost` may resolve to ::1 or to 127.0.0.1, and the old address must answer on either.
legacy.listen(LEGACY_PORT, () => {
  console.log(`one-site server: the old address at http://localhost:${LEGACY_PORT}`);
});
