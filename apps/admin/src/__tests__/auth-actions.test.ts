import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = {
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
};
const fetchProfile = vi.fn();

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth }) }));
vi.mock('@/lib/supabase/profile', () => ({ fetchProfile: (...args: unknown[]) => fetchProfile(...args) }));
// redirect() never returns in Next; model it as a throw carrying the target.
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

import { signIn, signOut } from '@/actions/auth';
import { authErrorText } from '@/lib/auth';

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

const user = { id: 'u1' };
const granted = { data: { user, session: {} }, error: null };
const refused = (status: number, name = 'AuthApiError') => ({ data: { user: null, session: null }, error: { name, status } });

beforeEach(() => {
  vi.resetAllMocks();
});

describe('signIn', () => {
  it('normalizes the username, trims the password, and asks for the internal address', async () => {
    auth.signInWithPassword.mockResolvedValue(granted);
    fetchProfile.mockResolvedValue({ role: 'admin', isActive: true });
    await expect(signIn(null, form({ username: '  Admin ', password: ' pass-word-2026\n' }))).rejects.toThrow(
      /^REDIRECT \/$/,
    );
    expect(auth.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: 'admin@users.awrad.local', password: 'pass-word-2026' });
  });

  it('reads Arabic-Indic digits in the username as ASCII', async () => {
    auth.signInWithPassword.mockResolvedValue(granted);
    fetchProfile.mockResolvedValue({ role: 'supervisor', isActive: true });
    await expect(signIn(null, form({ username: 'Sup١٢', password: 'secret-pass' }))).rejects.toThrow(/^REDIRECT/);
    expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: 'sup12@users.awrad.local', password: 'secret-pass' });
  });

  it('an invalid username is INVALID without a request', async () => {
    for (const username of ['أنس', 'ab', '', '   ', 'a b c', '.dot']) {
      expect(await signIn(null, form({ username, password: 'secret-pass' }))).toEqual({ ok: false, code: 'INVALID' });
    }
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it('an empty or blank password is INVALID without a request', async () => {
    expect(await signIn(null, form({ username: 'admin', password: ' \n' }))).toEqual({ ok: false, code: 'INVALID' });
    expect(await signIn(null, form({ username: 'admin' }))).toEqual({ ok: false, code: 'INVALID' });
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it('400 is INVALID, and so is any other 4xx but 429 (a locked account reads as a wrong password)', async () => {
    for (const status of [400, 401, 403, 422]) {
      auth.signInWithPassword.mockResolvedValue(refused(status));
      expect(await signIn(null, form({ username: 'admin', password: 'wrong-pass' }))).toEqual({ ok: false, code: 'INVALID' });
    }
    expect(fetchProfile).not.toHaveBeenCalled();
  });

  it('429 is RATE_LIMITED', async () => {
    auth.signInWithPassword.mockResolvedValue(refused(429));
    expect(await signIn(null, form({ username: 'admin', password: 'secret-pass' }))).toEqual({
      ok: false,
      code: 'RATE_LIMITED',
    });
  });

  it('an unreachable server is NETWORK: a retryable fetch error, status 0, or a thrown TypeError', async () => {
    auth.signInWithPassword.mockResolvedValue(refused(0, 'AuthRetryableFetchError'));
    expect(await signIn(null, form({ username: 'admin', password: 'secret-pass' }))).toEqual({ ok: false, code: 'NETWORK' });
    auth.signInWithPassword.mockResolvedValue({ data: { user: null }, error: { name: 'AuthRetryableFetchError' } });
    expect(await signIn(null, form({ username: 'admin', password: 'secret-pass' }))).toEqual({ ok: false, code: 'NETWORK' });
    auth.signInWithPassword.mockRejectedValue(new TypeError('fetch failed'));
    expect(await signIn(null, form({ username: 'admin', password: 'secret-pass' }))).toEqual({ ok: false, code: 'NETWORK' });
  });

  it('anything else is FAILED: a 5xx, an error without a status, or another thrown error', async () => {
    auth.signInWithPassword.mockResolvedValue(refused(500));
    expect(await signIn(null, form({ username: 'admin', password: 'secret-pass' }))).toEqual({ ok: false, code: 'FAILED' });
    auth.signInWithPassword.mockResolvedValue({ data: { user: null }, error: { name: 'AuthUnknownError' } });
    expect(await signIn(null, form({ username: 'admin', password: 'secret-pass' }))).toEqual({ ok: false, code: 'FAILED' });
    auth.signInWithPassword.mockRejectedValue(new Error('boom'));
    expect(await signIn(null, form({ username: 'admin', password: 'secret-pass' }))).toEqual({ ok: false, code: 'FAILED' });
  });

  describe('Arabic-Indic digits in the password', () => {
    const typed = ' ١٢٣٤٥٦٧٨ ';
    const sent = () => auth.signInWithPassword.mock.calls.map(([args]) => (args as { password: string }).password);

    it('sends the password with ASCII digits first', async () => {
      auth.signInWithPassword.mockResolvedValue(granted);
      fetchProfile.mockResolvedValue({ role: 'admin', isActive: true });
      await expect(signIn(null, form({ username: 'admin', password: typed }))).rejects.toThrow(/^REDIRECT \/$/);
      expect(sent()).toEqual(['12345678']);
    });

    it('on a 400, retries once with the digits as typed (a password saved before the fix); that success signs in', async () => {
      auth.signInWithPassword.mockResolvedValueOnce(refused(400)).mockResolvedValueOnce(granted);
      fetchProfile.mockResolvedValue({ role: 'admin', isActive: true });
      await expect(signIn(null, form({ username: 'admin', password: typed }))).rejects.toThrow(/^REDIRECT \/$/);
      expect(sent()).toEqual(['12345678', '١٢٣٤٥٦٧٨']);
      expect(auth.signInWithPassword).toHaveBeenLastCalledWith({ email: 'admin@users.awrad.local', password: '١٢٣٤٥٦٧٨' });
    });

    it('a failing retry is INVALID, after exactly two requests', async () => {
      auth.signInWithPassword.mockResolvedValue(refused(400));
      expect(await signIn(null, form({ username: 'admin', password: typed }))).toEqual({ ok: false, code: 'INVALID' });
      expect(auth.signInWithPassword).toHaveBeenCalledTimes(2);
      expect(fetchProfile).not.toHaveBeenCalled();
    });

    it('a password without Arabic digits gets exactly one request on a 400', async () => {
      auth.signInWithPassword.mockResolvedValueOnce(refused(400)).mockResolvedValueOnce(granted);
      expect(await signIn(null, form({ username: 'admin', password: ' wrong-pass ' }))).toEqual({ ok: false, code: 'INVALID' });
      expect(auth.signInWithPassword).toHaveBeenCalledTimes(1);
    });

    it('429 on the first request is RATE_LIMITED, with no retry', async () => {
      auth.signInWithPassword.mockResolvedValueOnce(refused(429)).mockResolvedValueOnce(granted);
      expect(await signIn(null, form({ username: 'admin', password: typed }))).toEqual({ ok: false, code: 'RATE_LIMITED' });
      expect(auth.signInWithPassword).toHaveBeenCalledTimes(1);
    });
  });

  it('sends staff to a safe next', async () => {
    auth.signInWithPassword.mockResolvedValue(granted);
    fetchProfile.mockResolvedValue({ role: 'admin', isActive: true });
    await expect(signIn(null, form({ username: 'admin', password: 'secret-pass', next: '/reports?w=2' }))).rejects.toThrow(
      /^REDIRECT \/reports\?w=2$/,
    );
    expect(fetchProfile).toHaveBeenCalledWith(expect.anything(), 'u1');
  });

  it('never follows an off-site next, nor back to the login page', async () => {
    auth.signInWithPassword.mockResolvedValue(granted);
    fetchProfile.mockResolvedValue({ role: 'admin', isActive: true });
    await expect(signIn(null, form({ username: 'admin', password: 'secret-pass', next: '/\t/evil.example' }))).rejects.toThrow(
      /^REDIRECT \/$/,
    );
    await expect(signIn(null, form({ username: 'admin', password: 'secret-pass', next: '/login' }))).rejects.toThrow(
      /^REDIRECT \/$/,
    );
  });

  it('applies the role guard itself (a Server Action redirect bypasses proxy.ts)', async () => {
    auth.signInWithPassword.mockResolvedValue(granted);
    fetchProfile.mockResolvedValue({ role: 'admin', isActive: false, isTracked: false });
    await expect(signIn(null, form({ username: 'admin', password: 'secret-pass' }))).rejects.toThrow(
      /^REDIRECT \/unauthorized$/,
    );
    fetchProfile.mockResolvedValue(null);
    await expect(signIn(null, form({ username: 'admin', password: 'secret-pass' }))).rejects.toThrow(
      /^REDIRECT \/unauthorized$/,
    );
    fetchProfile.mockResolvedValue({ role: 'supervisor', isActive: true, isTracked: false });
    await expect(signIn(null, form({ username: 'sup1', password: 'secret-pass', next: '/habits' }))).rejects.toThrow(
      /^REDIRECT \/$/,
    );
  });

  // Spec §7.3: one sign-in page; the role decides where it lands.
  describe('where the role lands', () => {
    const signInAs = (profile: unknown, next?: string) => {
      auth.signInWithPassword.mockResolvedValue(granted);
      fetchProfile.mockResolvedValue(profile);
      return signIn(null, form({ username: 'someone', password: 'secret-pass', ...(next === undefined ? {} : { next }) }));
    };
    const student = { role: 'student', isActive: true, isTracked: true };
    const pausedStudent = { role: 'student', isActive: true, isTracked: false };
    const admin = { role: 'admin', isActive: true, isTracked: false };
    const trackedSupervisor = { role: 'supervisor', isActive: true, isTracked: true };
    const untrackedSupervisor = { role: 'supervisor', isActive: true, isTracked: false };

    it('a student lands on /app/today', async () => {
      await expect(signInAs(student)).rejects.toThrow(/^REDIRECT \/app\/today$/);
    });

    it('a student whose tracking is paused lands on /app/today too (the notice is there)', async () => {
      await expect(signInAs(pausedStudent)).rejects.toThrow(/^REDIRECT \/app\/today$/);
    });

    it('a student headed for a dashboard page (next=/students) lands on /app/today, never on the dashboard', async () => {
      await expect(signInAs(student, '/students')).rejects.toThrow(/^REDIRECT \/app\/today$/);
      await expect(signInAs(student, '/')).rejects.toThrow(/^REDIRECT \/app\/today$/);
      await expect(signInAs(student, '/unauthorized')).rejects.toThrow(/^REDIRECT \/app\/today$/);
    });

    it('a student headed for a page of the student app goes there', async () => {
      await expect(signInAs(student, '/app/weekly')).rejects.toThrow(/^REDIRECT \/app\/weekly$/);
      await expect(signInAs(student, '/app/log/daily/2026-12-01?from=link')).rejects.toThrow(
        /^REDIRECT \/app\/log\/daily\/2026-12-01\?from=link$/,
      );
    });

    it('a student never follows an off-site next: it lands on /app/today', async () => {
      await expect(signInAs(student, '//evil.example/app/today')).rejects.toThrow(/^REDIRECT \/app\/today$/);
      await expect(signInAs(student, 'https://evil.example/app/today')).rejects.toThrow(/^REDIRECT \/app\/today$/);
    });

    it('staff land on the overview', async () => {
      await expect(signInAs(admin)).rejects.toThrow(/^REDIRECT \/$/);
      await expect(signInAs(trackedSupervisor)).rejects.toThrow(/^REDIRECT \/$/);
    });

    it('tracked staff headed for the student app go there', async () => {
      await expect(signInAs(trackedSupervisor, '/app/today')).rejects.toThrow(/^REDIRECT \/app\/today$/);
    });

    it('untracked staff headed for the student app land on the overview instead', async () => {
      await expect(signInAs(untrackedSupervisor, '/app/today')).rejects.toThrow(/^REDIRECT \/$/);
      await expect(signInAs(admin, '/app/settings')).rejects.toThrow(/^REDIRECT \/$/);
    });

    it('an inactive or unreadable account stays on the dashboard (/unauthorized), even when headed for the student app', async () => {
      await expect(signInAs({ ...student, isActive: false }, '/app/today')).rejects.toThrow(/^REDIRECT \/unauthorized$/);
      await expect(signInAs(null, '/app/today')).rejects.toThrow(/^REDIRECT \/unauthorized$/);
    });
  });
});

describe('signOut', () => {
  it('goes to /login even when Supabase is unreachable', async () => {
    auth.signOut.mockRejectedValue(new Error('fetch failed'));
    await expect(signOut()).rejects.toThrow('REDIRECT /login');
  });
});

describe('authErrorText', () => {
  it('shows the exact sign-in copy for each failure and nothing otherwise', () => {
    expect(authErrorText({ ok: false, code: 'INVALID' })).toBe(
      'اسم المستخدم أو كلمة المرور غير صحيحة. إن تكرّر ذلك فتواصل مع مشرفك.',
    );
    expect(authErrorText({ ok: false, code: 'RATE_LIMITED' })).toBe('محاولات كثيرة. انتظر قليلًا ثم حاول مجددًا.');
    expect(authErrorText({ ok: false, code: 'NETWORK' })).toBe('تعذّر الاتصال. تحقّق من اتصالك وحاول مرة أخرى.');
    expect(authErrorText({ ok: false, code: 'FAILED' })).toBe('تعذّر تسجيل الدخول. حاول مرة أخرى بعد قليل.');
    expect(authErrorText({ ok: true })).toBeNull();
    expect(authErrorText(null)).toBeNull();
  });
});
