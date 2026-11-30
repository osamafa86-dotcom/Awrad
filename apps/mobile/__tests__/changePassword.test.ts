import { changePassword } from '../src/lib/changePassword';

const EMAIL = 'anas.t@users.awrad.local';
const MIN = 8;
const ok = { current: 'rk47-mz29', next: 'a-new-secret', confirm: 'a-new-secret' };

function fake(opts: { signIn?: unknown; update?: unknown } = {}) {
  const signInWithPassword = jest.fn(async (args: { email: string; password: string }) => {
    void args;
    const r = opts.signIn ?? { data: {}, error: null };
    if (typeof r === 'function') return (r as () => never)();
    return r;
  });
  const updateUser = jest.fn(async (args: { password: string }) => {
    void args;
    const r = opts.update ?? { data: {}, error: null };
    if (typeof r === 'function') return (r as () => never)();
    return r;
  });
  return { auth: { signInWithPassword, updateUser } as never, signInWithPassword, updateUser };
}

const failure = (status: number) => ({ data: {}, error: { name: 'AuthApiError', status } });

describe('changePassword', () => {
  it('rejects leading or trailing whitespace in the new password first, with no request', async () => {
    for (const next of [' a-new-secret', 'a-new-secret ', 'a-new-secret\n']) {
      const { auth, signInWithPassword, updateUser } = fake();
      await expect(changePassword(auth, EMAIL, { ...ok, next, confirm: 'other' }, MIN)).resolves.toEqual({
        ok: false,
        error: 'SPACES',
      });
      expect(signInWithPassword).not.toHaveBeenCalled();
      expect(updateUser).not.toHaveBeenCalled();
    }
  });

  it('rejects a password shorter than the minimum before comparing the confirmation, with no request', async () => {
    const { auth, signInWithPassword, updateUser } = fake();
    await expect(changePassword(auth, EMAIL, { ...ok, next: 'short12', confirm: 'nope' }, MIN)).resolves.toEqual({
      ok: false,
      error: 'TOO_SHORT',
    });
    expect(signInWithPassword).not.toHaveBeenCalled();
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('accepts a password of exactly the minimum length', async () => {
    const { auth, updateUser } = fake();
    await expect(changePassword(auth, EMAIL, { ...ok, next: '12345678', confirm: '12345678' }, MIN)).resolves.toEqual({
      ok: true,
    });
    expect(updateUser).toHaveBeenCalledTimes(1);
  });

  it('rejects a confirmation that differs, with no request', async () => {
    const { auth, signInWithPassword, updateUser } = fake();
    await expect(changePassword(auth, EMAIL, { ...ok, confirm: 'a-new-secreT' }, MIN)).resolves.toEqual({
      ok: false,
      error: 'MISMATCH',
    });
    expect(signInWithPassword).not.toHaveBeenCalled();
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('re-checks the current password with the account address; a 400 is WRONG_CURRENT and nothing is updated', async () => {
    const { auth, signInWithPassword, updateUser } = fake({ signIn: failure(400) });
    await expect(changePassword(auth, EMAIL, ok, MIN)).resolves.toEqual({ ok: false, error: 'WRONG_CURRENT' });
    expect(signInWithPassword).toHaveBeenCalledWith({ email: EMAIL, password: 'rk47-mz29' });
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('any 4xx but 429 on the re-check is WRONG_CURRENT (a lock must look like a wrong password)', async () => {
    for (const status of [400, 401, 403, 422]) {
      const { auth, updateUser } = fake({ signIn: failure(status) });
      await expect(changePassword(auth, EMAIL, ok, MIN)).resolves.toEqual({ ok: false, error: 'WRONG_CURRENT' });
      expect(updateUser).not.toHaveBeenCalled();
    }
  });

  it('429 on the re-check is RATE_LIMITED', async () => {
    const { auth, updateUser } = fake({ signIn: failure(429) });
    await expect(changePassword(auth, EMAIL, ok, MIN)).resolves.toEqual({ ok: false, error: 'RATE_LIMITED' });
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('trims the current password before the re-check', async () => {
    const { auth, signInWithPassword } = fake();
    await changePassword(auth, EMAIL, { ...ok, current: ' rk47-mz29\n' }, MIN);
    expect(signInWithPassword).toHaveBeenCalledWith({ email: EMAIL, password: 'rk47-mz29' });
  });

  it('a network or server failure of the re-check is FAILED, and nothing is updated', async () => {
    for (const signIn of [failure(500), { data: {}, error: { name: 'AuthRetryableFetchError', status: 0 } }]) {
      const { auth, updateUser } = fake({ signIn });
      await expect(changePassword(auth, EMAIL, ok, MIN)).resolves.toEqual({ ok: false, error: 'FAILED' });
      expect(updateUser).not.toHaveBeenCalled();
    }
  });

  it('a 422 from the update (same or weak password) is SAME_PASSWORD, not a connection problem', async () => {
    const { auth } = fake({ update: failure(422) });
    await expect(changePassword(auth, EMAIL, ok, MIN)).resolves.toEqual({ ok: false, error: 'SAME_PASSWORD' });
  });

  it('any other failing update is FAILED', async () => {
    const { auth } = fake({ update: failure(500) });
    await expect(changePassword(auth, EMAIL, ok, MIN)).resolves.toEqual({ ok: false, error: 'FAILED' });
  });

  it('a thrown network error is FAILED', async () => {
    const boom = () => {
      throw new TypeError('Failed to fetch');
    };
    await expect(changePassword(fake({ signIn: boom }).auth, EMAIL, ok, MIN)).resolves.toEqual({ ok: false, error: 'FAILED' });
    await expect(changePassword(fake({ update: boom }).auth, EMAIL, ok, MIN)).resolves.toEqual({ ok: false, error: 'FAILED' });
  });

  it('on success updates once with the new password and returns ok', async () => {
    const { auth, signInWithPassword, updateUser } = fake();
    await expect(changePassword(auth, EMAIL, ok, MIN)).resolves.toEqual({ ok: true });
    expect(signInWithPassword).toHaveBeenCalledTimes(1);
    expect(updateUser).toHaveBeenCalledTimes(1);
    expect(updateUser).toHaveBeenCalledWith({ password: 'a-new-secret' });
  });
});
