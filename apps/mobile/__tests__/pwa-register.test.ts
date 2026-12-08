// PWA brief §A.3, one-site spec §7.5: the service worker is registered on web only, after load, for the student web
// under /app only (the dashboard at the root is never its business). Its version is stamped into sw.js at export time
// (scripts/stamp-sw.mjs), so the page registers one fixed URL (review Important #1: a version read from the page's entry
// bundle and CSS missed deploys that changed only shared code).
import { registerServiceWorker, SERVICE_WORKER_URL, type ServiceWorkerHost } from '../src/pwa/register';

function host(readyState: DocumentReadyState, register = jest.fn(() => Promise.resolve({}))) {
  const listeners: Record<string, () => void> = {};
  const h: ServiceWorkerHost = {
    os: 'web',
    dev: false,
    window: { addEventListener: (type: string, fn: () => void) => void (listeners[type] = fn) },
    document: { readyState },
    navigator: { serviceWorker: { register } },
  };
  return { h, register, fire: (type: string) => listeners[type]?.() };
}

describe('registerServiceWorker', () => {
  it('waits for the load event, then registers /app/sw.js for /app/ only, always revalidated', () => {
    const { h, register, fire } = host('interactive');
    registerServiceWorker(h);
    expect(register).not.toHaveBeenCalled();
    fire('load');
    expect(SERVICE_WORKER_URL).toBe('/app/sw.js');
    expect(register).toHaveBeenCalledWith('/app/sw.js', { scope: '/app/', updateViaCache: 'none' });
  });

  it('asks the browser to compare /app/sw.js with the server copy at every load (a deploy is a new worker)', async () => {
    const update = jest.fn(() => Promise.resolve());
    const { h } = host('complete', jest.fn(() => Promise.resolve({ update })));
    registerServiceWorker(h);
    await new Promise((resolve) => setImmediate(resolve));
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('registers at once when the page has already loaded', () => {
    const { h, register } = host('complete');
    registerServiceWorker(h);
    expect(register).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['native', { os: 'ios' }],
    ['the dev server', { dev: true }],
  ])('does nothing on %s', (_, override) => {
    const { h, register } = host('complete');
    registerServiceWorker({ ...h, ...override });
    expect(register).not.toHaveBeenCalled();
  });

  it('does nothing where the browser has no service workers', () => {
    const { h } = host('complete');
    expect(() => registerServiceWorker({ ...h, navigator: {} })).not.toThrow();
  });

  it('swallows a failed registration (the app works without it)', async () => {
    const { h } = host('complete', jest.fn(() => Promise.reject(new Error('insecure'))));
    expect(() => registerServiceWorker(h)).not.toThrow();
    await Promise.resolve();
  });
});
