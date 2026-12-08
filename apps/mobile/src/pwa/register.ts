import { Platform } from 'react-native';

import { STUDENT_BASE } from './assets';

/**
 * The worker's one URL, under the student web's base path (one-site spec §7.5). Its version is stamped into the file at
 * export time (scripts/stamp-sw.mjs), so a new build is new bytes at the same URL, which the browser installs (review
 * Important #1: a version read from the page's entry bundle and CSS missed deploys that changed only shared code).
 */
export const SERVICE_WORKER_URL = `${STUDENT_BASE}/sw.js`;
/** The worker's scope: the student web only. The dashboard at the root of the same host is never its business. */
export const SERVICE_WORKER_SCOPE = `${STUDENT_BASE}/`;

interface Registration {
  update?(): Promise<unknown>;
}

/** What registration needs from the page, injectable for tests (the DOM types are wider than this). */
export interface ServiceWorkerHost {
  os: string;
  /** The Metro dev server: its bundles are not the export's, and a worker there would only get in the way. */
  dev: boolean;
  window?: { addEventListener(type: 'load', listener: () => void, options?: { once: boolean }): void };
  document?: { readyState: DocumentReadyState };
  navigator?: {
    serviceWorker?: {
      register(url: string, options: { scope: string; updateViaCache: 'none' }): Promise<Registration | unknown>;
    };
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
 * Registers public/sw.js, served at /app/sw.js, for /app/ (PWA brief §A.3) — on web, in an exported build, once the page
 * has loaded (the worker's own downloads never compete with the app's first paint) — and asks the browser to compare it
 * with the server's copy on every load (`updateViaCache: 'none'`: never from the HTTP cache), so a deploy is picked up at
 * the next visit even where the browser would skip its own check. A browser without service workers, or a failure,
 * leaves the app as it is.
 */
export function registerServiceWorker(host: ServiceWorkerHost = currentHost()): void {
  if (host.os !== 'web' || host.dev) return;
  const { window: win, document: doc, navigator: nav } = host;
  const sw = nav?.serviceWorker;
  if (!win || !doc || !sw) return;
  const register = () => {
    sw.register(SERVICE_WORKER_URL, { scope: SERVICE_WORKER_SCOPE, updateViaCache: 'none' })
      .then((registration) => (registration as Registration | undefined)?.update?.())
      .catch(() => {
        // why: no worker means no offline page, nothing else; the app must not fail over it.
      });
  };
  if (doc.readyState === 'complete') register();
  else win.addEventListener('load', register, { once: true });
}
