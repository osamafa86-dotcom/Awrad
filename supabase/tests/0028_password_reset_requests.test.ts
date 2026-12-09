import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import {
  adminDb,
  clientAs,
  createTestUser,
  resetTestData,
  seedFixture,
  type Fixture,
  type UserClient,
} from './helpers';

// 0028 «نسيت كلمة المرور»: a student who cannot sign in asks from the login page (request_password_reset, anon), and
// the request reaches their supervisor: one row per open request in password_reset_requests, read under the same rule
// as login_failures (the admin, the supervisor of the student's group). login_trouble() lists, for the dashboard, the
// active accounts with an open request, 3+ consecutive wrong passwords, or a lock. The RPC never tells whether the
// username exists. A right password (the sign-in hook) or a reset (manage-user) closes the request.
const RATE_LIMIT_MINUTES = 10;
const CONTINUE = { decision: 'continue' };
const REJECT = {
  decision: 'reject',
  message: 'Invalid login credentials',
  should_logout_user: false,
};

let db: pg.Client;
let fx: Fixture;
/** Extra G1 students: a 3-failure one, a locked one, a 2-failure one; and an inactive one with a request. */
let p3: string;
let p4: string;
let p5: string;
let off: string;
const clients: UserClient[] = [];

async function as(email: string): Promise<UserClient> {
  const client = await clientAs(email);
  clients.push(client);
  return client;
}

async function failure(promise: Promise<unknown>): Promise<{ message: string; code?: string }> {
  try {
    await promise;
  } catch (error) {
    return error as { message: string; code?: string };
  }
  throw new Error('expected the call to fail');
}

