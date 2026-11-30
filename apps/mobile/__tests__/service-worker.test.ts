// PWA brief §A.3: public/sw.js, run in a sandbox with an in-memory Cache Storage and a fake network. Its version (the
// cache name) is the line scripts/stamp-sw.mjs rewrites after each export (review Important #1).
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
const ORIGIN = 'https://awrad-app.example.org';
const VERSION = '1a2b3c4d5e6f7a8b';
const VERSION_LINE = /^var VERSION = '[^']*';/m;
const ENTRY = '/_expo/static/js/web/entry-24c7fc8386cbf4003056305f2d09a8ea.js';
const FONT = '/assets/__node_modules/x/IBMPlexSansArabic_400Regular.ba73b8c18f3ecabea995bfe7535607e1.ttf';

/** The parts of a Request the worker reads (Node's Request cannot be built with mode "navigate"). */
interface FakeRequest {
  url: string;
  method: string;
  mode: string;
}
const req = (url: string, init: Partial<FakeRequest> = {}): FakeRequest => ({
  url: new URL(url, ORIGIN).href,
  method: 'GET',
  mode: 'cors',
  ...init,
});
const keyOf = (r: FakeRequest | string) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).href;

class FakeCache {
  readonly store = new Map<string, Response>();
  async match(r: FakeRequest | string) {
    return this.store.get(keyOf(r))?.clone();
  }
  async put(r: FakeRequest | string, res: Response) {
    this.store.set(keyOf(r), res);
  }
}

type Network = (url: string) => Promise<Response>;
const file = (body: string, type: string) => Promise.resolve(new Response(body, { headers: { 'Content-Type': type } }));
const online: Network = (url) =>
  url.endsWith('.html') || !/\.\w+$/.test(new URL(url).pathname)
    ? file(`<html>${new URL(url).pathname}</html>`, 'text/html; charset=utf-8')
    : file(`file ${new URL(url).pathname}`, url.endsWith('.png') ? 'image/png' : 'application/javascript');
const offline: Network = () => Promise.reject(new TypeError('Failed to fetch'));

/** The worker as an export ships it: stamped with `version` (null: as committed, unstamped). */
function worker(network: Network = online, version: string | null = VERSION) {
  const listeners: Record<string, (event: unknown) => void> = {};
  const store = new Map<string, FakeCache>();
  const caches = {
    store,
    async open(name: string) {
      if (!store.has(name)) store.set(name, new FakeCache());
      return store.get(name)!;
    },
    async keys() {
      return [...store.keys()];
    },
    async delete(name: string) {
      return store.delete(name);
    },
    async match(r: FakeRequest | string, options: { cacheName?: string } = {}) {
      for (const [name, cache] of store) {
        if (options.cacheName && options.cacheName !== name) continue;
        const hit = await cache.match(r);
        if (hit) return hit;
      }
      return undefined;
    },
  };
  const net = { impl: network };
  // Called as fetch(request) or fetch(path, init); the init is only recorded.
  const fetch = jest.fn((input: FakeRequest | string) => net.impl(keyOf(input)));
  const self = {
    location: { href: `${ORIGIN}/sw.js`, origin: ORIGIN },
    addEventListener: (type: string, fn: (event: unknown) => void) => void (listeners[type] = fn),
    skipWaiting: jest.fn(() => Promise.resolve()),
    clients: { claim: jest.fn(() => Promise.resolve()) },
  };
  const source = version === null ? SOURCE : SOURCE.replace(VERSION_LINE, `var VERSION = '${version}';`);
  vm.runInNewContext(source, { self, caches, fetch, Response, URL, Promise, Error, TypeError });

  const lifecycle = async (type: 'install' | 'activate') => {
    let done: Promise<unknown> = Promise.resolve();
    listeners[type]!({ waitUntil: (p: Promise<unknown>) => void (done = p) });
    await done;
  };
  /** The worker's answer, or undefined when it lets the browser handle the request. */
  const request = async (r: FakeRequest): Promise<Response | undefined> => {
    let answer: Promise<Response> | undefined;
    listeners.fetch!({ request: r, respondWith: (p: Promise<Response>) => void (answer = p) });
    return answer;
  };
  return { self, caches, fetch, lifecycle, request, setNetwork: (n: Network) => void (net.impl = n) };
}

const CACHE = `awrad-${VERSION}`;

