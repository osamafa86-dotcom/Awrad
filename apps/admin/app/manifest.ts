import { lightColors } from '@awrad/design-tokens';
import type { MetadataRoute } from 'next';

import { ar } from '@/messages/ar';

/**
 * PWA brief §B.1: the dashboard installs to a phone's home screen as «لوحة أوراد» and opens on the overview, without
 * browser UI. Served at /manifest.webmanifest (Next adds the <link>); proxy.ts lets it and /icons through signed out.
 * The icons are derived by apps/mobile/store/tools/derive-assets.py --web. No service worker: staff data is always live.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: ar.app.title,
    short_name: ar.app.shortName,
    description: ar.app.tagline,
    lang: 'ar',
    dir: 'rtl',
    start_url: '/',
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
