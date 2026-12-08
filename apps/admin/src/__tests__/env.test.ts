import { afterEach, describe, expect, it, vi } from 'vitest';

import { studentAppUrl } from '@/lib/env';

// The credentials message links the one site (spec §7.1): https://$ADMIN_HOST, a build argument on the server.
describe('studentAppUrl', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is the build argument as given', () => {
    vi.stubEnv('NEXT_PUBLIC_STUDENT_APP_URL', 'https://awrad.example.org');
    expect(studentAppUrl()).toBe('https://awrad.example.org');
  });

  it('fails without it, and the message names the one site, not the old student address', () => {
    vi.stubEnv('NEXT_PUBLIC_STUDENT_APP_URL', '');
    expect(() => studentAppUrl()).toThrow('https://$ADMIN_HOST');
  });
});
