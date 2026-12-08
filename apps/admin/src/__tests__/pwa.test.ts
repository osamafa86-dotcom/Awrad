// @vitest-environment node
// One site for everyone: the dashboard's manifest is the single installed app, «أوراد», opening on the student's today
// (the session gate sends staff on to the dashboard) — a manifest, the viewport and the iOS tags, no zoom lock.
import { darkColors, lightColors } from '@awrad/design-tokens';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import manifest from '../../app/manifest';
import { config } from '../../proxy';
import { ar } from '../messages/ar';

vi.mock('next/font/google', () => ({
  IBM_Plex_Sans_Arabic: () => ({ variable: 'font-plex' }),
  Markazi_Text: () => ({ variable: 'font-markazi' }),
}));

const PUBLIC = path.join(__dirname, '..', '..', 'public');

/** A PNG's pixel size and colour type from its IHDR chunk. */
function png(src: string) {
  const buf = fs.readFileSync(path.join(PUBLIC, src));
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), colorType: buf[25] };
}

describe('dashboard manifest', () => {
  const m = manifest();

  it('installs «أوراد» in Arabic (RTL), standalone, opening on the student\'s today across the whole site', () => {
    expect(m).toMatchObject({
      id: '/',
      name: 'أوراد — مفاتيح العلوم',
      short_name: 'أوراد',
      description: ar.app.tagline,
      lang: 'ar',
      dir: 'rtl',
      start_url: '/app/today',
      scope: '/',
      display: 'standalone',
    });
  });

  it('keeps the installed names apart from the dashboard page title', () => {
    expect(ar.app.installName).toBe('أوراد — مفاتيح العلوم');
    expect(ar.app.installShortName).toBe('أوراد');
    expect(ar.app.title).toBe('أوراد — لوحة الإشراف');
  });

  it('takes its splash and theme colour from the brand token', () => {
    expect(m.background_color).toBe(lightColors.bgBrand);
    expect(m.theme_color).toBe(lightColors.bgBrand);
  });

  it('lists 192/512 icons and a 512 maskable one, opaque PNGs of their declared size', () => {
    expect(m.icons?.map((i) => `${i.sizes} ${i.purpose}`)).toEqual(['192x192 any', '512x512 any', '512x512 maskable']);
    for (const icon of m.icons ?? []) {
      const file = png(icon.src);
      expect(`${file.width}x${file.height}`).toBe(icon.sizes);
      expect(file.colorType).toBe(2);
    }
  });
});

describe('root layout', async () => {
  const { metadata, viewport } = await import('../../app/layout');

  it('fills the screen (viewport-fit cover) and never locks zoom', () => {
    expect(viewport).toMatchObject({ width: 'device-width', initialScale: 1, viewportFit: 'cover' });
    expect(viewport).not.toHaveProperty('maximumScale');
    expect(viewport).not.toHaveProperty('userScalable');
  });

  it('colours the bar above the app like the dashboard header, per scheme', () => {
    expect(viewport.themeColor).toEqual([
      { media: '(prefers-color-scheme: light)', color: lightColors.bgSurface },
      { media: '(prefers-color-scheme: dark)', color: darkColors.bgSurface },
    ]);
  });

  it('names the home-screen app and gives iOS its icon and status bar', () => {
    expect(metadata.appleWebApp).toEqual({ capable: true, title: 'أوراد', statusBarStyle: 'default' });
    expect(metadata.other).toEqual({ 'apple-mobile-web-app-capable': 'yes' });
    expect(metadata.icons).toMatchObject({ apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180' }] });
    expect(png('/icons/apple-touch-icon.png')).toEqual({ width: 180, height: 180, colorType: 2 });
  });
});

describe('role guard (proxy.ts)', () => {
  // The matcher is a path-to-regexp pattern whose only group is a plain regular expression.
  const guarded = (pathname: string) => config.matcher.some((m) => new RegExp(`^${m}$`).test(pathname));

  it('lets the manifest and the icons through signed out (an install must not get the login page)', () => {
    expect(guarded('/manifest.webmanifest')).toBe(false);
    expect(guarded('/icons/icon-192.png')).toBe(false);
    expect(guarded('/icons/apple-touch-icon.png')).toBe(false);
    expect(guarded('/icons/maskable-512.png')).toBe(false);
  });

  it('lets every icon the manifest lists through signed out', () => {
    for (const icon of manifest().icons ?? []) expect(guarded(icon.src), icon.src).toBe(false);
    expect(guarded(manifest().start_url ?? '')).toBe(false);
  });

  it('still guards every page', () => {
    for (const page of ['/', '/students', '/login', '/privacy', '/api/export']) expect(guarded(page)).toBe(true);
  });

  // Spec §7.1/§7.3: Caddy serves the student app at /app; the student app's own gate routes there.
  it('never sees the student app under /app', () => {
    for (const path of ['/app', '/app/', '/app/today', '/app/log/daily/2026-12-01', '/app/sw.js', '/app/_expo/static/js/web/entry-1.js']) {
      expect(guarded(path), path).toBe(false);
    }
  });

  it('still guards a dashboard path that only starts with "app"', () => {
    for (const page of ['/apps', '/application', '/apple-touch']) expect(guarded(page), page).toBe(true);
  });
});
