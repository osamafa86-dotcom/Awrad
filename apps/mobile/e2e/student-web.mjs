// The student web as the one site serves it (one-site spec §7.1, §7.7; Caddy: deploy/vps/awrad.caddy.tmpl), for the
// web smoke (through e2e/serve-student-web.mjs) and the PWA update check (e2e/pwa-update.spec.ts swaps the export
// between builds). Plain ESM without import.meta: Playwright loads it into TypeScript specs as CommonJS.
//
// - A bare /app is not the app (a page there would sit outside the worker's scope /app/): 308 to /app/, the query
//   string kept, as Caddy's `path_regexp ^/app$` redirect does. The student web is `path_regexp ^/app/`, case-sensitive
//   (/APP/… is the dashboard's, as here).
// - /app/* is the export with the /app prefix stripped: /app/log/(daily|weekly)/<x> is the exported placeholder page
//   (QA-15), then Caddy's try_files as the template has it today: the file, the file + .html, the directory's
//   index.html, and the export's /index.html for anything else (deploy/vps/awrad.caddy.tmpl
//   `try_files {path} {path}.html {path}/index.html /index.html`).
// - Every page is revalidated on every load and left untouched on the way (Cache-Control no-cache, no-transform) and
//   /app/sw.js revalidated (no-cache), as Caddy sends them; the build's hashed files carry no Cache-Control.
// - Like Caddy's file_server: GET and HEAD only (405 otherwise). Nothing a request does takes the server down: an odd
//   path (a NUL byte, a segment longer than a file name) is simply not a file, a file that vanishes mid-read (a spec
//   swapping or removing an export) ends that response, and any other throw answers 500.
// - Outside /app is the dashboard. At most its static files are here (`dashboardPublic`: apps/admin/public, e.g. the
//   root apple-touch-icon, as Next serves them); its pages and its manifest are not (the admin e2e covers those), so a
//   student URL that escaped the /app prefix shows up as a 404.
import fs from 'node:fs';
import path from 'node:path';

/** src/pwa/assets.ts STUDENT_BASE (app.json experiments.baseUrl). */
export const STUDENT_BASE = '/app';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.map': 'application/json',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

/** Whether `file` is a regular file. Any error is "no": a NUL byte, a name too long, no access, gone. */
function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** The first of `candidates` that is a file inside `root`, or null. */
function firstFile(root, candidates) {
  for (const c of candidates) {
    const file = path.join(root, c);
    if (!file.startsWith(root + path.sep)) continue;
    if (isFile(file)) return file;
  }
  return null;
}

/**
 * The request handler. `rootOf()` is the export directory served at /app (read per request: a deploy swaps it);
 * `dashboardPublic`, when given, is the directory served at the root outside /app.
 * @param {() => string} rootOf
 * @param {{ dashboardPublic?: string }} [options]
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void}
 */
export function studentWebHandler(rootOf, { dashboardPublic } = {}) {
  const serve = serveFrom(rootOf, dashboardPublic);
  return (req, res) => {
    try {
      serve(req, res);
    } catch {
      // why: a test server must answer every request; an unexpected throw is a 500 (or a cut response), not a crash.
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }).end('server error');
      else res.destroy();
    }
  };
}

/** The handler's body; studentWebHandler catches what it throws. */
function serveFrom(rootOf, dashboardPublic) {
  return (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    let url;
    let pathname;
    try {
      url = new URL(req.url ?? '/', 'http://x');
      pathname = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (pathname === STUDENT_BASE) {
      res.writeHead(308, { Location: `${STUDENT_BASE}/${url.search}` }).end();
      return;
    }
    let file = null;
    if (pathname.startsWith(`${STUDENT_BASE}/`)) {
      let rel = pathname.slice(STUDENT_BASE.length);
      if (/^\/log\/(daily|weekly)\/[^/]+$/.test(rel)) rel = '/log/[period]/[date].html';
      file = firstFile(path.resolve(rootOf()), [rel, `${rel}.html`, path.posix.join(rel, 'index.html'), '/index.html']);
    } else if (dashboardPublic) {
      file = firstFile(path.resolve(dashboardPublic), [pathname]);
    }
    if (!file) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end(`not found: ${pathname}`);
      return;
    }
    const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
    let cacheControl = null;
    if (type.startsWith('text/html')) cacheControl = 'no-cache, no-transform';
    else if (pathname === `${STUDENT_BASE}/sw.js`) cacheControl = 'no-cache';
    res.writeHead(200, { 'Content-Type': type, ...(cacheControl ? { 'Cache-Control': cacheControl } : {}) });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res);
  };
}
