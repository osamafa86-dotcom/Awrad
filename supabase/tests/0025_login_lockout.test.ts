import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import {
  adminDb,
  clientAs,
  resetTestData,
  seedFixture,
  type Fixture,
  type UserClient,
} from './helpers';

// Sign-in lockout (plan: username + password sign-in, Task 3). GoTrue calls the Postgres hook
// password_verification_attempt after every password check; 10 consecutive failures lock the account for 15
// minutes, and a locked account is refused even with the right password, with GoTrue's wrong-password message.
const LOCK_AFTER_FAILURES = 10;
const LOCK_MINUTES = 15;
const REJECT = {
  decision: 'reject',
  message: 'Invalid login credentials',
  should_logout_user: false,
};
const CONTINUE = { decision: 'continue' };

let db: pg.Client;
let fx: Fixture;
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

/** One password check, as GoTrue reports it to the hook: a single jsonb event. */
async function attempt(userId: string, valid: boolean): Promise<Record<string, unknown>> {
  const result = await db.query<{ out: Record<string, unknown> }>(
    'select password_verification_attempt($1::jsonb) as out',
    [JSON.stringify({ user_id: userId, valid })],
  );
  return result.rows[0]!.out;
}

async function attempts(userId: string, valid: boolean, n: number): Promise<void> {
  for (let i = 0; i < n; i += 1) expect(await attempt(userId, valid)).toEqual(CONTINUE);
}

