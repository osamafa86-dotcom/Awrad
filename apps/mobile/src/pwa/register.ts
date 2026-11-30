import { Platform } from 'react-native';

import { buildVersion, serviceWorkerUrl } from './version';

/** What registration needs from the page, injectable for tests (the DOM types are wider than this). */
export interface ServiceWorkerHost {
  os: string;
  /** The Metro dev server: its bundles are not the export's, and a worker there would only get in the way. */
  dev: boolean;
  window?: { addEventListener(type: 'load', listener: () => void, options?: { once: boolean }): void };
  document?: {
    readyState: DocumentReadyState;
    querySelectorAll(selector: string): ArrayLike<{ getAttribute(name: string): string | null }>;
  };
  navigator?: {
    serviceWorker?: { register(url: string, options: { scope: string; updateViaCache: 'none' }): Promise<unknown> };
  };
}

function currentHost(): ServiceWorkerHost {
  const web = typeof window !== 'undefined' && typeof document !== 'undefined' && typeof navigator !== 'undefined';
  return {
    os: Platform.OS,
    dev: typeof __DEV__ !== 'undefined' && __DEV__,
    ...(web ? { window, document, navigator: navigator as ServiceWorkerHost['navigator'] } : {}),
  };
}

/**
 * Registers public/sw.js for the whole site (PWA brief §A.3) — on web, in an exported build, once the page has loaded
 * (the worker's own downloads never compete with the app's first paint). The URL carries the build's version, so each
 * deploy installs a new worker. A browser without service workers, or a failed registration, leaves the app as it is.
 */
export function registerServiceWorker(host: ServiceWorkerHost = currentHost()): void {
  if (host.os !== 'web' || host.dev) return;
  const { window: win, document: doc, navigator: nav } = host;
  const sw = nav?.serviceWorker;
  if (!win || !doc || !sw) return;
  const register = () => {
    const urls = Array.from(doc.querySelectorAll('script[src], link[href]'), (el) => el.getAttribute('src') ?? el.getAttribute('href') ?? '');
    const version = buildVersion(urls);
    if (!version) return;
    sw.register(serviceWorkerUrl(version), { scope: '/', updateViaCache: 'none' }).catch(() => {
      // why: no worker means no offline page, nothing else; the app must not fail over it.
    });
  };
  if (doc.readyState === 'complete') register();
  else win.addEventListener('load', register, { once: true });
}