describe('service worker: install and activate', () => {
  it('precaches the offline page and its icon in the cache named after the build, then takes over at once', async () => {
    const sw = worker();
    await sw.lifecycle('install');
    expect(sw.fetch).toHaveBeenCalledWith('/offline.html', { cache: 'reload' });
    const cache = sw.caches.store.get(CACHE)!;
    expect([...cache.store.keys()].map((k) => new URL(k).pathname).sort()).toEqual(['/icons/icon-192.png', '/offline.html']);
    // A fresh response: one that came through a redirect could not answer a navigation.
    expect((await cache.match('/offline.html'))!.redirected).toBe(false);
    expect(sw.self.skipWaiting).toHaveBeenCalled();
  });

  it('deletes the caches of older builds (and only ours), then claims the open pages', async () => {
    const sw = worker();
    await sw.caches.open('awrad-0ld0ld00');
    await sw.caches.open(CACHE);
    await sw.caches.open('someone-else');
    await sw.lifecycle('activate');
    expect(await sw.caches.keys()).toEqual([CACHE, 'someone-else']);
    expect(sw.self.clients.claim).toHaveBeenCalled();
  });

  it('as committed (unstamped) it still works, under a cache name that says so', async () => {
    const sw = worker(online, null);
    await sw.lifecycle('install');
    expect([...sw.caches.store.keys()]).toEqual(['awrad-unstamped']);
  });

  it('is registered at a fixed URL: a new export is a new worker because its bytes (the stamped version) differ', () => {
    expect(SOURCE).toMatch(VERSION_LINE);
    expect(SOURCE).not.toContain('searchParams');
  });
});

describe('service worker: navigations', () => {
  it('always go to the network first, and the page is never stored', async () => {
    const sw = worker();
    await sw.lifecycle('install');
    const res = await sw.request(req('/today', { mode: 'navigate' }));
    expect(await res!.text()).toBe('<html>/today</html>');
    const stored = [...sw.caches.store.get(CACHE)!.store.keys()].map((k) => new URL(k).pathname);
    expect(stored).not.toContain('/today');
  });

  it('offline, show the Arabic fallback page — for /log/* too', async () => {
    const sw = worker();
    await sw.lifecycle('install');
    sw.setNetwork(offline);
    for (const url of ['/weekly', '/log/daily/2026-11-25']) {
      const res = await sw.request(req(url, { mode: 'navigate' }));
      expect(await res!.text()).toBe('<html>/offline.html</html>');
    }
  });
});

describe('service worker: build files', () => {
  it('hashed bundles, fonts and icons: cache first (the network once)', async () => {
    const sw = worker();
    for (const url of [ENTRY, FONT, '/icons/maskable-512.png']) {
      expect(await (await sw.request(req(url)))!.text()).toBe(`file ${url}`);
      sw.setNetwork(offline);
      expect(await (await sw.request(req(url)))!.text()).toBe(`file ${url}`);
      sw.setNetwork(online);
    }
    expect(sw.fetch).toHaveBeenCalledTimes(3);
  });

  it('a build file that comes back as the index page (a missing chunk after a deploy) is not stored', async () => {
    const sw = worker((url) => file(`<html>${url}</html>`, 'text/html'));
    await sw.request(req('/_expo/static/js/web/gone-0123456789abcdef0123456789abcdef.js'));
    expect(sw.caches.store.get(CACHE)?.store.size ?? 0).toBe(0);
  });

  it('a failed build file is not stored', async () => {
    const sw = worker(() => Promise.resolve(new Response('missing', { status: 404, headers: { 'Content-Type': 'text/plain' } })));
    await sw.request(req(ENTRY));
    expect(sw.caches.store.get(CACHE)?.store.size ?? 0).toBe(0);
  });
});

describe('service worker: left to the browser', () => {
  it.each([
    ['the API (its own host)', req('https://awrad-api.example.org/rest/v1/logs?select=*')],
    ['an API write', req('https://awrad-api.example.org/rest/v1/rpc/save_log', { method: 'POST' })],
    ['a same-origin POST', req('/today', { method: 'POST', mode: 'navigate' })],
    ['/log/* data fetched by the page', req('/log/daily/2026-11-25')],
    ['the manifest', req('/manifest.webmanifest')],
    ['an unhashed asset', req('/assets/images/icon.png')],
    ['the favicon', req('/favicon.ico')],
  ])('%s', async (_, r) => {
    const sw = worker();
    expect(await sw.request(r)).toBeUndefined();
    expect(sw.fetch).not.toHaveBeenCalled();
  });
});
