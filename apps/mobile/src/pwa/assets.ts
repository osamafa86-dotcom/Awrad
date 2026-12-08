// The installed web app's files (PWA brief 2026-11-30; one-site spec §7.1, §7.5), generated from the messages and the
// design tokens. The offline page is committed in public/ (Expo copies it to the export root, served at /app/);
// __tests__/pwa-files.test.ts keeps it equal to this module and rewrites it with UPDATE_PWA_FILES=1. The site's one
// manifest is the dashboard's (apps/admin/app/manifest.ts), at the root. Pure: no React Native import (the web smoke test
// reads it too).
import { darkColors, lightColors, radius, space, tokensJson, type } from '@awrad/design-tokens';

import { ar } from '../messages/ar';

/**
 * The student web's base path on the one site: its routes, its build files (/app/_expo/static/…), its service worker
 * (/app/sw.js, scope /app/) and its offline page live under it. app.json `experiments.baseUrl` is this value (the export
 * prefixes every URL it writes; router paths in code stay /today); public/sw.js and the Caddy template repeat it.
 */
export const STUDENT_BASE = '/app';

/** Where the web app's files live, shared by the HTML head, the offline page and the service worker (public/sw.js). */
export const PWA_PATHS = {
  /** The site's one manifest, at the root, served by the dashboard. */
  manifest: '/manifest.webmanifest',
  /** At the root, served by the dashboard (apps/admin/public/icons; derived by apps/mobile/store/tools/derive-assets.py --web). */
  appleTouchIcon: '/icons/apple-touch-icon.png',
  /** Precached by the worker, which answers any /app/* navigation with it offline. */
  offline: `${STUDENT_BASE}/offline.html`,
  /** The offline page's icon, precached with it. */
  icon192: `${STUDENT_BASE}/icons/icon-192.png`,
} as const;

/**
 * The colour of the bar above the app (`<meta name="theme-color">`), per scheme: the screens' canvas, so the status bar
 * continues the screen as in the native app (whose status bar sits on the canvas with dark or light text).
 */
export const THEME_COLORS = [
  { color: lightColors.bgCanvas, media: '(prefers-color-scheme: light)' },
  { color: darkColors.bgCanvas, media: '(prefers-color-scheme: dark)' },
] as const;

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
