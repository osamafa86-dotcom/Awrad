// The student web as the one site serves it (one-site spec §7.1, §7.7; Caddy: deploy/vps/awrad.caddy.tmpl), for the
// web smoke (through e2e/serve-student-web.mjs) and the PWA update check (e2e/pwa-update.spec.ts swaps the export
// between builds). Plain ESM without import.meta: Playwright loads it into TypeScript specs as CommonJS.
//
// - /app/* is the export with the /app prefix stripped: /app/log/(daily|weekly)/<x> is the exported placeholder page
//   (QA-15), then the file, the file + .html, the directory's index.html (Caddy's try_files); anything else is a 404.
// - HTML and /app/sw.js are revalidated on every load (Cache-Control no-cache), as Caddy sends them.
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
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
};

/** The first of `candidates` that is a file inside `root`, or null. */
function firstFile(root, candidates) {
  for (const c of candidates) {
    const file = path.join(root, c);
    if (!file.startsWith(root + path.sep)) continue;
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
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
  return (req, res) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    let file = null;
    if (pathname === STUDENT_BASE || pathname.startsWith(`${STUDENT_BASE}/`)) {
      let rel = pathname.slice(STUDENT_BASE.length) || '/';
      if (/^\/log\/(daily|weekly)\/[^/]+$/.test(rel)) rel = '/log/[period]/[date].html';
      file = firstFile(path.resolve(rootOf()), [rel, `${rel}.html`, path.posix.join(rel, 'index.html')]);
    } else if (dashboardPublic) {
      file = firstFile(path.resolve(dashboardPublic), [pathname]);
    }
    if (!file) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end(`not found: ${pathname}`);
      return;
    }
    const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
    const revalidate = type.startsWith('text/html') || pathname === `${STUDENT_BASE}/sw.js`;
    res.writeHead(200, { 'Content-Type': type, ...(revalidate ? { 'Cache-Control': 'no-cache' } : {}) });
    fs.createReadStream(file).pipe(res);
  };
}
