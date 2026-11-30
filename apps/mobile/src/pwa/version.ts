// The build's identity for the service worker (PWA brief §A.3). Pure: no React Native import, so the web smoke test
// and Jest can use it as is.

/** The two files every page of one export loads: its entry bundle and its stylesheet (both content-hashed). */
const BUILD_FILE = /^\/_expo\/static\/(js\/web\/entry-[0-9a-f]+\.js|css\/[^/]+\.css)$/;

/** FNV-1a, 32 bits, as 8 hex digits. */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function pathOf(url: string): string {
  try {
    return new URL(url, 'http://build.invalid').pathname;
  } catch {
    return '';
  }
}

/**
 * The version of the export a page belongs to: a hash of its entry bundle's and stylesheet's URLs, which carry their
 * content hashes. Every page of one export gives the same value (route chunks are left out); any change to the code or
 * the styles gives a new one. Null when the page has no entry bundle (the dev server).
 */
export function buildVersion(urls: readonly string[]): string | null {
  const files = [...new Set(urls.map(pathOf).filter((p) => BUILD_FILE.test(p)))].sort();
  if (!files.some((p) => p.includes('/entry-'))) return null;
  return fnv1a(files.join('|'));
}

/** The worker's URL for one build: a new build is a new script URL, so the browser installs it. */
export function serviceWorkerUrl(version: string): string {
  return `/sw.js?v=${version}`;
}
