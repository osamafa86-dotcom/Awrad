'use strict';
// The old student address's service worker, retired (one-site spec 7.5, 7.7). Caddy answers /sw.js on the old host
// (APP_HOST) with this script and 301s everything else to https://<ADMIN_HOST>/app<uri>. A phone that installed the old
// app updates its worker to this one, which deletes every cache of the old origin, takes control of the old origin's
// windows, unregisters itself and reloads them; the reload meets the 301. The Caddy template next to this file carries
// it byte for byte (check-env.sh compares), and the old-host e2e serves this file. Caddy-safe: every brace is followed
// by a space, a newline or a brace (Caddy expands a placeholder written in braces inside a respond body), and the
// script does not start with a slash (Caddy would read the respond body as a path matcher): hence 'use strict' first.
self.addEventListener('install', function () {
  self.skipWaiting();
});
self.addEventListener('activate', function (event) {
  var done = caches.keys()
    .then(function (keys) {
      return Promise.all(
        keys.map(function (key) {
          return caches.delete(key);
        }),
      );
    })
    .catch(function () {})
    .then(function () {
      // The windows the old worker did not control too (opened before it, or by a hard reload): navigate() rejects
      // for a window this worker does not control, and matchAll() lists only the ones it does.
      return self.clients.claim();
    })
    .catch(function () {})
    .then(function () {
      return self.registration.unregister();
    })
    .catch(function () {})
    .then(function () {
      return self.clients.matchAll({ type: 'window' });
    })
    .then(function (clients) {
      clients.forEach(function (client) {
        client.navigate(client.url).catch(function () {});
      });
    })
    .catch(function () {});
  event.waitUntil(done);
});
