// One session for both apps (spec §7.2): on web the student app shares the dashboard's session cookie.
const mockCookieClient = jest.fn(() => ({ kind: 'cookie-client' }));
const mockBrowserClient = jest.fn(() => ({ kind: 'storage-client' }));
jest.mock('@awrad/supabase-client', () => ({
  createCookieBrowserClient: mockCookieClient,
  createBrowserClient: mockBrowserClient,
}));

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const KEYS = ['EXPO_PUBLIC_PREVIEW', 'EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY'] as const;

function loadWith(os: string): typeof import('../src/lib/supabase') {
  let mod: typeof import('../src/lib/supabase') | undefined;
  jest.isolateModules(() => {
    const rn = jest.requireActual<typeof import('react-native')>('react-native');
    jest.replaceProperty(rn.Platform, 'OS', os as typeof rn.Platform.OS);
    mod = jest.requireActual<typeof import('../src/lib/supabase')>('../src/lib/supabase');
  });
  return mod!;
}

describe('supabase client per platform', () => {
  const saved = KEYS.map((k) => process.env[k]);

  beforeEach(() => {
    mockCookieClient.mockClear();
    mockBrowserClient.mockClear();
    for (const k of KEYS) delete process.env[k];
    process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(() => {
    KEYS.forEach((k, i) => {
      if (saved[i] === undefined) delete process.env[k];
      else process.env[k] = saved[i];
    });
  });

  it('web: the cookie client, no storage adapter', () => {
    const { supabase } = loadWith('web');
    expect(mockCookieClient).toHaveBeenCalledWith('https://example.supabase.co', 'anon-key');
    expect(mockBrowserClient).not.toHaveBeenCalled();
    expect(supabase).toEqual({ kind: 'cookie-client' });
  });

  it.each(['ios', 'android'])('%s: keeps the encrypted secure store', (os) => {
    const { supabase, nativeStorage } = loadWith(os);
    expect(mockBrowserClient).toHaveBeenCalledWith('https://example.supabase.co', 'anon-key', nativeStorage);
    expect(mockCookieClient).not.toHaveBeenCalled();
    expect(supabase).toEqual({ kind: 'storage-client' });
  });

  it('web in preview mode: still the fake client, never the cookie client', async () => {
    process.env.EXPO_PUBLIC_PREVIEW = '1';
    const { supabase } = loadWith('web');
    expect(mockCookieClient).not.toHaveBeenCalled();
    const { data } = await supabase.auth.getSession();
    expect(data.session?.user.id).toBeTruthy();
  });
});
