/* أوراد — the student web app's service worker (PWA brief 2026-11-30). Plain script, no build step; its tests run it
 * in a sandbox (apps/mobile/__tests__/service-worker.test.ts) and in the browser (e2e/web-smoke.spec.ts).
 *
 * One site (spec §7.1, §7.5): the student web is served under /app on the dashboard's host. This file is /app/sw.js,
 * registered with scope /app/ (src/pwa/register.ts); BASE below is src/pwa/assets.ts STUDENT_BASE plus the slash. It
 * caches only the student build's files under /app and never touches the dashboard (everything outside /app/).
 *
 * Versioned by the build: scripts/stamp-sw.mjs writes a hash of everything this worker caches (and of itself) into the
 * VERSION line below after each export, so every deploy that changes any of it is a new /app/sw.js for the browser. The
 * new worker takes over at once (skipWaiting + clients.claim) and deletes the caches of older builds: nobody stays on an
 * old build, and the cache never keeps two builds.
 *
 * - Navigations under /app/: network first, never stored; offline, the Arabic fallback page (precached).
 * - Cache first: the build's content-hashed files (/app/_expo/static/), hashed fonts and images (/app/assets/…<hash>…),
 *   /app/icons/.
 * - Everything else goes to the network untouched: the API (its own host), /app/log/* data, the root manifest and
 *   icons (the dashboard's), this file, and any navigation outside /app/.
 */
// Stamped after each export (scripts/stamp-sw.mjs); 'unstamped' only in an export that skipped that step.
var VERSION = 'unstamped';
var PREFIX = 'awrad-';
var CACHE = PREFIX + VERSION;
var BASE = '/app/';
var OFFLINE = BASE + 'offline.html';
var PRECACHE = [OFFLINE, BASE + 'icons/icon-192.png'];
var HASHED_ASSET = /^\/app\/assets\/.+\.[0-9a-f]{32}(@\dx)?\.\w+$/;

/** A same-origin URL of the student web (under /app/). */
function underBase(url) {
  return url.origin === self.location.origin && url.pathname.indexOf(BASE) === 0;
}

function cacheFirstPath(url) {
  if (!underBase(url)) return false;
  var p = url.pathname;
  return p.indexOf(BASE + '_expo/static/') === 0 || p.indexOf(BASE + 'icons/') === 0 || HASHED_ASSET.test(p);
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches
      .open(CACHE)
      .then(function (cache) {
        return Promise.all(
          PRECACHE.map(function (path) {
            return fetch(path, { cache: 'reload' }).then(function (res) {
              if (!res.ok) throw new Error(path + ': ' + res.status);
              var type = res.headers.get('Content-Type') || '';
              // A fresh response: one that came through a redirect could not answer a navigation.
              return res.blob().then(function (body) {
                return cache.put(path, new Response(body, { headers: { 'Content-Type': type } }));
              });
            });
          }),
        );
      })
      .then(function () {
        return self.skipWaiting();
      }),
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches
      .keys()
      .then(function (names) {
        return Promise.all(
          names
            .filter(function (name) {
              return name.indexOf(PREFIX) === 0 && name !== CACHE;
            })
            .map(function (name) {
              return caches.delete(name);
            }),
        );
      })
      .then(function () {
        return self.clients.claim();
      }),
  );
});

function offlinePage() {
  return caches.match(OFFLINE, { cacheName: CACHE }).then(function (page) {
    return page || Response.error();
  });
}

function cacheFirst(request) {
  return caches.open(CACHE).then(function (cache) {
    return cache.match(request).then(function (hit) {
      if (hit) return hit;
      return fetch(request).then(function (res) {
        var type = res.headers.get('Content-Type') || '';
        // Only a real file: a build file missing after a deploy comes back as the app's index page.
        if (res.ok && type.indexOf('text/html') !== 0) cache.put(request, res.clone());
        return res;
      });
    });
  });
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;
  var url = new URL(request.url);
  if (request.mode === 'navigate') {
    // The dashboard (outside /app/) is never ours, even where a browser would hand us its navigation.
    if (underBase(url)) event.respondWith(fetch(request).catch(offlinePage));
    return;
  }
  if (cacheFirstPath(url)) event.respondWith(cacheFirst(request));
});
