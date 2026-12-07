import { changePassword } from '../src/lib/changePassword';

const MIN = 8;

function fake(update: unknown = { data: {}, error: null }) {
  const signInWithPassword = jest.fn();
  const updateUser = jest.fn(async (args: { password: string }) => {
    void args;
    if (typeof update === 'function') return (update as () => never)();
    return update;
  });
  return { auth: { signInWithPassword, updateUser } as never, signInWithPassword, updateUser };
}

const failure = (status: number) => ({ data: {}, error: { name: 'AuthApiError', status } });

describe('changePassword (one field: the new password)', () => {
  it('sets the normalized password (trimmed, Arabic-Indic digits as ASCII) and returns it', async () => {
    const { auth, updateUser } = fake();
    await expect(changePassword(auth, ' ١٢٣٤abcd\n', MIN)).resolves.toEqual({ ok: true, password: '1234abcd' });
    expect(updateUser).toHaveBeenCalledTimes(1);
    expect(updateUser).toHaveBeenCalledWith({ password: '1234abcd' });
  });

  it('keeps the case and everything inside the password', async () => {
    const { auth, updateUser } = fake();
    await changePassword(auth, 'My Secret-Word', MIN);
    expect(updateUser).toHaveBeenCalledWith({ password: 'My Secret-Word' });
  });

  it('checks the length after normalization: empty, blank or short is TOO_SHORT, with no request', async () => {
    for (const next of ['', '   ', 'short12', '  1234567  ', '١٢٣٤٥٦٧']) {
      const { auth, updateUser } = fake();
      await expect(changePassword(auth, next, MIN)).resolves.toEqual({ ok: false, error: 'TOO_SHORT' });
      expect(updateUser).not.toHaveBeenCalled();
    }
  });

  it('accepts exactly the minimum after normalization, spaces around it or not', async () => {
    for (const [next, sent] of [
      ['12345678', '12345678'],
      ['  12345678 ', '12345678'],
      ['١٢٣٤٥٦٧٨', '12345678'],
    ] as const) {
      const { auth, updateUser } = fake();
      await expect(changePassword(auth, next, MIN)).resolves.toEqual({ ok: true, password: sent });
      expect(updateUser).toHaveBeenCalledWith({ password: sent });
    }
  });

  it('a 422 from the update (the same password) is SAME_PASSWORD', async () => {
    await expect(changePassword(fake(failure(422)).auth, 'a-new-secret', MIN)).resolves.toEqual({
      ok: false,
      error: 'SAME_PASSWORD',
    });
  });

  it('a 429 from the update is RATE_LIMITED', async () => {
    await expect(changePassword(fake(failure(429)).auth, 'a-new-secret', MIN)).resolves.toEqual({
      ok: false,
      error: 'RATE_LIMITED',
    });
  });

  it('any other failing update, or a thrown network error, is FAILED', async () => {
    for (const update of [failure(500), failure(401), { data: {}, error: { name: 'AuthRetryableFetchError', status: 0 } }]) {
      await expect(changePassword(fake(update).auth, 'a-new-secret', MIN)).resolves.toEqual({ ok: false, error: 'FAILED' });
    }
    const boom = () => {
      throw new TypeError('Failed to fetch');
    };
    await expect(changePassword(fake(boom).auth, 'a-new-secret', MIN)).resolves.toEqual({ ok: false, error: 'FAILED' });
  });

  it('never signs in again: there is no current-password check', async () => {
    for (const update of [{ data: {}, error: null }, failure(422), failure(429), failure(500)]) {
      const { auth, signInWithPassword } = fake(update);
      await changePassword(auth, 'a-new-secret', MIN);
      expect(signInWithPassword).not.toHaveBeenCalled();
    }
  });
});
