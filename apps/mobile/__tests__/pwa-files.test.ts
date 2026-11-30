// PWA brief §A.1/§A.3: the web app's manifest and offline page are generated from the messages and the design tokens
// (src/pwa/assets.ts) and committed in public/, which `expo export` copies to the export root. This test keeps the
// committed files equal to the generator. After changing a message or a token, regenerate them with:
//   UPDATE_PWA_FILES=1 pnpm --filter mobile exec jest pwa-files
import { darkColors, lightColors } from '@awrad/design-tokens';
import fs from 'node:fs';
import path from 'node:path';

import { ar } from '../src/messages/ar';
import { offlinePageHtml, PWA_PATHS, webManifest } from '../src/pwa/assets';

const PUBLIC = path.join(__dirname, '..', 'public');

/** A PNG's pixel size and colour type from its IHDR chunk. */
function png(file: string) {
  const buf = fs.readFileSync(file);
  return { signature: buf.subarray(1, 4).toString('latin1'), width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), colorType: buf[25] };
}

describe('web app manifest', () => {
  const manifest = webManifest();

  it('installs «أوراد» in Arabic (RTL), standalone and portrait, opening on Today', () => {
    expect(manifest).toMatchObject({
      name: ar.pwa.name,
      short_name: ar.app.name,
      description: ar.app.tagline,
      lang: 'ar',
      dir: 'rtl',
      start_url: '/today',
      scope: '/',
      display: 'standalone',
      orientation: 'portrait',
    });
  });

  it('takes the splash and theme colour from the brand token, not a literal', () => {
    expect(manifest.background_color).toBe(lightColors.bgBrand);
    expect(manifest.theme_color).toBe(lightColors.bgBrand);
  });

  it('lists 192 and 512 icons for any use and a 512 maskable one, all opaque PNGs that exist at their size', () => {
    expect(manifest.icons.map((i) => `${i.sizes} ${i.purpose}`)).toEqual(['192x192 any', '512x512 any', '512x512 maskable']);
    for (const icon of [...manifest.icons, { src: PWA_PATHS.appleTouchIcon, sizes: '180x180', type: 'image/png' }]) {
      const file = png(path.join(PUBLIC, icon.src));
      expect(icon.type).toBe('image/png');
      expect(file.signature).toBe('PNG');
      expect(`${file.width}x${file.height}`).toBe(icon.sizes);
      expect(file.colorType).toBe(2); // RGB, no alpha
    }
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
  const files: Record<string, string> = {
    [PWA_PATHS.manifest]: `${JSON.stringify(webManifest(), null, 2)}\n`,
    [PWA_PATHS.offline]: offlinePageHtml(),
  };
  for (const [url, content] of Object.entries(files)) {
    it(`public${url} matches the generator`, () => {
      const file = path.join(PUBLIC, url);
      if (process.env.UPDATE_PWA_FILES === '1') fs.writeFileSync(file, content);
      expect(fs.readFileSync(file, 'utf8')).toBe(content);
    });
  }
});
