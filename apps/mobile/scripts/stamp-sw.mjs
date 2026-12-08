#!/usr/bin/env node
// Stamps the student web export's service worker with the build's version (PWA brief §A.3; review Important #1).
//
//   node apps/mobile/scripts/stamp-sw.mjs <export dir>
//
// Run after every `expo export -p web`: the web smoke (playwright.config.ts), CI's exports and deploy/vps/web-build.sh
// (which fails on an unstamped worker). The version is a hash of everything the worker caches or is — the build's files
// (/app/_expo/static), fonts and images (/app/assets), the icons (/app/icons), the offline page (/app/offline.html) and
// the worker itself — written into its `var VERSION = '…';` line. The export root is served at /app (one-site spec
// §7.1), so those are the export's _expo/static/, assets/, icons/ and offline.html. Any change there gives other bytes
// at /app/sw.js, which the browser installs as a new worker: it takes over and deletes the older caches. Pages are never
// cached by the worker, so they do not count. Stamping twice gives the same version (the line is reset before hashing).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const VERSION_LINE = /^var VERSION = '[^']*';/m;
const UNSTAMPED = "var VERSION = 'unstamped';";
// Paths inside the export; the worker sees them under /app/ (public/sw.js cacheFirstPath and PRECACHE).
const CACHEABLE = [/^_expo\/static\//, /^assets\//, /^icons\//, /^offline\.html$/];

/** Every file under `dir`, as sorted relative paths with forward slashes. */
function filesOf(dir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...filesOf(dir, rel));
    else if (entry.isFile()) out.push(rel);
  }
  return out.sort();
}

/** Writes the export's version into its sw.js; returns it and how many cached files it covers. */
export function stampExport(dir) {
  const swPath = path.join(dir, 'sw.js');
  if (!fs.existsSync(swPath)) throw new Error(`${swPath} is missing (does public/sw.js exist?)`);
  const worker = fs.readFileSync(swPath, 'utf8');
  const lines = worker.match(new RegExp(VERSION_LINE.source, 'gm')) ?? [];
  if (lines.length !== 1) throw new Error(`${swPath} needs exactly one "var VERSION = '…';" line, found ${lines.length}`);
  const hash = createHash('sha256');
  const add = (name, content) => {
    hash.update(`${name}\0`);
    hash.update(content);
    hash.update('\0');
  };
  add('sw.js', worker.replace(VERSION_LINE, UNSTAMPED));
  const cached = filesOf(dir).filter((f) => CACHEABLE.some((re) => re.test(f)));
  for (const f of cached) add(f, fs.readFileSync(path.join(dir, f)));
  const version = hash.digest('hex').slice(0, 16);
  fs.writeFileSync(swPath, worker.replace(VERSION_LINE, `var VERSION = '${version}';`));
  return { version, files: cached.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const dir = process.argv[2];
  if (!dir) {
    console.error('usage: node stamp-sw.mjs <export dir>');
    process.exit(2);
  }
  try {
    const { version, files } = stampExport(path.resolve(dir));
    console.log(`stamp-sw: ${version} (${files} cached files)`);
  } catch (error) {
    console.error(`stamp-sw: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
