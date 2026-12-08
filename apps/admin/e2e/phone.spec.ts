import tokens from '@awrad/design-tokens/tokens.json' with { type: 'json' };
import { expect, test, type Page } from '@playwright/test';

import { ar } from '../src/messages/ar';

import { authFile, hasStack } from './helpers';
import { TEST_USERS } from './users';

// PWA brief §B: the dashboard on a phone — nothing pans sideways (tables scroll in their own box), no field makes iOS
// zoom in, nothing double-tap zooms, nothing bounces, controls clear the notch and the home indicator; and it installs
// to the home screen as the one app «أوراد» (opening on the student's today) without a dashboard service worker. Viewports are set here, so it runs in the mobile project.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'phone checks: once, in the mobile project');
});

const PHONES = [
  { width: 390, height: 844 },
  { width: 360, height: 740 },
] as const;

/** Every reason the page could slide, zoom or bounce on a phone (empty = fits). */
async function phoneProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const vw = window.innerWidth;
    const describe = (el: Element) =>
      `<${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}> ${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40)}`;
    for (const [name, el] of [
      ['document', document.documentElement],
      ['body', document.body],
    ] as const) {
      if (el.scrollWidth > vw) out.push(`${name} scrollWidth ${el.scrollWidth} > ${vw}`);
      const s = getComputedStyle(el);
      if (!['hidden', 'clip'].includes(s.overflowX)) out.push(`${name} overflow-x ${s.overflowX}`);
      if (s.overscrollBehaviorX !== 'none' || s.overscrollBehaviorY !== 'none') out.push(`${name} overscroll-behavior ${s.overscrollBehavior}`);
    }
    /** Inside a box that scrolls sideways itself (the overview grid): may run past the screen. */
    const inSideScroller = (el: Element) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        if (/(auto|scroll)/.test(getComputedStyle(p).overflowX)) return true;
      }
      return false;
    };
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === 'hidden') continue;
      if ((r.x < -1 || r.x + r.width > vw + 1) && !inSideScroller(el)) {
        out.push(`outside the screen [${Math.round(r.x)}, ${Math.round(r.x + r.width)}] of ${vw}: ${describe(el)}`);
      }
    }
    const notText = ['checkbox', 'radio', 'hidden', 'range', 'button', 'submit', 'reset', 'image', 'file', 'color'];
    for (const el of Array.from(document.querySelectorAll('input, textarea, select'))) {
      if (el instanceof HTMLInputElement && notText.includes(el.type)) continue;
      if (el.getClientRects().length === 0) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size < 16) out.push(`text field at ${size}px (iOS zooms in): ${describe(el)}`);
    }
    const controls =
      'a[href], button, input:not([type="hidden"]), textarea, select, [role="button"], [role="link"], [role="tab"], [role="radio"], [role="checkbox"], [role="switch"], [role="combobox"]';
    for (const el of Array.from(document.querySelectorAll(controls))) {
      if (el.getClientRects().length === 0) continue;
      const ta = getComputedStyle(el).touchAction;
      if (!/manipulation|none/.test(ta)) out.push(`touch-action ${ta} (double-tap zoom): ${describe(el)}`);
    }
    return out;
  });
}

async function emulateSafeArea(page: Page, insets: { top: number; bottom: number }) {
  const cdp = await page.context().newCDPSession(page);
  // why: Emulation.setSafeAreaInsetsOverride (Chromium 13x+) is newer than Playwright's protocol typings.
  await (cdp.send as (method: string, params: object) => Promise<unknown>)('Emulation.setSafeAreaInsetsOverride', {
    // eslint-disable-next-line no-restricted-syntax -- why: the protocol's field names (physical screen edges)
    insets: { top: insets.top, bottom: insets.bottom, left: 0, right: 0 },
  });
}

/** iPhone 12–15 insets, content under the status bar too (the strictest case). */
const NOTCH = { top: 47, bottom: 34 } as const;