/** The login_failures row (null = none), with the lock's remaining seconds measured by the database. */
async function record(
  userId: string,
): Promise<{ failures: number; locked: boolean; seconds_left: number | null } | null> {
  const result = await db.query<{ failures: number; locked: boolean; seconds_left: number | null }>(
    `select failures, coalesce(locked_until > now(), false) as locked,
            extract(epoch from locked_until - now())::float8 as seconds_left
       from login_failures where user_id = $1`,
    [userId],
  );
  return result.rows[0] ?? null;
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

async function sessionsOf(userId: string): Promise<number> {
  const result = await db.query('select 1 from auth.sessions where user_id = $1', [userId]);
  return result.rowCount ?? 0;
}

beforeAll(async () => {
  await resetTestData();
  db = await adminDb();
  fx = await seedFixture();
});

beforeEach(async () => {
  await db.query('delete from login_failures');
  await db.query('delete from auth.sessions');
});

afterAll(async () => {
  await Promise.all(clients.map((client) => client.end()));
  await db?.end();
});

describe('0025 lockout hook: 10 consecutive wrong passwords lock the account for 15 minutes', () => {
  test('nine wrong passwords in a row leave the account open', async () => {
    await attempts(fx.p1, false, LOCK_AFTER_FAILURES - 1);
    expect(await record(fx.p1)).toEqual({ failures: 9, locked: false, seconds_left: null });
    expect(await attempt(fx.p1, true)).toEqual(CONTINUE);
  });

  test('the tenth wrong password locks the account for 15 minutes and restarts the count', async () => {
    await attempts(fx.p1, false, LOCK_AFTER_FAILURES);
    const row = await record(fx.p1);
    expect(row).toMatchObject({ failures: 0, locked: true });
    expect(row!.seconds_left).toBeGreaterThan((LOCK_MINUTES - 1) * 60);
    expect(row!.seconds_left).toBeLessThanOrEqual((LOCK_MINUTES + 1) * 60);
  });

  test('while locked, even the right password is refused with the wrong-password message, and nothing is counted', async () => {
    await attempts(fx.p1, false, LOCK_AFTER_FAILURES);
    const before = await record(fx.p1);
    expect(await attempt(fx.p1, true)).toEqual(REJECT);
    expect(await attempt(fx.p1, false)).toEqual(REJECT);
    const after = await record(fx.p1);
    expect(after).toMatchObject({ failures: 0, locked: true });
    // Refused attempts neither count nor extend the lock.
    expect(after!.seconds_left).toBeLessThanOrEqual(before!.seconds_left!);
  });

  test('once the lock has passed, the right password signs in and clears the record', async () => {
    await attempts(fx.p1, false, LOCK_AFTER_FAILURES);
    await db.query(
      `update login_failures set locked_until = now() - interval '1 second' where user_id = $1`,
      [fx.p1],
    );
    expect(await attempt(fx.p1, true)).toEqual(CONTINUE);
    expect(await record(fx.p1)).toBeNull();
  });

  test('once the lock has passed, wrong passwords count again from one', async () => {
    await attempts(fx.p1, false, LOCK_AFTER_FAILURES);
    await db.query(
      `update login_failures set locked_until = now() - interval '1 second' where user_id = $1`,
      [fx.p1],
    );
    expect(await attempt(fx.p1, false)).toEqual(CONTINUE);
    expect(await record(fx.p1)).toMatchObject({ failures: 1, locked: false });
  });

  test('a right password after three failures resets the count', async () => {
    await attempts(fx.p1, false, 3);
    expect(await record(fx.p1)).toMatchObject({ failures: 3 });
    expect(await attempt(fx.p1, true)).toEqual(CONTINUE);
    expect(await record(fx.p1)).toBeNull();
    await attempts(fx.p1, false, 1);
    expect(await record(fx.p1)).toMatchObject({ failures: 1, locked: false });
  });

  test("one account's failures do not touch another's", async () => {
    await attempts(fx.p1, false, LOCK_AFTER_FAILURES);
    expect(await attempt(fx.p2, true)).toEqual(CONTINUE);
    expect(await record(fx.p2)).toBeNull();
  });

  test('a role holding only EXECUTE (as GoTrue’s supabase_auth_admin does) runs the hook without any grant on the table', async () => {
    // The role exists only inside this transaction (the shim has no supabase_auth_admin).
    await db.query('begin');
    try {
      await db.query('create role awrad_test_hook_caller nologin');
      await db.query(
        'grant execute on function password_verification_attempt(jsonb) to awrad_test_hook_caller',
      );
      await db.query('set local role awrad_test_hook_caller');
      await db.query('savepoint direct_read');
      expect((await failure(db.query('select 1 from login_failures'))).code).toBe('42501');
      await db.query('rollback to savepoint direct_read');
      const out = await db.query<{ out: unknown }>(
        'select password_verification_attempt($1::jsonb) as out',
        [JSON.stringify({ user_id: fx.p1, valid: false })],
      );
      expect(out.rows[0]!.out).toEqual(CONTINUE);
      await db.query('reset role');
      expect(await record(fx.p1)).toMatchObject({ failures: 1 });
    } finally {
      await db.query('rollback');
    }
  });
});

describe('0025 login_failures: staff read it, nobody writes it directly', () => {
  async function seedRows(): Promise<void> {
    await db.query(
      `insert into login_failures (user_id, failures, locked_until)
       values ($1, 3, null), ($2, 0, now() + interval '10 minutes')`,
      [fx.p1, fx.p2],
    );
  }

  async function visible(email: string): Promise<string[]> {
    const rows = await (
      await as(email)
    ).query<{ user_id: string }>('select user_id from login_failures order by user_id');
    return rows.rows.map((row) => row.user_id);
  }

  test('the supervisor of G1 sees G1 students only; the supervisor of G2 sees no G1 row', async () => {
    await seedRows();
    expect(await visible('sup1@test')).toEqual([fx.p1]);
    expect(await visible('sup2@test')).toEqual([fx.p2]);
  });

  test('a student sees nothing, not even their own row', async () => {
    await seedRows();
    expect(await visible('p1@test')).toEqual([]);
    expect(await visible('p2@test')).toEqual([]);
  });

  test('the admin sees every row', async () => {
    await seedRows();
    expect(await visible('admin@test')).toEqual([fx.p1, fx.p2].sort());
  });

  test('anon has no privilege on the table at all', async () => {
    await seedRows();
    expect((await failure(asRole('anon', 'select * from login_failures'))).code).toBe('42501');
  });

  test('no API user inserts, updates or deletes rows: not the student, not a supervisor, not the admin', async () => {
    await seedRows();
    for (const email of ['p1@test', 'sup1@test', 'admin@test']) {
      const client = await as(email);
      expect(
        (await failure(client.query('update login_failures set locked_until = null'))).code,
      ).toBe('42501');
      expect((await failure(client.query('delete from login_failures'))).code).toBe('42501');
      expect(
        (
          await failure(
            client.query('insert into login_failures (user_id, failures) values ($1, 0)', [
              fx.sup2,
            ]),
          )
        ).code,
      ).toBe('42501');
    }
    expect(await record(fx.p1)).toMatchObject({ failures: 3 });
    expect(await record(fx.p2)).toMatchObject({ locked: true });
  });

  test('the service role (manage-user) clears a record on a password reset', async () => {
    await seedRows();
    await asRole('service_role', 'delete from login_failures where user_id = $1', [fx.p2]);
    expect(await record(fx.p2)).toBeNull();
    expect(await record(fx.p1)).not.toBeNull();
  });

  test('the row goes with its auth user (cascade)', async () => {
    await seedRows();
    const { id } = (
      await db.query<{ id: string }>(
        `insert into auth.users (email) values ('gone@test') returning id`,
      )
    ).rows[0]!;
    await db.query('insert into login_failures (user_id, failures) values ($1, 2)', [id]);
    await db.query('delete from auth.users where id = $1', [id]);
    expect(await record(id)).toBeNull();
  });
});

describe('0025 login_locked_until: the lock line for staff who can see the student', () => {
  async function lockP1(interval: string): Promise<void> {
    await db.query(
      `insert into login_failures (user_id, failures, locked_until)
       values ($1, 0, now() + $2::interval)`,
      [fx.p1, interval],
    );
  }

  async function lockedUntil(email: string): Promise<Date | null> {
    return (await as(email)).rpc<Date | null>('login_locked_until', { p_user_id: fx.p1 });
  }

  test('the admin and the supervisor of the student group read the end of the lock', async () => {
    await lockP1('10 minutes');
    const stored = (
      await db.query<{ locked_until: Date }>(
        'select locked_until from login_failures where user_id = $1',
        [fx.p1],
      )
    ).rows[0]!.locked_until;
    expect(await lockedUntil('admin@test')).toEqual(stored);
    expect(await lockedUntil('sup1@test')).toEqual(stored);
  });

  test('a supervisor of another group and the student themselves get null', async () => {
    await lockP1('10 minutes');
    expect(await lockedUntil('sup2@test')).toBeNull();
    expect(await lockedUntil('p1@test')).toBeNull();
  });

  test('a lock that has passed, or no record at all, reads as null', async () => {
    expect(await lockedUntil('admin@test')).toBeNull();
    await lockP1('-1 second');
    expect(await lockedUntil('admin@test')).toBeNull();
    await db.query('update login_failures set failures = 4, locked_until = null');
    expect(await lockedUntil('sup1@test')).toBeNull();
  });
});

describe('0025 revoke_user_sessions: ends every session of one user', () => {
  test('the service role deletes that user’s sessions and no one else’s', async () => {
    await db.query('insert into auth.sessions (user_id) values ($1), ($1), ($2)', [fx.p1, fx.p2]);
    expect(await sessionsOf(fx.p1)).toBe(2);
    await asRole('service_role', 'select revoke_user_sessions($1)', [fx.p1]);
    expect(await sessionsOf(fx.p1)).toBe(0);
    expect(await sessionsOf(fx.p2)).toBe(1);
  });

  test('an authenticated user, even the admin, cannot call it; nor can anon', async () => {
    await db.query('insert into auth.sessions (user_id) values ($1)', [fx.p2]);
    for (const email of ['p1@test', 'admin@test']) {
      const error = await failure(
        (await as(email)).rpc('revoke_user_sessions', { p_user_id: fx.p2 }),
      );
      expect(error.code).toBe('42501');
    }
    const anon = await failure(asRole('anon', 'select revoke_user_sessions($1)', [fx.p2]));
    expect(anon.code).toBe('42501');
    expect(await sessionsOf(fx.p2)).toBe(1);
  });
});

describe('0025 privileges on the hook', () => {
  test('password_verification_attempt is not executable by an authenticated user or anon', async () => {
    const event = JSON.stringify({ user_id: fx.p1, valid: true });
    for (const email of ['p1@test', 'admin@test']) {
      const error = await failure(
        (await as(email)).rpc('password_verification_attempt', { event }),
      );
      expect(error.code).toBe('42501');
    }
    const anon = await failure(
      asRole('anon', 'select password_verification_attempt($1::jsonb)', [event]),
    );
    expect(anon.code).toBe('42501');
  });
});
