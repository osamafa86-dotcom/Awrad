#!/usr/bin/env node
// Serves an export at /app the way the one site does (e2e/student-web.mjs), with the dashboard's static files
// (apps/admin/public) at the root, for the web smoke (playwright.config.ts webServer):
//
//   node e2e/serve-student-web.mjs <export dir> <port>
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { STUDENT_BASE, studentWebHandler } from './student-web.mjs';

const [dir, port] = process.argv.slice(2);
if (!dir || !port) {
  console.error('usage: node serve-student-web.mjs <export dir> <port>');
  process.exit(2);
}
const root = path.resolve(dir);
const dashboardPublic = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'admin', 'public');
http.createServer(studentWebHandler(() => root, { dashboardPublic })).listen(Number(port), '127.0.0.1', () => {
  console.log(`student web: ${root} at http://127.0.0.1:${port}${STUDENT_BASE}/ (root: ${dashboardPublic})`);
});
