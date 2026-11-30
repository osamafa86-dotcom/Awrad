// The installed web app's files (PWA brief 2026-11-30), generated from the messages and the design tokens. They are
// committed in public/ (Expo copies it to the export root); __tests__/pwa-files.test.ts keeps them equal to this
// module and rewrites them with UPDATE_PWA_FILES=1. Pure: no React Native import (the web smoke test reads it too).
import { darkColors, lightColors, radius, space, tokensJson, type } from '@awrad/design-tokens';

import { ar } from '../messages/ar';

/** Where the web app's own files live, shared by the manifest, the HTML head and the service worker (public/sw.js). */
export const PWA_PATHS = {
  manifest: '/manifest.webmanifest',
  offline: '/offline.html',
  /** Opaque, derived by apps/mobile/store/tools/derive-assets.py --web. */
  appleTouchIcon: '/icons/apple-touch-icon.png',
  icon192: '/icons/icon-192.png',
  icon512: '/icons/icon-512.png',
  maskable512: '/icons/maskable-512.png',
} as const;

/**
 * The colour of the bar above the app (`<meta name="theme-color">`), per scheme: the screens' canvas, so the status bar
 * continues the screen as in the native app (whose status bar sits on the canvas with dark or light text). The brand
 * green stays the manifest's colour: Android's splash and app switcher, like the native splash.
 */
export const THEME_COLORS = [
  { color: lightColors.bgCanvas, media: '(prefers-color-scheme: light)' },
  { color: darkColors.bgCanvas, media: '(prefers-color-scheme: dark)' },
] as const;

export interface ManifestIcon {
  src: string;
  sizes: string;
  type: 'image/png';
  purpose: 'any' | 'maskable';
}

export interface WebManifest {
  id: string;
  name: string;
  short_name: string;
  description: string;
  lang: 'ar';
  dir: 'rtl';
  start_url: string;
  scope: string;
  display: 'standalone';
  orientation: 'portrait';
  background_color: string;
  theme_color: string;
  icons: ManifestIcon[];
}

/**
 * The web app manifest. Opens on Today (signed out, the app's own guard sends it to the login screen), full screen
 * without browser UI, upright; «أوراد» under the icon, the full name in install dialogs.
 */
export function webManifest(): WebManifest {
  return {
    id: '/',
    name: ar.pwa.name,
    short_name: ar.app.name,
    description: ar.app.tagline,
    lang: 'ar',
    dir: 'rtl',
    start_url: '/today',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: lightColors.bgBrand,
    theme_color: lightColors.bgBrand,
    icons: [
      { src: PWA_PATHS.icon192, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: PWA_PATHS.icon512, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: PWA_PATHS.maskable512, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}

const px = (n: number) => `${n}px`;
const uiFont = `"${tokensJson.text['body/md'].family}", "${tokensJson.text['body/md'].figmaFallback}", system-ui, sans-serif`;

function palette(c: typeof lightColors | typeof darkColors): string {
  return [
    `--bg: ${c.bgCanvas};`,
    `--fg: ${c.textPrimary};`,
    `--fg-2: ${c.textSecondary};`,
    `--action: ${c.actionPrimary};`,
    `--on-action: ${c.textOnPrimary};`,
  ].join(' ');
}

/**
 * The page the service worker shows for a navigation while offline: self-contained (no script bundle, no web font), in
 * the app's tokens, with a retry button; it reopens the page by itself when the connection returns.
 */
export function offlinePageHtml(): string {
  const { titleLg, bodyMd, bodyStrong } = type;
  const css = `
:root { color-scheme: light dark; ${palette(lightColors)} }
@media (prefers-color-scheme: dark) { :root { ${palette(darkColors)} } }
html, body { margin: 0; height: 100%; overflow-x: hidden; overscroll-behavior: none; -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
body { box-sizing: border-box; display: flex; align-items: center; justify-content: center; background: var(--bg); color: var(--fg); font: ${bodyMd.fontSize}px/${bodyMd.lineHeight}px ${uiFont}; padding: calc(${px(space.s24)} + env(safe-area-inset-top)) ${px(space.s24)} calc(${px(space.s24)} + env(safe-area-inset-bottom)); }
main { width: 100%; max-width: 360px; text-align: center; }
img { width: ${px(space.s64)}; height: ${px(space.s64)}; border-radius: ${px(radius.lg)}; }
h1 { margin: ${px(space.s16)} 0 ${px(space.s8)}; font: 600 ${titleLg.fontSize}px/${titleLg.lineHeight}px ${uiFont}; }
p { margin: 0 0 ${px(space.s24)}; color: var(--fg-2); overflow-wrap: anywhere; }
button { min-height: 52px; padding: ${px(space.s12)} ${px(space.s24)}; border: 0; border-radius: ${px(radius.md)}; background: var(--action); color: var(--on-action); font: 500 ${bodyStrong.fontSize}px/${bodyStrong.lineHeight}px ${uiFont}; cursor: pointer; touch-action: manipulation; }
`.trim();
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
${THEME_COLORS.map((t) => `<meta name="theme-color" content="${t.color}" media="${t.media}">`).join('\n')}
<title>${ar.app.documentTitle(ar.pwa.offlineTitle)}</title>
<style>
${css}
</style>
</head>
<body>
<main>
<img src="${PWA_PATHS.icon192}" alt="" width="${space.s64}" height="${space.s64}">
<h1>${ar.pwa.offlineTitle}</h1>
<p>${ar.pwa.offlineBody}</p>
<button type="button" onclick="location.reload()">${ar.common.retry}</button>
</main>
<script>
// Back online: reopen the page once the server answers ("online" can fire before the connection works).
function reopen(tries) {
  fetch(location.href, { method: 'HEAD', cache: 'no-store' }).then(function () { location.reload(); }, function () {
    if (tries > 1) setTimeout(function () { reopen(tries - 1); }, 1000);
  });
}
addEventListener('online', function () { reopen(10); });
</script>
</body>
</html>
`;
}
