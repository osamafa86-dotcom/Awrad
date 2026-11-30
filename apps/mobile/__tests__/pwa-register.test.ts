// PWA brief §A.3: the service worker is registered on web only, after load, at a URL versioned by the build.
import { registerServiceWorker, type ServiceWorkerHost } from '../src/pwa/register';
import { buildVersion, serviceWorkerUrl } from '../src/pwa/version';

const ENTRY = '/_expo/static/js/web/entry-24c7fc8386cbf4003056305f2d09a8ea.js';
const CSS = '/_expo/static/css/web-77475a6570ec816d90d9b705feb15a5b.css';
/** What /today.html references (entry, CSS, shared and route chunks, a font). */
const TODAY = [
  '/_expo/static/js/web/__expo-metro-runtime-b6df207378fad70f7d5676de945fdb11.js',
  '/_expo/static/js/web/_layout-6044462b62f47aa8ad5fdfdb3c3b5a8a.js',
  '/_expo/static/js/web/__common-3c477001daee710b83c2bc9f6a90586a.js',
  ENTRY,
  CSS,
  '/assets/__node_modules/x/IBMPlexSansArabic_400Regular.ba73b8c18f3ecabea995bfe7535607e1.ttf',
  '/favicon.ico',
];

describe('buildVersion', () => {
  it('is a short hex hash of the build entry bundle and its CSS', () => {
    expect(buildVersion(TODAY)).toMatch(/^[0-9a-f]{8}$/);
  });

  it('is the same on every page of one build (route chunks and preloads do not count)', () => {
    const logPage = [ENTRY, CSS, '/_expo/static/js/web/[date]-aacb12ab5a9be8ac3c6c570eccc0f252.js', ENTRY];
    expect(buildVersion(logPage)).toBe(buildVersion(TODAY));
    expect(buildVersion([`https://awrad-app.example.org${CSS}`, `https://awrad-app.example.org${ENTRY}`])).toBe(buildVersion(TODAY));
  });

  it('changes when the entry bundle or the CSS of the build changes', () => {
    const v = buildVersion(TODAY);
    expect(buildVersion([ENTRY.replace('24c7', '0000'), CSS])).not.toBe(v);
    expect(buildVersion([ENTRY, CSS.replace('7747', '0000')])).not.toBe(v);
  });

  it('is null without an entry bundle (dev server, unknown page)', () => {
    expect(buildVersion([CSS, '/index.bundle?platform=web'])).toBeNull();
  });
});

describe('serviceWorkerUrl', () => {
  it('puts the version in the query string of /sw.js', () => {
    expect(serviceWorkerUrl('1a2b3c4d')).toBe('/sw.js?v=1a2b3c4d');
  });
});

function host(readyState: DocumentReadyState, register = jest.fn(() => Promise.resolve({}))) {
  const listeners: Record<string, () => void> = {};
  const h: ServiceWorkerHost = {
    os: 'web',
    dev: false,
    window: { addEventListener: (type: string, fn: () => void) => void (listeners[type] = fn) },
    document: {
      readyState,
      querySelectorAll: () => TODAY.map((src) => ({ getAttribute: (a: string) => (a === 'src' || a === 'href' ? src : null) })),
    },
    navigator: { serviceWorker: { register } },
  };
  return { h, register, fire: (type: string) => listeners[type]?.() };
}

describe('registerServiceWorker', () => {
  it('waits for the load event, then registers the versioned worker for the whole site', () => {
    const { h, register, fire } = host('interactive');
    registerServiceWorker(h);
    expect(register).not.toHaveBeenCalled();
    fire('load');
    expect(register).toHaveBeenCalledWith(serviceWorkerUrl(buildVersion(TODAY)!), { scope: '/', updateViaCache: 'none' });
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