/** Controls under the status bar at the top of the page, or under the home indicator once scrolled to the end. */
async function underTheBars(page: Page): Promise<string[]> {
  const check = (edge: 'top' | 'bottom') =>
    page.evaluate(
      ({ edge, top, bottom }) => {
        const vh = window.innerHeight;
        const selector = 'a[href], button, input:not([type="hidden"]), textarea, select, [role="button"], [role="link"], h1';
        return Array.from(document.querySelectorAll(selector))
          .filter((el) => {
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0 || r.bottom <= 0 || r.top >= vh) return false;
            return edge === 'top' ? r.top < top - 1 : r.bottom > vh - bottom + 1;
          })
          .map((el) => `${edge}: <${el.tagName.toLowerCase()}> ${(el.textContent ?? '').trim().slice(0, 30)}`);
      },
      { edge, ...NOTCH },
    );
  await page.evaluate(() => window.scrollTo(0, 0));
  const atTop = await check('top');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const atEnd = await check('bottom');
  await page.evaluate(() => window.scrollTo(0, 0));
  return [...atTop, ...atEnd];
}

// ───────────── Tier (a): signed out — runs everywhere ─────────────

const SIGNED_OUT = [
  { name: 'login', url: '/login', heading: ar.auth.loginTitle },
  { name: 'privacy', url: '/privacy', heading: null },
] as const;