/** Runs one statement in a transaction under another database role, the way PostgREST or GoTrue would. */
async function asRole(role: string, sql: string, params: unknown[] = []): Promise<pg.QueryResult> {
  const client = await adminDb();
  try {
    await client.query('begin');
    await client.query(`set local role ${role}`);
    await client.query(`select set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ role }),
    ]);
    const result = await client.query(sql, params);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

/** The login page's call, as anon through PostgREST: what comes back is everything a caller learns. */
async function request(username: string | null): Promise<{ rows: unknown[]; fields: string[] }> {
  const result = await asRole('anon', 'select request_password_reset($1) as out', [username]);
  return { rows: result.rows, fields: result.fields.map((f) => `${f.name}:${f.dataTypeID}`) };
}

async function usernameOf(id: string): Promise<string> {
  const result = await db.query<{ username: string }>(
    'select username from profiles where id = $1',
    [id],
  );
  return result.rows[0]!.username;
}

/** The open request of an account (null = none), with its age in seconds measured by the database. */
async function openRequest(
  userId: string,
): Promise<{ request_count: number; age_seconds: number } | null> {
  const result = await db.query<{ request_count: number; age_seconds: number }>(
    `select request_count, extract(epoch from now() - requested_at)::float8 as age_seconds
       from password_reset_requests where user_id = $1`,
    [userId],
  );
  return result.rows[0] ?? null;
}

async function allRequests(): Promise<string[]> {
  const result = await db.query<{ user_id: string }>(
    'select user_id from password_reset_requests order by user_id',
  );
  return result.rows.map((row) => row.user_id);
}

/** One password check, as GoTrue reports it to the hook. */
async function attempt(userId: string, valid: boolean): Promise<Record<string, unknown>> {
  const result = await db.query<{ out: Record<string, unknown> }>(
    'select password_verification_attempt($1::jsonb) as out',
    [JSON.stringify({ user_id: userId, valid })],
  );
  return result.rows[0]!.out;
}

beforeAll(async () => {
  await resetTestData();
  db = await adminDb();
  fx = await seedFixture();
  const student = (email: string, fullName: string) =>
    createTestUser({ email, fullName, role: 'student', groupId: fx.g1 });
  p3 = (await student('p3@test', 'P3')).id;
  p4 = (await student('p4@test', 'P4')).id;
  p5 = (await student('p5@test', 'P5')).id;
  off = (await student('off@test', 'Off')).id;
  await db.query('update profiles set is_active = false where id = $1', [off]);
});

beforeEach(async () => {
  await db.query('delete from password_reset_requests');
  await db.query('delete from login_failures');
});

afterAll(async () => {
  await Promise.all(clients.map((client) => client.end()));
  await db?.end();
});

describe('0028 request_password_reset: anyone may ask, nobody learns whether the username exists', () => {
  test('anon asks for an active student: one open request, counted once', async () => {
    await request(await usernameOf(fx.p1));
    const row = await openRequest(fx.p1);
    expect(row).toMatchObject({ request_count: 1 });
    expect(row!.age_seconds).toBeLessThan(60);
    expect(await allRequests()).toEqual([fx.p1]);
  });

  test('the username is matched trimmed and lowercased', async () => {
    await request(`  ${(await usernameOf(fx.p2)).toUpperCase()} `);
    expect(await allRequests()).toEqual([fx.p2]);
  });

  test('a signed-in caller may ask too (a phone with a stale session on the login page)', async () => {
    await (
      await as('p2@test')
    ).query('select request_password_reset($1)', [await usernameOf(fx.p1)]);
    expect(await allRequests()).toEqual([fx.p1]);
  });

  test('an unknown, inactive, malformed or over-long username creates nothing, and answers exactly as a real one', async () => {
    const real = await request(await usernameOf(fx.p1));
    await db.query('delete from password_reset_requests');
    // 65 characters that would trim to a real username: the length alone refuses it.
    const overLong = `${' '.repeat(65 - (await usernameOf(fx.p2)).length)}${await usernameOf(fx.p2)}`;
    expect(overLong).toHaveLength(65);
    for (const username of [
      'no.such.user',
      await usernameOf(off),
      'أنس',
      '',
      '   ',
      null,
      overLong,
      'x'.repeat(10_000),
    ]) {
      expect(await request(username)).toEqual(real);
    }
    expect(await allRequests()).toEqual([]);
  });

  test(`a second ask within ${RATE_LIMIT_MINUTES} minutes changes nothing`, async () => {
    const username = await usernameOf(fx.p1);
    await request(username);
    await db.query(
      `update password_reset_requests set requested_at = now() - interval '9 minutes' where user_id = $1`,
      [fx.p1],
    );
    await request(username);
    const row = await openRequest(fx.p1);
    expect(row!.request_count).toBe(1);
    expect(row!.age_seconds).toBeGreaterThan(9 * 60 - 5);
  });

  test(`an ask after ${RATE_LIMIT_MINUTES} minutes refreshes the request and counts it`, async () => {
    const username = await usernameOf(fx.p1);
    await request(username);
    await db.query(
      `update password_reset_requests set requested_at = now() - interval '11 minutes' where user_id = $1`,
      [fx.p1],
    );
    await request(username);
    const row = await openRequest(fx.p1);
    expect(row!.request_count).toBe(2);
    expect(row!.age_seconds).toBeLessThan(60);
  });
});

describe('0028 password_reset_requests: staff read it, nobody writes it directly', () => {
  async function seedRows(): Promise<void> {
    await db.query('insert into password_reset_requests (user_id) values ($1), ($2)', [
      fx.p1,
      fx.p2,
    ]);
  }

  async function visible(email: string): Promise<string[]> {
    const rows = await (
      await as(email)
    ).query<{ user_id: string }>('select user_id from password_reset_requests order by user_id');
    return rows.rows.map((row) => row.user_id);
  }

  test('the supervisor of G1 sees G1 requests only; the supervisor of G2 sees no G1 request', async () => {
    await seedRows();
    expect(await visible('sup1@test')).toEqual([fx.p1]);
    expect(await visible('sup2@test')).toEqual([fx.p2]);
  });

  test("a student sees no other student's request, nor their own", async () => {
    await seedRows();
    expect(await visible('p1@test')).toEqual([]);
    expect(await visible('p2@test')).toEqual([]);
    expect(await visible('p3@test')).toEqual([]);
  });

  test('the admin sees every request', async () => {
    await seedRows();
    expect(await visible('admin@test')).toEqual([fx.p1, fx.p2].sort());
  });

  test('anon has no privilege on the table at all', async () => {
    await seedRows();
    expect((await failure(asRole('anon', 'select * from password_reset_requests'))).code).toBe(
      '42501',
    );
  });

  test('no API user inserts, updates or deletes rows: not the student, not a supervisor, not the admin', async () => {
    await seedRows();
    for (const email of ['p1@test', 'sup1@test', 'admin@test']) {
      const client = await as(email);
      expect(
        (await failure(client.query('update password_reset_requests set request_count = 9'))).code,
      ).toBe('42501');
      expect((await failure(client.query('delete from password_reset_requests'))).code).toBe(
        '42501',
      );
      expect(
        (
          await failure(
            client.query('insert into password_reset_requests (user_id) values ($1)', [p3]),
          )
        ).code,
      ).toBe('42501');
    }
    expect(await allRequests()).toEqual([fx.p1, fx.p2].sort());
  });

  test('the service role (manage-user) closes a request on a password reset', async () => {
    await seedRows();
    await asRole('service_role', 'delete from password_reset_requests where user_id = $1', [fx.p2]);
    expect(await allRequests()).toEqual([fx.p1]);
  });

  test('the request goes with its profile (cascade)', async () => {
    const { id } = await createTestUser({
      email: 'gone@test',
      fullName: 'Gone',
      role: 'student',
      groupId: fx.g1,
    });
    await db.query('insert into password_reset_requests (user_id) values ($1)', [id]);
    await db.query('delete from auth.users where id = $1', [id]);
    expect(await openRequest(id)).toBeNull();
  });
});

describe('0028 login_trouble: who cannot sign in, for the staff who can see them', () => {
  interface Trouble {
    user_id: string;
    full_name: string;
    username: string;
    group_id: string | null;
    requested_at: Date | null;
    request_count: number | null;
    failures: number;
    locked_until: Date | null;
  }

  /**
   * p1 (G1) asked a minute ago and p2 (G2) five minutes ago; p3 (G1) has 3 wrong passwords, p5 (G1) only 2; p4 (G1)
   * is locked; the inactive student asked too.
   */
  async function seedTrouble(): Promise<void> {
    await db.query(
      `insert into password_reset_requests (user_id, requested_at, request_count)
       values ($1, now() - interval '1 minute', 2), ($2, now() - interval '5 minutes', 1),
              ($3, now(), 1)`,
      [fx.p1, fx.p2, off],
    );
    await db.query(
      `insert into login_failures (user_id, failures, locked_until)
       values ($1, 3, null), ($2, 2, null), ($3, 0, now() + interval '12 minutes'),
              ($4, 1, null)`,
      [p3, p5, p4, fx.p1],
    );
  }

  async function trouble(email: string): Promise<Trouble[]> {
    return (await as(email)).rpc<Trouble[]>('login_trouble');
  }

  const ids = (rows: Trouble[]) => rows.map((row) => row.user_id);

  test('the admin sees the requesters, the 3-failure student and the locked one, newest request first', async () => {
    await seedTrouble();
    const rows = await trouble('admin@test');
    expect(ids(rows)).toEqual([fx.p1, fx.p2, p3, p4]);
    const [p1Row, p2Row, p3Row, p4Row] = rows;
    expect(p1Row).toMatchObject({
      full_name: 'P1',
      username: await usernameOf(fx.p1),
      group_id: fx.g1,
      request_count: 2,
      failures: 1,
      locked_until: null,
    });
    expect(p1Row!.requested_at).toBeInstanceOf(Date);
    expect(p2Row).toMatchObject({ group_id: fx.g2, request_count: 1, failures: 0 });
    expect(p3Row).toMatchObject({
      requested_at: null,
      request_count: null,
      failures: 3,
      locked_until: null,
    });
    expect(p4Row).toMatchObject({ requested_at: null, failures: 0 });
    expect(p4Row!.locked_until!.getTime()).toBeGreaterThan(Date.now());
  });

  test('a 2-failure student is not listed, nor an inactive account with a request, nor a lock that has passed', async () => {
    await seedTrouble();
    await db.query(
      `update login_failures set locked_until = now() - interval '1 second' where user_id = $1`,
      [p4],
    );
    const rows = await trouble('admin@test');
    expect(ids(rows)).not.toContain(p5);
    expect(ids(rows)).not.toContain(off);
    expect(ids(rows)).not.toContain(p4);
  });

  test('with no request, failures sort the rest: most wrong passwords first', async () => {
    await db.query(
      `insert into login_failures (user_id, failures, locked_until) values ($1, 3, null), ($2, 7, null)`,
      [p3, p5],
    );
    expect(ids(await trouble('admin@test'))).toEqual([p5, p3]);
  });

  test('each supervisor sees their own groups only', async () => {
    await seedTrouble();
    expect(ids(await trouble('sup1@test'))).toEqual([fx.p1, p3, p4]);
    expect(ids(await trouble('sup2@test'))).toEqual([fx.p2]);
  });

  test('a student sees nobody, not even themselves', async () => {
    await seedTrouble();
    expect(await trouble('p1@test')).toEqual([]);
    expect(await trouble('p3@test')).toEqual([]);
  });

  test('anon cannot call it', async () => {
    expect((await failure(asRole('anon', 'select * from login_trouble()'))).code).toBe('42501');
  });
});

describe('0028 the sign-in hook closes a request', () => {
  test('a right password deletes the open request', async () => {
    await db.query('insert into password_reset_requests (user_id) values ($1), ($2)', [
      fx.p1,
      fx.p2,
    ]);
    expect(await attempt(fx.p1, true)).toEqual(CONTINUE);
    expect(await allRequests()).toEqual([fx.p2]);
  });

  test('a wrong password leaves it open, and so does the right one while the account is locked', async () => {
    await db.query('insert into password_reset_requests (user_id) values ($1)', [fx.p1]);
    expect(await attempt(fx.p1, false)).toEqual(CONTINUE);
    expect(await allRequests()).toEqual([fx.p1]);
    await db.query(
      `update login_failures set locked_until = now() + interval '5 minutes' where user_id = $1`,
      [fx.p1],
    );
    expect(await attempt(fx.p1, true)).toEqual(REJECT);
    expect(await allRequests()).toEqual([fx.p1]);
  });

  test('0025 still holds: the tenth wrong password locks the account and restarts the count', async () => {
    for (let i = 0; i < 10; i += 1) expect(await attempt(fx.p1, false)).toEqual(CONTINUE);
    const row = await db.query<{ failures: number; locked: boolean }>(
      'select failures, locked_until > now() as locked from login_failures where user_id = $1',
      [fx.p1],
    );
    expect(row.rows[0]).toEqual({ failures: 0, locked: true });
    expect(await attempt(fx.p1, true)).toEqual(REJECT);
  });

  test('the hook is still not executable by an authenticated user or anon', async () => {
    const event = JSON.stringify({ user_id: fx.p1, valid: true });
    expect(
      (await failure((await as('admin@test')).rpc('password_verification_attempt', { event })))
        .code,
    ).toBe('42501');
    expect(
      (await failure(asRole('anon', 'select password_verification_attempt($1::jsonb)', [event])))
        .code,
    ).toBe('42501');
  });
});
