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

/** Answers each call with the next result in turn. */
function sequence(...results: unknown[]) {
  let call = 0;
  const signInWithPassword = jest.fn(async (args: { email: string; password: string }): Promise<unknown> => {
    void args;
    return results[Math.min(call++, results.length - 1)];
  });
  return { client: { signInWithPassword } as never, signInWithPassword };
}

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

  describe('Arabic-Indic digits in the password', () => {
    const typed = ' ١٢٣٤٥٦٧٨ ';
    const sent = (calls: Array<[{ password: string }]>) => calls.map(([args]) => args.password);

    it('sends the password with ASCII digits first', async () => {
      const { client, signInWithPassword } = sequence({ data: {}, error: null });
      await expect(signIn(client, 'anas.t', typed)).resolves.toEqual({ ok: true });
      expect(sent(signInWithPassword.mock.calls)).toEqual(['12345678']);
    });

    it('on a 400, retries once with the digits as typed (a password saved before the fix); that success is ok', async () => {
      const { client, signInWithPassword } = sequence(failure(400), { data: {}, error: null });
      await expect(signIn(client, 'anas.t', typed)).resolves.toEqual({ ok: true });
      expect(sent(signInWithPassword.mock.calls)).toEqual(['12345678', '١٢٣٤٥٦٧٨']);
      expect(signInWithPassword.mock.calls[1]![0]).toEqual({ email: 'anas.t@users.awrad.local', password: '١٢٣٤٥٦٧٨' });
    });

    it('a failing retry is INVALID, after exactly two requests', async () => {
      const { client, signInWithPassword } = sequence(failure(400), failure(400));
      await expect(signIn(client, 'anas.t', typed)).resolves.toEqual({ ok: false, error: 'INVALID' });
      expect(signInWithPassword).toHaveBeenCalledTimes(2);
    });

    it('a password without Arabic digits gets exactly one request on a 400', async () => {
      const { client, signInWithPassword } = sequence(failure(400), { data: {}, error: null });
      await expect(signIn(client, 'anas.t', ' rk47-mz29 ')).resolves.toEqual({ ok: false, error: 'INVALID' });
      expect(signInWithPassword).toHaveBeenCalledTimes(1);
    });

    it('drops the invisible isolates a copied password carries', async () => {
      const { client, signInWithPassword } = sequence({ data: {}, error: null });
      await expect(signIn(client, '\u2066anas.t\u2069', '\u2066rk47-mz29\u2069')).resolves.toEqual({ ok: true });
      expect(signInWithPassword).toHaveBeenCalledWith({ email: 'anas.t@users.awrad.local', password: 'rk47-mz29' });
    });

    it('429 on the first request is RATE_LIMITED, with no retry', async () => {
      const { client, signInWithPassword } = sequence(failure(429), { data: {}, error: null });
      await expect(signIn(client, 'anas.t', typed)).resolves.toEqual({ ok: false, error: 'RATE_LIMITED' });
      expect(signInWithPassword).toHaveBeenCalledTimes(1);
    });
  });

  // Generated passwords look like fdvg-bp4j; students type them without the hyphen, with a space or a dash in its
  // place, or with a capital first letter (the iOS keyboard).
  describe('a generated password typed another way', () => {
    const sent = (calls: Array<[{ password: string }]>) => calls.map(([args]) => args.password);

    it('sends it in its generated form first: a right password typed another way costs no failure', async () => {
      const { client, signInWithPassword } = sequence({ data: {}, error: null });
      await expect(signIn(client, 'anas.t', 'FDVG BP4J')).resolves.toEqual({ ok: true });
      expect(sent(signInWithPassword.mock.calls)).toEqual(['fdvg-bp4j']);
      expect(signInWithPassword.mock.calls[0]![0]).toEqual({ email: 'anas.t@users.awrad.local', password: 'fdvg-bp4j' });
    });

    it.each([
      ['fdvgbp4j', 'fdvg-bp4j'],
      ['Fdvg-bp4j', 'fdvg-bp4j'],
      ['fdvg–bp4j', 'fdvg-bp4j'],
      ['fdvgـbp4j', 'fdvg-bp4j'],
      ['rk47 mz29 qe83', 'rk47-mz29-qe83'],
    ])('%j is sent as %j, and only that', async (typed, generated) => {
      const { client, signInWithPassword } = sequence({ data: {}, error: null });
      await expect(signIn(client, 'anas.t', typed)).resolves.toEqual({ ok: true });
      expect(sent(signInWithPassword.mock.calls)).toEqual([generated]);
    });

    it('when the generated form is refused, the password as typed (normalized) follows: a chosen one that looks generated', async () => {
      const { client, signInWithPassword } = sequence(failure(400), { data: {}, error: null });
      await expect(signIn(client, 'anas.t', 'Rk47mz29')).resolves.toEqual({ ok: true });
      expect(sent(signInWithPassword.mock.calls)).toEqual(['rk47-mz29', 'Rk47mz29']);
    });

    it('a wrong password in the generated form gets exactly one request', async () => {
      const { client, signInWithPassword } = sequence(failure(400));
      await expect(signIn(client, 'anas.t', ' fdvg-bp4j ')).resolves.toEqual({ ok: false, error: 'INVALID' });
      expect(sent(signInWithPassword.mock.calls)).toEqual(['fdvg-bp4j']);
    });

    it('a wrong password typed another way is INVALID after two requests; one that cannot be generated gets one', async () => {
      const typedOtherWay = sequence(failure(400));
      await expect(signIn(typedOtherWay.client, 'anas.t', 'fdvgbp4j')).resolves.toEqual({ ok: false, error: 'INVALID' });
      expect(sent(typedOtherWay.signInWithPassword.mock.calls)).toEqual(['fdvg-bp4j', 'fdvgbp4j']);
      const notGenerated = sequence(failure(400));
      await expect(signIn(notGenerated.client, 'anas.t', 'fdvlbp4j')).resolves.toEqual({ ok: false, error: 'INVALID' });
      expect(sent(notGenerated.signInWithPassword.mock.calls)).toEqual(['fdvlbp4j']);
    });

    it('the as-typed retry still follows: at most three requests, each password once', async () => {
      const { client, signInWithPassword } = sequence(failure(400));
      await expect(signIn(client, 'anas.t', 'FDVG BP٤J')).resolves.toEqual({ ok: false, error: 'INVALID' });
      expect(sent(signInWithPassword.mock.calls)).toEqual(['fdvg-bp4j', 'FDVG BP4J', 'FDVG BP٤J']);
    });

    it('a 429 on the second request is RATE_LIMITED, with no further request', async () => {
      const { client, signInWithPassword } = sequence(failure(400), failure(429));
      await expect(signIn(client, 'anas.t', 'FDVG BP٤J')).resolves.toEqual({ ok: false, error: 'RATE_LIMITED' });
      expect(sent(signInWithPassword.mock.calls)).toEqual(['fdvg-bp4j', 'FDVG BP4J']);
    });

    it('a 429 or a network failure on the first request is never retried', async () => {
      const limited = sequence(failure(429));
      await expect(signIn(limited.client, 'anas.t', 'fdvgbp4j')).resolves.toEqual({ ok: false, error: 'RATE_LIMITED' });
      expect(limited.signInWithPassword).toHaveBeenCalledTimes(1);
      const offline = sequence(failure(0, 'AuthRetryableFetchError'));
      await expect(signIn(offline.client, 'anas.t', 'fdvgbp4j')).resolves.toEqual({ ok: false, error: 'NETWORK' });
      expect(offline.signInWithPassword).toHaveBeenCalledTimes(1);
    });
  });
});
