// The one-site web (spec §7) is the web build outside preview, under /app. Final fix wave B2: a dev server without the
// base path (`expo start --web`) serves the routes at the root, where the student app's /login is this app's own login
// route — so the one-site hand-offs apply only under /app, and elsewhere the web renders as it does without them.
import { Platform } from 'react-native';

import { handOffOnce, isOneSiteWeb, isStudentPath } from '../src/lib/web';

type Win = { location?: unknown };
const win = (globalThis as unknown as { window: Win }).window;
const savedLocation = Object.getOwnPropertyDescriptor(win, 'location');
const savedPreview = process.env.EXPO_PUBLIC_PREVIEW;
let replace: jest.Mock;

function at(pathname: string, search = '') {
  replace = jest.fn();
  Object.defineProperty(win, 'location', { configurable: true, value: { pathname, search, replace } });
}

beforeEach(() => {
  delete process.env.EXPO_PUBLIC_PREVIEW;
  at('/app/today');
});
afterEach(() => {
  jest.restoreAllMocks();
  if (savedLocation) Object.defineProperty(win, 'location', savedLocation);
  else delete win.location;
  if (savedPreview === undefined) delete process.env.EXPO_PUBLIC_PREVIEW;
  else process.env.EXPO_PUBLIC_PREVIEW = savedPreview;
});

describe('isStudentPath: under STUDENT_BASE (/app)', () => {
  it.each(['/app', '/app/', '/app/today', '/app/login', '/app/log/daily/2026-12-01'])('%s is the student app', (path) => {
    expect(isStudentPath(path)).toBe(true);
  });
  it.each(['/', '/login', '/today', '/log/daily/2026-12-01', '/apple', '/application/today', '/APP/today', ''])(
    '%s is not',
    (path) => {
      expect(isStudentPath(path)).toBe(false);
    },
  );
});

describe('isOneSiteWeb', () => {
  it('the web build under /app: the one site', () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    at('/app/login', '?next=%2Fapp%2Fweekly');
    expect(isOneSiteWeb()).toBe(true);
  });

  it.each(['/login', '/today', '/'])('the web outside /app (%s, a dev server without the base path): not the one site', (path) => {
    jest.replaceProperty(Platform, 'OS', 'web');
    at(path);
    expect(isOneSiteWeb()).toBe(false);
  });

  it('the static render (`expo export`, no window) is the production build, served under /app: the one site', () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    jest.replaceProperty(globalThis as unknown as { window: unknown }, 'window', undefined);
    expect(isOneSiteWeb()).toBe(true);
  });

  it('preview mode under /app: not the one site (no dashboard beside it)', () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    process.env.EXPO_PUBLIC_PREVIEW = '1';
    expect(isOneSiteWeb()).toBe(false);
  });

  it('native, whatever the path: not the one site', () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    expect(isOneSiteWeb()).toBe(false);
  });
});

describe('handOffOnce: one hand-off per page, the first wins', () => {
  it('replaces this page with the target (Back does not return to it)', () => {
    expect(handOffOnce('/login?next=%2Fapp%2Ftoday')).toBe(true);
    expect(replace.mock.calls).toEqual([['/login?next=%2Fapp%2Ftoday']]);
  });

  it('a second hand-off on the same page is dropped', () => {
    expect(handOffOnce('/login')).toBe(true);
    expect(handOffOnce('/login?next=%2Fapp%2Flogin')).toBe(false);
    expect(handOffOnce('/')).toBe(false);
    expect(replace.mock.calls).toEqual([['/login']]);
  });

  it('another page (a new document) hands off again', () => {
    handOffOnce('/login');
    const first = replace;
    at('/app/weekly');
    expect(handOffOnce('/')).toBe(true);
    expect(first.mock.calls).toEqual([['/login']]);
    expect(replace.mock.calls).toEqual([['/']]);
  });
});
