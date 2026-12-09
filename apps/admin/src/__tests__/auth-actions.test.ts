import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = {
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
};
const fetchProfile = vi.fn();
const rpc = vi.fn();

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth, rpc }) }));
vi.mock('@/lib/supabase/profile', () => ({ fetchProfile: (...args: unknown[]) => fetchProfile(...args) }));
// redirect() never returns in Next; model it as a throw carrying the target.
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

import { requestPasswordReset, signIn, signOut } from '@/actions/auth';
import { authErrorText, forgotErrorText } from '@/lib/auth';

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

  // Generated passwords look like fdvg-bp4j; students type them without the hyphen, with a space or a dash in its place,
  // or with a capital first letter (the iOS keyboard).
  describe('a generated password typed another way', () => {
    const sent = () => auth.signInWithPassword.mock.calls.map(([args]) => (args as { password: string }).password);

    it('sends a generated password typed another way in its generated form first: a right one costs no failure', async () => {
      auth.signInWithPassword.mockResolvedValue(granted);
      fetchProfile.mockResolvedValue({ role: 'student', isActive: true, isTracked: true });
      await expect(signIn(null, form({ username: 'anas.t', password: 'FDVG BP4J' }))).resolves.toEqual({
        ok: true,
        to: '/app/today',
      });
      expect(sent()).toEqual(['fdvg-bp4j']);
      expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: 'anas.t@users.awrad.local', password: 'fdvg-bp4j' });
    });

    it.each([
      ['fdvgbp4j', 'fdvg-bp4j'],
      ['Fdvg-bp4j', 'fdvg-bp4j'],
      ['fdvg–bp4j', 'fdvg-bp4j'],
      ['rk47 mz29 qe83', 'rk47-mz29-qe83'],
    ])('%j is sent as %j, and only that', async (typed, generated) => {
      auth.signInWithPassword.mockResolvedValue(granted);
      fetchProfile.mockResolvedValue({ role: 'admin', isActive: true });
      await expect(signIn(null, form({ username: 'admin', password: typed }))).rejects.toThrow(/^REDIRECT \/$/);
      expect(sent()).toEqual([generated]);
    });

    it('when the generated form is refused, the password as typed (normalized) follows: a chosen one that looks generated', async () => {
      auth.signInWithPassword.mockResolvedValueOnce(refused(400)).mockResolvedValueOnce(granted);
      fetchProfile.mockResolvedValue({ role: 'student', isActive: true, isTracked: true });
      await expect(signIn(null, form({ username: 'anas.t', password: 'Rk47mz29' }))).resolves.toEqual({
        ok: true,
        to: '/app/today',
      });
      expect(sent()).toEqual(['rk47-mz29', 'Rk47mz29']);
    });

    it('a wrong password in the generated form gets exactly one request', async () => {
      auth.signInWithPassword.mockResolvedValue(refused(400));
      expect(await signIn(null, form({ username: 'anas.t', password: ' fdvg-bp4j ' }))).toEqual({
        ok: false,
        code: 'INVALID',
      });
      expect(sent()).toEqual(['fdvg-bp4j']);
    });

    it('a wrong password typed another way is INVALID after two requests; one that cannot be generated gets one', async () => {
      auth.signInWithPassword.mockResolvedValue(refused(400));
      expect(await signIn(null, form({ username: 'anas.t', password: 'fdvgbp4j' }))).toEqual({ ok: false, code: 'INVALID' });
      expect(sent()).toEqual(['fdvg-bp4j', 'fdvgbp4j']);
      auth.signInWithPassword.mockClear();
      expect(await signIn(null, form({ username: 'anas.t', password: 'fdvlbp4j' }))).toEqual({ ok: false, code: 'INVALID' });
      expect(sent()).toEqual(['fdvlbp4j']);
    });

    it('the as-typed retry still follows: at most three requests, each password once', async () => {
      auth.signInWithPassword.mockResolvedValue(refused(400));
      expect(await signIn(null, form({ username: 'anas.t', password: 'FDVG BP٤J' }))).toEqual({ ok: false, code: 'INVALID' });
      expect(sent()).toEqual(['fdvg-bp4j', 'FDVG BP4J', 'FDVG BP٤J']);
    });

    it('a 429 on the second request is RATE_LIMITED, with no further request', async () => {
      auth.signInWithPassword.mockResolvedValueOnce(refused(400)).mockResolvedValueOnce(refused(429));
      expect(await signIn(null, form({ username: 'anas.t', password: 'FDVG BP٤J' }))).toEqual({
        ok: false,
        code: 'RATE_LIMITED',
      });
      expect(sent()).toEqual(['fdvg-bp4j', 'FDVG BP4J']);
    });

    it('a 429 or a network failure on the first request is never retried', async () => {
      auth.signInWithPassword.mockResolvedValue(refused(429));
      expect(await signIn(null, form({ username: 'anas.t', password: 'fdvgbp4j' }))).toEqual({
        ok: false,
        code: 'RATE_LIMITED',
      });
      auth.signInWithPassword.mockResolvedValue(refused(0, 'AuthRetryableFetchError'));
      expect(await signIn(null, form({ username: 'anas.t', password: 'fdvgbp4j' }))).toEqual({ ok: false, code: 'NETWORK' });
      expect(sent()).toEqual(['fdvg-bp4j', 'fdvg-bp4j']);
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

    // The student app is not this Next app (Caddy serves /app): a Server Action redirect() there would make Next fetch
    // its RSC payload from its own origin and render the dashboard's 404 under /app/today (findings r1 F1). So the
    // action returns the target, and the form leaves for it with a full navigation (LoginForm).
    const leavesFor = (to: string) => ({ ok: true, to });

    it('a student lands on /app/today: returned for a full navigation, not redirect()ed', async () => {
      await expect(signInAs(student)).resolves.toEqual(leavesFor('/app/today'));
    });

    it('a student whose tracking is paused lands on /app/today too (the notice is there)', async () => {
      await expect(signInAs(pausedStudent)).resolves.toEqual(leavesFor('/app/today'));
    });

    it('a student headed for a dashboard page (next=/students) lands on /app/today, never on the dashboard', async () => {
      await expect(signInAs(student, '/students')).resolves.toEqual(leavesFor('/app/today'));
      await expect(signInAs(student, '/')).resolves.toEqual(leavesFor('/app/today'));
      await expect(signInAs(student, '/unauthorized')).resolves.toEqual(leavesFor('/app/today'));
    });

    it('a student headed for a page of the student app goes there', async () => {
      await expect(signInAs(student, '/app/weekly')).resolves.toEqual(leavesFor('/app/weekly'));
      await expect(signInAs(student, '/app/log/daily/2026-12-01?from=link')).resolves.toEqual(
        leavesFor('/app/log/daily/2026-12-01?from=link'),
      );
      await expect(signInAs(student, '/app')).resolves.toEqual(leavesFor('/app'));
    });

    it('a student never follows an off-site next: it lands on /app/today', async () => {
      await expect(signInAs(student, '//evil.example/app/today')).resolves.toEqual(leavesFor('/app/today'));
      await expect(signInAs(student, 'https://evil.example/app/today')).resolves.toEqual(leavesFor('/app/today'));
    });

    it('staff land on the overview, through redirect() (a page of this app)', async () => {
      await expect(signInAs(admin)).rejects.toThrow(/^REDIRECT \/$/);
      await expect(signInAs(trackedSupervisor)).rejects.toThrow(/^REDIRECT \/$/);
    });

    it('tracked staff headed for the student app go there, by a full navigation too', async () => {
      await expect(signInAs(trackedSupervisor, '/app/today')).resolves.toEqual(leavesFor('/app/today'));
    });

    it('a dashboard path that only starts like the student app (/apps) is not one: redirect()', async () => {
      await expect(signInAs(admin, '/apps')).rejects.toThrow(/^REDIRECT \/apps$/);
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
  it('signs out everywhere, then goes to /login', async () => {
    auth.signOut.mockResolvedValue({ error: null });
    await expect(signOut()).rejects.toThrow('REDIRECT /login');
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(auth.signOut).toHaveBeenCalledWith();
  });

  // Spec §7.4 (sign-out clears the cookies), findings r1 F3: auth-js keeps the session when the server cannot be told,
  // and /login would then send the user straight back, still signed in. This browser signs out anyway.
  it('when the server cannot be told (an error result), ends the session in this browser, then goes to /login', async () => {
    auth.signOut.mockResolvedValueOnce({ error: { name: 'AuthRetryableFetchError', status: 0 } });
    auth.signOut.mockResolvedValueOnce({ error: null });
    await expect(signOut()).rejects.toThrow('REDIRECT /login');
    expect(auth.signOut).toHaveBeenNthCalledWith(2, { scope: 'local' });
  });

  it('when the sign-out throws, ends the session in this browser, then goes to /login', async () => {
    auth.signOut.mockRejectedValueOnce(new Error('fetch failed'));
    auth.signOut.mockResolvedValueOnce({ error: null });
    await expect(signOut()).rejects.toThrow('REDIRECT /login');
    expect(auth.signOut).toHaveBeenNthCalledWith(2, { scope: 'local' });
  });

  it('goes to /login even when Supabase is unreachable altogether', async () => {
    auth.signOut.mockRejectedValue(new Error('fetch failed'));
    await expect(signOut()).rejects.toThrow('REDIRECT /login');
  });
});

describe('requestPasswordReset', () => {
  const ask = (username?: string) => requestPasswordReset(null, form(username === undefined ? {} : { username }));

  it('normalizes the username and asks request_password_reset for it, without a session', async () => {
    rpc.mockResolvedValue({ data: null, error: null, status: 204 });
    expect(await ask('  Anas.T١ ')).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('request_password_reset', { p_username: 'anas.t1' });
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it('answers ok whatever the username, since the database never says whether it exists', async () => {
    rpc.mockResolvedValue({ data: null, error: null, status: 204 });
    expect(await ask('anas.t')).toEqual({ ok: true });
    expect(await ask('no.such.user')).toEqual({ ok: true });
  });

  it('a username that cannot exist is INVALID without a request', async () => {
    for (const username of ['أنس', 'ab', '', '   ', 'a b c', '.dot', undefined]) {
      expect(await ask(username)).toEqual({ ok: false, code: 'INVALID' });
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it('an unreachable server is NETWORK: status 0 (a failed fetch) or a thrown TypeError', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'TypeError: fetch failed', code: '' }, status: 0 });
    expect(await ask('anas.t')).toEqual({ ok: false, code: 'NETWORK' });
    rpc.mockRejectedValue(new TypeError('fetch failed'));
    expect(await ask('anas.t')).toEqual({ ok: false, code: 'NETWORK' });
  });

  it('any other failure is FAILED', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'boom', code: 'XX000' }, status: 500 });
    expect(await ask('anas.t')).toEqual({ ok: false, code: 'FAILED' });
    rpc.mockRejectedValue(new Error('boom'));
    expect(await ask('anas.t')).toEqual({ ok: false, code: 'FAILED' });
  });
});

describe('forgotErrorText', () => {
  it('shows the exact copy for each failure and nothing on success', () => {
    expect(forgotErrorText({ ok: false, code: 'INVALID' })).toBe('اسم المستخدم غير صحيح. اكتبه كما أعطاك إياه مشرفك.');
    expect(forgotErrorText({ ok: false, code: 'NETWORK' })).toBe('تعذّر الاتصال. تحقّق من اتصالك وحاول مرة أخرى.');
    expect(forgotErrorText({ ok: false, code: 'FAILED' })).toBe('تعذّر إرسال الطلب. حاول مرة أخرى بعد قليل.');
    expect(forgotErrorText({ ok: true })).toBeNull();
    expect(forgotErrorText(null)).toBeNull();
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
    expect(authErrorText({ ok: true, to: '/app/today' })).toBeNull();
    expect(authErrorText(null)).toBeNull();
  });
});
