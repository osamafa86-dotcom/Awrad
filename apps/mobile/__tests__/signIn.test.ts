import { signIn } from '../src/lib/signIn';

function fake(result: unknown | (() => never)) {
  const signInWithPassword = jest.fn(async (args: { email: string; password: string }) => {
    void args;
    if (typeof result === 'function') return (result as () => never)();
    return result;
  });
  return { client: { signInWithPassword } as never, signInWithPassword };
}

const failure = (status: number, name = 'AuthApiError') => ({ data: {}, error: { name, status } });

describe('signIn', () => {
  it('normalizes the username, trims the password and signs in with the internal address', async () => {
    const { client, signInWithPassword } = fake({ data: {}, error: null });
    await expect(signIn(client, '  Anas.T ', ' rk47-mz29\n')).resolves.toEqual({ ok: true });
    expect(signInWithPassword).toHaveBeenCalledWith({ email: 'anas.t@users.awrad.local', password: 'rk47-mz29' });
  });

  it('maps Arabic-Indic digits in the username', async () => {
    const { client, signInWithPassword } = fake({ data: {}, error: null });
    await signIn(client, 'anas١٢', 'rk47-mz29');
    expect(signInWithPassword.mock.calls[0]![0]).toMatchObject({ email: 'anas12@users.awrad.local' });
  });

  it('rejects an invalid username without a request', async () => {
    const { client, signInWithPassword } = fake({ data: {}, error: null });
    await expect(signIn(client, 'أنس', 'rk47-mz29')).resolves.toEqual({ ok: false, error: 'INVALID' });
    expect(signInWithPassword).not.toHaveBeenCalled();
  });

  it('rejects an empty or blank password without a request', async () => {
    const { client, signInWithPassword } = fake({ data: {}, error: null });
    await expect(signIn(client, 'anas.t', '  \n ')).resolves.toEqual({ ok: false, error: 'INVALID' });
    expect(signInWithPassword).not.toHaveBeenCalled();
  });

  it('maps 400 and any other 4xx to INVALID', async () => {
    for (const status of [400, 401, 403, 422]) {
      await expect(signIn(fake(failure(status)).client, 'anas.t', 'x')).resolves.toEqual({ ok: false, error: 'INVALID' });
    }
  });

  it('maps 429 to RATE_LIMITED', async () => {
    await expect(signIn(fake(failure(429)).client, 'anas.t', 'x')).resolves.toEqual({ ok: false, error: 'RATE_LIMITED' });
  });

  it('maps a retryable fetch error, status 0 and a thrown TypeError to NETWORK', async () => {
    const net = { ok: false, error: 'NETWORK' };
    await expect(signIn(fake(failure(0, 'AuthRetryableFetchError')).client, 'anas.t', 'x')).resolves.toEqual(net);
    await expect(signIn(fake({ data: {}, error: { name: 'AuthUnknownError', status: 0 } }).client, 'anas.t', 'x')).resolves.toEqual(net);
    await expect(
      signIn(
        fake(() => {
          throw new TypeError('Failed to fetch');
        }).client,
        'anas.t',
        'x',
      ),
    ).resolves.toEqual(net);
  });

  it('maps a 5xx to FAILED', async () => {
    await expect(signIn(fake(failure(500)).client, 'anas.t', 'x')).resolves.toEqual({ ok: false, error: 'FAILED' });
  });
});
