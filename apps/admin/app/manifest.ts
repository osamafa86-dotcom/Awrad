import { lightColors } from '@awrad/design-tokens';
import type { MetadataRoute } from 'next';

import { ar } from '@/messages/ar';

/**
 * The one installed app is «أوراد»: students and staff install the same thing, and it opens on the student's today
 * (/app/today). The session gate then sends staff on to the dashboard (an untracked staff member opening /app/today lands
 * on /), so one icon serves everyone. Served at /manifest.webmanifest (Next adds the <link>; the student export links to
 * the same file); proxy.ts lets it and /icons through signed out. `scope: '/'` covers the dashboard and /app alike.
 * The icons are derived by apps/mobile/store/tools/derive-assets.py --web. The only service worker is the student
 * app's, registered under /app/ scope: staff data on the dashboard is always live.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: ar.app.installName,
    short_name: ar.app.installShortName,
    description: ar.app.tagline,
    lang: 'ar',
    dir: 'rtl',
    start_url: '/app/today',
    scope: '/',
    display: 'standalone',
    background_color: lightColors.bgBrand,
    theme_color: lightColors.bgBrand,
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
