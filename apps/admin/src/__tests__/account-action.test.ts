import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = {
  getUser: vi.fn(),
  signInWithPassword: vi.fn(),
  updateUser: vi.fn(),
};

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth }) }));

import { changePassword } from '@/actions/account';
import { changePasswordErrorText } from '@/lib/account';

const EMAIL = 'sup1@users.awrad.local';
// Staff minimum: 10 characters (MIN_PASSWORD_LENGTH.staff).
const ok = { current: 'rk47-mz29-qe83', next: 'a-new-secret', confirm: 'a-new-secret' };

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};
const failure = (status: number, name = 'AuthApiError') => ({ data: { user: null, session: null }, error: { name, status } });

function noRequest() {
  expect(auth.getUser).not.toHaveBeenCalled();
  expect(auth.signInWithPassword).not.toHaveBeenCalled();
  expect(auth.updateUser).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();
  auth.getUser.mockResolvedValue({ data: { user: { id: 'u1', email: EMAIL } }, error: null });
  auth.signInWithPassword.mockResolvedValue({ data: { user: { id: 'u1' }, session: {} }, error: null });
  auth.updateUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
});

describe('changePassword (the dashboard /account page)', () => {
  it('trims the new password and its confirmation instead of refusing spaces (no SPACES error)', async () => {
    expect(await changePassword(null, form({ ...ok, next: ' a-new-secret\n', confirm: 'a-new-secret ' }))).toEqual({ ok: true });
    expect(auth.updateUser).toHaveBeenCalledWith({ password: 'a-new-secret' });
  });

  it('reads Arabic-Indic digits in the new password and its confirmation as ASCII', async () => {
    expect(await changePassword(null, form({ ...ok, next: '١٢٣٤٥-abcde', confirm: '12345-abcde' }))).toEqual({ ok: true });
    expect(auth.updateUser).toHaveBeenCalledWith({ password: '12345-abcde' });
  });

  it('checks the length after normalization: 9 characters inside spaces are TOO_SHORT, with no request', async () => {
    expect(await changePassword(null, form({ ...ok, next: '  123456789  ', confirm: '  123456789  ' }))).toEqual({
      ok: false,
      code: 'TOO_SHORT',
    });
    noRequest();
  });

  it('a 9-character new password is TOO_SHORT for staff, before the confirmation is compared, with no request', async () => {
    expect(await changePassword(null, form({ ...ok, next: '123456789', confirm: 'nope' }))).toEqual({
      ok: false,
      code: 'TOO_SHORT',
    });
    noRequest();
  });

  it('accepts exactly 10 characters', async () => {
    expect(await changePassword(null, form({ ...ok, next: '1234567890', confirm: '1234567890' }))).toEqual({ ok: true });
    expect(auth.updateUser).toHaveBeenCalledWith({ password: '1234567890' });
  });

  it('rejects a confirmation that differs, with no request', async () => {
    expect(await changePassword(null, form({ ...ok, confirm: 'a-new-secreT' }))).toEqual({ ok: false, code: 'MISMATCH' });
    noRequest();
  });

  it('re-checks the trimmed current password against the session address; a wrong one is WRONG_CURRENT', async () => {
    auth.signInWithPassword.mockResolvedValue(failure(400));
    expect(await changePassword(null, form({ ...ok, current: ' rk47-mz29-qe83\n' }))).toEqual({
      ok: false,
      code: 'WRONG_CURRENT',
    });
    expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: EMAIL, password: 'rk47-mz29-qe83' });
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it('any 4xx but 429 on the re-check is WRONG_CURRENT (a lock must look like a wrong password); 429 is RATE_LIMITED', async () => {
    for (const status of [401, 403, 422]) {
      auth.signInWithPassword.mockResolvedValue(failure(status));
      expect(await changePassword(null, form(ok))).toEqual({ ok: false, code: 'WRONG_CURRENT' });
    }
    auth.signInWithPassword.mockResolvedValue(failure(429));
    expect(await changePassword(null, form(ok))).toEqual({ ok: false, code: 'RATE_LIMITED' });
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  describe('a current password with Arabic-Indic digits', () => {
    const current = ' ١٢٣٤-abcd-xyz ';
    const tried = () => auth.signInWithPassword.mock.calls.map(([args]) => (args as { password: string }).password);

    it('is checked with ASCII digits first, and then the change goes ahead', async () => {
      expect(await changePassword(null, form({ ...ok, current }))).toEqual({ ok: true });
      expect(tried()).toEqual(['1234-abcd-xyz']);
      expect(auth.updateUser).toHaveBeenCalledWith({ password: 'a-new-secret' });
    });

    it('on a 400, is checked once more as typed (a password saved before the fix); that success goes ahead', async () => {
      auth.signInWithPassword.mockResolvedValueOnce(failure(400));
      expect(await changePassword(null, form({ ...ok, current }))).toEqual({ ok: true });
      expect(tried()).toEqual(['1234-abcd-xyz', '١٢٣٤-abcd-xyz']);
      expect(auth.signInWithPassword).toHaveBeenLastCalledWith({ email: EMAIL, password: '١٢٣٤-abcd-xyz' });
      expect(auth.updateUser).toHaveBeenCalledTimes(1);
    });

    it('a failing second check is WRONG_CURRENT, after exactly two checks, and nothing is updated', async () => {
      auth.signInWithPassword.mockResolvedValue(failure(400));
      expect(await changePassword(null, form({ ...ok, current }))).toEqual({ ok: false, code: 'WRONG_CURRENT' });
      expect(auth.signInWithPassword).toHaveBeenCalledTimes(2);
      expect(auth.updateUser).not.toHaveBeenCalled();
    });

    it('without Arabic digits a 400 is one check; a 429 is never retried', async () => {
      auth.signInWithPassword.mockResolvedValue(failure(400));
      expect(await changePassword(null, form(ok))).toEqual({ ok: false, code: 'WRONG_CURRENT' });
      expect(auth.signInWithPassword).toHaveBeenCalledTimes(1);
      auth.signInWithPassword.mockReset();
      auth.signInWithPassword.mockResolvedValue(failure(429));
      expect(await changePassword(null, form({ ...ok, current }))).toEqual({ ok: false, code: 'RATE_LIMITED' });
      expect(auth.signInWithPassword).toHaveBeenCalledTimes(1);
      expect(auth.updateUser).not.toHaveBeenCalled();
    });
  });

  it('a server or network failure of the re-check is FAILED, and nothing is updated', async () => {
    for (const result of [failure(500), failure(0, 'AuthRetryableFetchError')]) {
      auth.signInWithPassword.mockResolvedValue(result);
      expect(await changePassword(null, form(ok))).toEqual({ ok: false, code: 'FAILED' });
    }
    auth.signInWithPassword.mockRejectedValue(new TypeError('fetch failed'));
    expect(await changePassword(null, form(ok))).toEqual({ ok: false, code: 'FAILED' });
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it('without a signed-in user it is FAILED, and no password is checked', async () => {
    auth.getUser.mockResolvedValue({ data: { user: null }, error: { name: 'AuthSessionMissingError', status: 400 } });
    expect(await changePassword(null, form(ok))).toEqual({ ok: false, code: 'FAILED' });
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it('a 422 from the update (same or weak password) is SAME_PASSWORD; any other failure FAILED', async () => {
    auth.updateUser.mockResolvedValue(failure(422));
    expect(await changePassword(null, form(ok))).toEqual({ ok: false, code: 'SAME_PASSWORD' });
    auth.updateUser.mockResolvedValue(failure(500));
    expect(await changePassword(null, form(ok))).toEqual({ ok: false, code: 'FAILED' });
    auth.updateUser.mockRejectedValue(new TypeError('fetch failed'));
    expect(await changePassword(null, form(ok))).toEqual({ ok: false, code: 'FAILED' });
  });

  it('on success updates once with the new password and returns ok', async () => {
    expect(await changePassword(null, form(ok))).toEqual({ ok: true });
    expect(auth.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(auth.updateUser).toHaveBeenCalledTimes(1);
    expect(auth.updateUser).toHaveBeenCalledWith({ password: 'a-new-secret' });
  });
});

describe('changePasswordErrorText', () => {
  it('names the staff minimum in TOO_SHORT and shows nothing for success', () => {
    expect(changePasswordErrorText({ ok: false, code: 'TOO_SHORT' })).toBe(
      'كلمة المرور الجديدة قصيرة: اكتب 10 أحرف على الأقل.',
    );
    expect(changePasswordErrorText({ ok: false, code: 'WRONG_CURRENT' })).toBe('كلمة المرور الحالية غير صحيحة.');
    expect(changePasswordErrorText({ ok: true })).toBeNull();
    expect(changePasswordErrorText(null)).toBeNull();
  });
});
