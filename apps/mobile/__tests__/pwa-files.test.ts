// PWA brief §A.1/§A.3, one-site spec §7.1/§7.5: the student web lives under /app (STUDENT_BASE, app.json
// `experiments.baseUrl`) on the dashboard's host. The site has one manifest, at the root, served by the dashboard
// (apps/admin/app/manifest.ts); the student export links it and ships none of its own. The offline page is generated
// from the messages and the design tokens (src/pwa/assets.ts) and committed in public/, which `expo export` copies to the
// export root (served at /app/). This test keeps the committed file equal to the generator. After changing a message or
// a token, regenerate it with:
//   UPDATE_PWA_FILES=1 pnpm --filter mobile exec jest pwa-files
import { darkColors, lightColors } from '@awrad/design-tokens';
import fs from 'node:fs';
import path from 'node:path';
import { act, createElement } from 'react';
import { createRoot } from 'test-renderer';

import Root from '../app/+html';
import { ar } from '../src/messages/ar';
import { offlinePageHtml, PWA_PATHS, STUDENT_BASE, THEME_COLORS } from '../src/pwa/assets';

jest.mock('expo-router/html', () => ({
  ScrollViewStyleReset: () => null,
  useServerDocumentContext: () => ({ htmlAttributes: {}, bodyAttributes: {}, headNodes: null, bodyNodes: null }),
}));

const APP = path.join(__dirname, '..');
const PUBLIC = path.join(APP, 'public');
/** The dashboard's static files, served at the site root (Next serves apps/admin/public). */
const ROOT_PUBLIC = path.join(APP, '..', 'admin', 'public');

/** The committed file behind a student web URL: the export root is served at STUDENT_BASE. */
function publicFile(url: string): string {
  expect(url.startsWith(`${STUDENT_BASE}/`)).toBe(true);
  return path.join(PUBLIC, url.slice(STUDENT_BASE.length));
}

/** The props of every `<type>` the root document (app/+html.tsx) renders. */
function tagsOf(type: string): Array<Record<string, unknown>> {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot();
  act(() => root.render(createElement(Root, null, createElement('div'))));
  // Void tags carry no children; the props are the tag's attributes.
  const found = root.container.queryAll((n) => n.type === type).map((n) => ({ ...(n.props as Record<string, unknown>) }));
  act(() => root.unmount());
  return found;
}

/** A PNG's pixel size and colour type from its IHDR chunk. */
function png(file: string) {
  const buf = fs.readFileSync(file);
  return { signature: buf.subarray(1, 4).toString('latin1'), width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), colorType: buf[25] };
}

describe('base path', () => {
  it('is /app, and the export is built with it (app.json experiments.baseUrl)', () => {
    expect(STUDENT_BASE).toBe('/app');
    const appJson = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')) as { expo: { experiments?: { baseUrl?: string } } };
    expect(appJson.expo.experiments?.baseUrl).toBe(STUDENT_BASE);
  });

  it('holds the offline page and its icon (the worker precaches them under its scope)', () => {
    expect(PWA_PATHS.offline).toBe('/app/offline.html');
    expect(PWA_PATHS.icon192).toBe('/app/icons/icon-192.png');
  });
});

describe('one manifest for the site', () => {
  it('the student export ships no manifest of its own', () => {
    expect(fs.existsSync(path.join(PUBLIC, 'manifest.webmanifest'))).toBe(false);
  });

  it('the head links the root manifest and the root apple-touch-icon; the bar colours and iOS tags stay', () => {
    expect(PWA_PATHS.manifest).toBe('/manifest.webmanifest');
    expect(PWA_PATHS.appleTouchIcon).toBe('/icons/apple-touch-icon.png');
    expect(tagsOf('link')).toEqual([
      { rel: 'manifest', href: '/manifest.webmanifest' },
      { rel: 'apple-touch-icon', sizes: '180x180', href: '/icons/apple-touch-icon.png' },
    ]);
    const meta = tagsOf('meta');
    expect(meta.filter((m) => m.name === 'theme-color')).toEqual(
      THEME_COLORS.map(({ color, media }) => ({ name: 'theme-color', content: color, media })),
    );
    expect(meta).toEqual(
      expect.arrayContaining([
        { name: 'apple-mobile-web-app-capable', content: 'yes' },
        { name: 'apple-mobile-web-app-title', content: ar.app.name },
        { name: 'apple-mobile-web-app-status-bar-style', content: 'default' },
      ]),
    );
  });

  it('the root apple-touch-icon is the dashboard\'s: an opaque 180×180 PNG', () => {
    const file = png(path.join(ROOT_PUBLIC, PWA_PATHS.appleTouchIcon));
    expect(file).toEqual({ signature: 'PNG', width: 180, height: 180, colorType: 2 });
  });
});

describe('student web icons', () => {
  it('the offline page\'s icon is an opaque 192×192 PNG under /app', () => {
    expect(png(publicFile(PWA_PATHS.icon192))).toEqual({ signature: 'PNG', width: 192, height: 192, colorType: 2 });
  });
});

describe('offline page', () => {
  const html = offlinePageHtml();

  it('is Arabic (RTL) and says there is no connection, with a retry button', () => {
    expect(html).toMatch(/^<!doctype html>\n<html lang="ar" dir="rtl">/);
    expect(html).toContain(`<title>${ar.app.documentTitle(ar.pwa.offlineTitle)}</title>`);
    expect(html).toContain(`<h1>${ar.pwa.offlineTitle}</h1>`);
    expect(html).toContain(`<p>${ar.pwa.offlineBody}</p>`);
    expect(html).toContain(`>${ar.common.retry}</button>`);
  });

  it('loads its icon from /app, where the worker precached it (the page answers any /app/* URL offline)', () => {
    expect(html).toContain(`<img src="${PWA_PATHS.icon192}"`);
    expect(html.match(/(?:src|href)="[^"]*"/g)).toEqual([`src="${PWA_PATHS.icon192}"`]);
  });

  it('uses the canvas, text and action tokens in both schemes and no other colour', () => {
    const hexes = new Set(html.match(/#[0-9a-f]{6}\b/gi)!.map((h) => h.toLowerCase()));
    const allowed = new Set<string>(
      [lightColors, darkColors].flatMap((c) => [c.bgCanvas, c.textPrimary, c.textSecondary, c.actionPrimary, c.textOnPrimary]),
    );
    expect([...hexes].filter((h) => !allowed.has(h))).toEqual([]);
    expect(html).toContain(darkColors.bgCanvas);
  });

  it('keeps zoom free and fits the phone (no sideways pan, no bounce, safe areas)', () => {
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">');
    expect(html).not.toMatch(/maximum-scale|user-scalable/);
    expect(html).toContain('overscroll-behavior: none');
    expect(html).toContain('env(safe-area-inset-bottom)');
  });
});

describe('committed public/ files', () => {
  it('public/offline.html (served at /app/offline.html) matches the generator', () => {
    const file = publicFile(PWA_PATHS.offline);
    const content = offlinePageHtml();
    if (process.env.UPDATE_PWA_FILES === '1') fs.writeFileSync(file, content);
    expect(fs.readFileSync(file, 'utf8')).toBe(content);
  });
});