for (const viewport of PHONES) {
  test.describe(`signed out at ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport });
    for (const p of SIGNED_OUT) {
      test(`${p.name} fits the phone`, async ({ page }) => {
        await page.goto(p.url);
        const h1 = page.getByRole('heading', { level: 1 });
        await expect(p.heading ? h1.filter({ hasText: p.heading }) : h1.first()).toBeVisible();
        expect(await phoneProblems(page)).toEqual([]);
      });
    }
  });
}

test.describe('signed out, installed (safe areas)', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  for (const p of SIGNED_OUT) {
    test(`${p.name}: controls clear the status bar and the home indicator`, async ({ page }) => {
      await emulateSafeArea(page, NOTCH);
      await page.goto(p.url);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      expect(await underTheBars(page)).toEqual([]);
    });
  }
});

test.describe('installable (PWA §B.1)', () => {
  test('the manifest is served signed out: names, RTL Arabic, standalone from /app/today, token colours, icons', async ({ request }) => {
    const res = await request.get('/manifest.webmanifest', { maxRedirects: 0 });
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('application/manifest+json');
    const manifest = (await res.json()) as Record<string, unknown> & { icons: Array<{ src: string; sizes: string; purpose?: string }> };
    expect(manifest).toMatchObject({
      id: '/',
      name: 'أوراد — مفاتيح العلوم',
      short_name: 'أوراد',
      lang: 'ar',
      dir: 'rtl',
      start_url: '/app/today',
      scope: '/',
      display: 'standalone',
      background_color: tokens.color['bg/brand'].light.hex,
      theme_color: tokens.color['bg/brand'].light.hex,
    });
    expect(manifest.icons.map((i) => `${i.sizes} ${i.purpose ?? 'any'}`)).toEqual(['192x192 any', '512x512 any', '512x512 maskable']);
    for (const icon of manifest.icons) {
      const img = await request.get(icon.src, { maxRedirects: 0 });
      expect(img.status(), icon.src).toBe(200);
      expect(img.headers()['content-type']).toContain('image/png');
    }
  });

  test('the head: manifest, bar colour per scheme, iOS tags and icon; zoom left free', async ({ page, request }) => {
    await page.goto('/login');
    const head = await page.evaluate(() => {
      const meta = (name: string) =>
        Array.from(document.querySelectorAll(`meta[name="${name}"]`)).map((m) => ({ content: m.getAttribute('content'), media: m.getAttribute('media') }));
      return {
        viewport: meta('viewport').map((m) => m.content),
        themeColor: meta('theme-color'),
        capable: meta('mobile-web-app-capable').map((m) => m.content),
        appleCapable: meta('apple-mobile-web-app-capable').map((m) => m.content),
        title: meta('apple-mobile-web-app-title').map((m) => m.content),
        statusBar: meta('apple-mobile-web-app-status-bar-style').map((m) => m.content),
        manifest: Array.from(document.querySelectorAll('link[rel="manifest"]')).map((l) => l.getAttribute('href')),
        touchIcon: Array.from(document.querySelectorAll('link[rel="apple-touch-icon"]')).map((l) => l.getAttribute('href')),
      };
    });
    expect(head.viewport).toHaveLength(1);
    expect(head.viewport[0]).toContain('width=device-width');
    expect(head.viewport[0]).toContain('initial-scale=1');
    expect(head.viewport[0]).toContain('viewport-fit=cover');
    expect(head.viewport[0]).not.toMatch(/maximum-scale|user-scalable/);
    expect(head.themeColor).toEqual([
      { content: tokens.color['bg/surface'].light.hex, media: '(prefers-color-scheme: light)' },
      { content: tokens.color['bg/surface'].dark.hex, media: '(prefers-color-scheme: dark)' },
    ]);
    expect(head.capable).toEqual(['yes']);
    expect(head.appleCapable).toEqual(['yes']);
    expect(head.title).toEqual(['أوراد']);
    expect(head.statusBar).toEqual(['default']);
    expect(head.manifest).toEqual(['/manifest.webmanifest']);
    expect(head.touchIcon).toEqual(['/icons/apple-touch-icon.png']);
    expect((await request.get(head.touchIcon[0]!)).status()).toBe(200);
  });

  test('no service worker: staff data is always fetched live', async ({ page }) => {
    await page.goto('/login');
    await page.waitForLoadState('load');
    expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
  });
});

// ───────────── Tier (b): signed in — needs a Supabase stack ─────────────

const SIGNED_IN: ReadonlyArray<{ name: string; open(p: Page): Promise<void> }> = [
  {
    name: 'overview',
    open: async (p) => {
      await p.goto('/');
      await expect(p.getByRole('table', { name: ar.overview.gridTitle })).toBeVisible();
    },
  },
  {
    name: 'students',
    open: async (p) => {
      await p.goto('/students');
      await expect(p.getByRole('link', { name: TEST_USERS.p1.fullName, exact: true })).toBeVisible();
    },
  },
  {
    name: 'student detail',
    open: async (p) => {
      await p.goto('/students');
      await p.getByRole('link', { name: TEST_USERS.p1.fullName, exact: true }).click();
      await expect(p.getByRole('heading', { level: 1, name: TEST_USERS.p1.fullName })).toBeVisible();
    },
  },
  {
    name: 'new account',
    open: async (p) => {
      await p.goto('/students/new');
      await expect(p.getByLabel(ar.students.newAccount.username, { exact: true })).toBeVisible();
    },
  },
  {
    name: 'attendance',
    open: async (p) => {
      await p.goto('/attendance');
      await expect(p.getByRole('heading', { level: 1 })).toBeVisible();
    },
  },
  {
    name: 'support',
    open: async (p) => {
      await p.goto('/support');
      await expect(p.getByRole('heading', { level: 1 })).toBeVisible();
    },
  },
  {
    name: 'reports',
    open: async (p) => {
      await p.goto('/reports');
      await expect(p.getByRole('heading', { level: 1 })).toBeVisible();
    },
  },
  {
    name: 'account',
    open: async (p) => {
      await p.goto('/account');
      await expect(p.getByLabel(ar.account.password.current, { exact: true })).toBeVisible();
    },
  },
];

test.describe('signed in', () => {
  test.skip(!hasStack, 'needs a Supabase stack');
  test.use({ storageState: authFile('admin') });
  for (const viewport of PHONES) {
    test.describe(`at ${viewport.width}×${viewport.height}`, () => {
      test.use({ viewport });
      for (const s of SIGNED_IN) {
        test(`${s.name} fits the phone (wide tables scroll in their own box)`, async ({ page }) => {
          await s.open(page);
          expect(await phoneProblems(page)).toEqual([]);
        });
      }
    });
  }
  test.describe('installed (safe areas)', () => {
    test.use({ viewport: { width: 390, height: 844 } });
    for (const s of SIGNED_IN) {
      test(`${s.name}: controls clear the status bar and the home indicator`, async ({ page }) => {
        await emulateSafeArea(page, NOTCH);
        await s.open(page);
        expect(await underTheBars(page)).toEqual([]);
      });
    }
  });
});
