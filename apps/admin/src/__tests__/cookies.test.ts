import { describe, expect, it } from 'vitest';
import { sessionCookieOptions } from '@awrad/supabase-client';

import { adminCookieOptions } from '@/lib/supabase/cookies';

// One session for both apps (spec §7.2): the dashboard writes the very cookie the student web reads.
describe('adminCookieOptions', () => {
  it('is the shared session cookie, https and http alike', () => {
    for (const url of ['https://api.awrad.example', 'http://127.0.0.1:54321']) {
      expect(adminCookieOptions(url)).toEqual(sessionCookieOptions(url));
    }
  });

  it('carries the shared name and is not HttpOnly', () => {
    expect(adminCookieOptions('https://api.awrad.example')).toEqual({
      name: 'sb-awrad-session',
      path: '/',
      sameSite: 'lax',
      secure: true,
      httpOnly: false,
    });
  });
});
