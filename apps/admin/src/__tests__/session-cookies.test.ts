// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The dashboard's Supabase session cookie is the one shared with the student web (spec §7.2; attributes are covered
// in cookies.test.ts). Both server-side call sites must pass them.
const client = vi.hoisted(() => ({
  createServerClient: vi.fn(() => ({ auth: { getUser: async () => ({ data: { user: null }, error: null }) } })),
}));
vi.mock('@awrad/supabase-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@awrad/supabase-client')>()),
  ...client,
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [], set: () => undefined }) }));

import { proxy } from '../../proxy';
import { adminCookieOptions } from '@/lib/supabase/cookies';
import { createClient } from '@/lib/supabase/server';

beforeEach(() => {
  client.createServerClient.mockClear();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://api.awrad.example');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
});

describe('both server-side call sites pass them', () => {
  it('Server Components and Server Actions (lib/supabase/server)', async () => {
    await createClient();
    expect(client.createServerClient).toHaveBeenCalledWith(
      'https://api.awrad.example',
      'anon',
      expect.anything(),
      adminCookieOptions('https://api.awrad.example'),
    );
  });

  it('the role guard that refreshes the session on every request (proxy.ts)', async () => {
    await proxy(new NextRequest('https://admin.awrad.example/login'));
    expect(client.createServerClient).toHaveBeenCalledWith(
      'https://api.awrad.example',
      'anon',
      expect.anything(),
      adminCookieOptions('https://api.awrad.example'),
    );
  });
});
