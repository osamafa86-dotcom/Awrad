import { requestPasswordReset } from '../src/lib/forgotPassword';

function fake(result: unknown | (() => never)) {
  const rpc = jest.fn(async (fn: string, args: Record<string, unknown>) => {
    void fn;
    void args;
    if (typeof result === 'function') return (result as () => never)();
    return result;
  });
  return { client: { rpc } as never, rpc };
}

const done = { data: null, error: null, status: 204 };

describe('requestPasswordReset', () => {
  it('normalizes the username and asks request_password_reset for it', async () => {
    const { client, rpc } = fake(done);
    await expect(requestPasswordReset(client, '  Anas.T١ ')).resolves.toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('request_password_reset', { p_username: 'anas.t1' });
  });

  it('answers ok whatever the username, since the database never says whether it exists', async () => {
    await expect(requestPasswordReset(fake(done).client, 'no.such.user')).resolves.toEqual({ ok: true });
  });

  it('a username that cannot exist is INVALID without a request', async () => {
    const { client, rpc } = fake(done);
    for (const username of ['أنس', 'ab', '', '   ', 'a b c', '.dot']) {
      await expect(requestPasswordReset(client, username)).resolves.toEqual({ ok: false, error: 'INVALID' });
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it('an unreachable server is NETWORK: status 0 (a failed fetch) or a thrown TypeError', async () => {
    const offline = { data: null, error: { message: 'TypeError: Failed to fetch', code: '' }, status: 0 };
    await expect(requestPasswordReset(fake(offline).client, 'anas.t')).resolves.toEqual({ ok: false, error: 'NETWORK' });
    const thrown = fake(() => {
      throw new TypeError('Failed to fetch');
    });
    await expect(requestPasswordReset(thrown.client, 'anas.t')).resolves.toEqual({ ok: false, error: 'NETWORK' });
  });

  it('any other failure is FAILED', async () => {
    const refused = { data: null, error: { message: 'boom', code: 'XX000' }, status: 500 };
    await expect(requestPasswordReset(fake(refused).client, 'anas.t')).resolves.toEqual({ ok: false, error: 'FAILED' });
    const thrown = fake(() => {
      throw new Error('boom');
    });
    await expect(requestPasswordReset(thrown.client, 'anas.t')).resolves.toEqual({ ok: false, error: 'FAILED' });
  });
});
