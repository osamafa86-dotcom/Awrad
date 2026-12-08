import { ScrollViewStyleReset, useServerDocumentContext } from 'expo-router/html';
import type { ReactNode } from 'react';

import { ar } from '../src/messages/ar';
import { PWA_PATHS, THEME_COLORS } from '../src/pwa/assets';

/**
 * Phone fit (PWA brief §A.4), after expo-router's reset (html, body and #root at full height, body not scrolling: the
 * screens scroll inside their own ScrollViews).
 * - The page never pans sideways and never bounces or pulls to refresh (`none`, not `contain`: the web app has no
 *   in-app pull-to-refresh, standalone mode has no browser one, and a reload mid-edit would only cost the student).
 * - Text keeps its size when the phone rotates.
 * - Full height follows the visible viewport (dvh), with 100% where dvh is unknown.
 * - Double-tap zoom is off on everything tappable (no delay, no jump on a quick second tap); pinch zoom stays free.
 * The canvas colour comes from the token variables (global.css), so dark mode never flashes white.
 */
const ROOT_CSS = `
body { background-color: var(--bg-canvas); }
html, body { overflow-x: hidden; overscroll-behavior: none; -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
html, body, #root { height: 100%; height: 100dvh; }
html, a, button, input, textarea, select, label, [role="button"], [role="link"], [role="tab"], [role="radio"], [role="checkbox"], [role="switch"], [tabindex] { touch-action: manipulation; }
`;

// Web-only root document for static rendering: Arabic, right-to-left from the first paint.
// `headNodes`/`bodyNodes` carry the exported CSS and JS bundles (expo-router 58); without them the
// static pages never hydrate (caught by the Task 2.8 web smoke test).
// Home-screen install (PWA brief §A.2; one-site spec §7.5): the site's one manifest and the apple-touch-icon are at the
// root, served by the dashboard (the export, served at /app, ships neither); the bar colour per scheme and the iOS tags
// stay here. The iOS status bar is `default` (opaque, the app laid out below it): `black-translucent` would draw white
// status text over the light canvas. Zoom is never locked (no maximum-scale / user-scalable); inputs are 16 px instead,
// so iOS does not zoom in. `headNodes`/`bodyNodes` already carry the /app base path (app.json experiments.baseUrl).
export default function Root({ children }: { children: ReactNode }) {
  const { htmlAttributes, bodyAttributes, headNodes, bodyNodes } = useServerDocumentContext();
  return (
    <html {...htmlAttributes} lang="ar" dir="rtl">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <title>{ar.app.name}</title>
        <link rel="manifest" href={PWA_PATHS.manifest} />
        {THEME_COLORS.map(({ color, media }) => (
          <meta key={media} name="theme-color" content={color} media={media} />
        ))}
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content={ar.app.name} />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <link rel="apple-touch-icon" sizes="180x180" href={PWA_PATHS.appleTouchIcon} />
        <ScrollViewStyleReset />
        <style dangerouslySetInnerHTML={{ __html: ROOT_CSS }} />
        {headNodes}
      </head>
      <body {...bodyAttributes}>
        {children}
        {bodyNodes}
      </body>
    </html>
  );
}
