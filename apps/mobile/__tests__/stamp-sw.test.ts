// PWA review Important #1: the worker's version must cover every file it caches, not only the entry bundle and the CSS
// (shared code sits in __common-*.js, which the entry does not reference). scripts/stamp-sw.mjs runs after each
// `expo export` (CI, the web smoke, deploy/vps/web-build.sh) and writes a hash of the whole cacheable export into
// dist/sw.js; a changed sw.js is a new worker for the browser.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SCRIPT = path.join(__dirname, '..', 'scripts', 'stamp-sw.mjs');
const WORKER = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
const VERSION_LINE = /^var VERSION = '([^']*)';/m;

/** A small export: what `expo export -p web` writes, plus public/ (sw.js, offline page, icons). */
const FILES: Record<string, string> = {
  'index.html': '<html><script src="/_expo/static/js/web/entry-aaa.js"></script></html>',
  'today.html': '<html>today</html>',
  'manifest.webmanifest': '{"name":"x"}',
  'offline.html': '<html>لا اتصال</html>',
  'icons/icon-192.png': 'png-192',
  '_expo/static/js/web/entry-aaa.js': 'entry',
  '_expo/static/js/web/__common-bbb.js': 'shared code: messages, components, tokens',
  '_expo/static/js/web/today-ccc.js': 'route',
  '_expo/static/css/web-ddd.css': 'css',
  'assets/fonts/Plex.0123456789abcdef0123456789abcdef.ttf': 'font',
};

function exportDir(overrides: Record<string, string | null> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'awrad-export-'));
  const files: Record<string, string | null> = { ...FILES, 'sw.js': WORKER, ...overrides };
  for (const [name, content] of Object.entries(files)) {
    if (content === null) continue;
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

function stamp(dir: string): { out: string; version: string } {
  const out = execFileSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
  return { out, version: VERSION_LINE.exec(fs.readFileSync(path.join(dir, 'sw.js'), 'utf8'))![1]! };
}

const versionOf = (overrides: Record<string, string | null> = {}) => stamp(exportDir(overrides)).version;

describe('stamp-sw', () => {
  it('writes a 16-hex version into sw.js, changes nothing else, and says so', () => {
    const dir = exportDir();
    const { out, version } = stamp(dir);
    expect(version).toMatch(/^[0-9a-f]{16}$/);
    expect(out).toContain(version);
    expect(fs.readFileSync(path.join(dir, 'sw.js'), 'utf8').replace(VERSION_LINE, '')).toBe(WORKER.replace(VERSION_LINE, ''));
  });

  it('the unstamped worker says so (the page still works, but every export must be stamped)', () => {
    expect(VERSION_LINE.exec(WORKER)![1]).toBe('unstamped');
  });

  it('is the same for the same export, and stamping twice keeps it', () => {
    const dir = exportDir();
    const first = stamp(dir).version;
    expect(stamp(dir).version).toBe(first);
    expect(versionOf()).toBe(first);
  });

  it.each([
    ['only the shared bundle changes (a message, a shared component, a token)', { '_expo/static/js/web/__common-bbb.js': 'shared code v2' }],
    ['the shared bundle is renamed', { '_expo/static/js/web/__common-bbb.js': null, '_expo/static/js/web/__common-eee.js': 'shared code: messages, components, tokens' }],
    ['a route chunk changes', { '_expo/static/js/web/today-ccc.js': 'route v2' }],
    ['the stylesheet changes', { '_expo/static/css/web-ddd.css': 'css v2' }],
    ['a font changes', { 'assets/fonts/Plex.0123456789abcdef0123456789abcdef.ttf': 'font v2' }],
    ['the offline page changes', { 'offline.html': '<html>لا اتصال — v2</html>' }],
    ['an icon changes', { 'icons/icon-192.png': 'png-192 v2' }],
    ['the worker itself changes', { 'sw.js': WORKER.replace("var PREFIX = 'awrad-';", "var PREFIX = 'awrad-';\n// v2") }],
  ])('changes when %s', (_, overrides) => {
    expect(versionOf(overrides)).not.toBe(versionOf());
  });

  it('ignores what the worker never caches: the pages and the manifest', () => {
    expect(versionOf({ 'today.html': '<html>today v2</html>', 'manifest.webmanifest': '{"name":"y"}' })).toBe(versionOf());
  });

  it('fails when the export has no worker, or its version line is missing', () => {
    expect(() => stamp(exportDir({ 'sw.js': null }))).toThrow();
    expect(() => stamp(exportDir({ 'sw.js': WORKER.replace(VERSION_LINE, '') }))).toThrow();
    expect(() => execFileSync(process.execPath, [SCRIPT], { stdio: 'pipe' })).toThrow();
  });
});
