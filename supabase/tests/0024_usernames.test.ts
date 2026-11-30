import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import {
  adminDb,
  clientAs,
  createTestGroup,
  createTestUser,
  resetTestData,
  type UserClient,
} from './helpers';

let db: pg.Client;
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

async function usernameOf(email: string): Promise<string | undefined> {
  const found = await db.query<{ username: string }>(
    'select p.username from profiles p join auth.users u on u.id = p.id where u.email = $1',
    [email.toLowerCase()],
  );
  return found.rows[0]?.username;
}

beforeAll(async () => {
  db = await adminDb();
});

beforeEach(async () => {
  await resetTestData();
});

afterAll(async () => {
  await Promise.all(clients.map((client) => client.end()));
  await db.end();
});

describe('usernames derived from a plain email', () => {
  test('local part is lowercased and invalid character runs become one dot', async () => {
    await createTestUser({ email: 'Mixed.Case+tag@test.example', fullName: 'A', role: 'student' });
    expect(await usernameOf('mixed.case+tag@test.example')).toBe('mixed.case.tag');
  });

  test('a taken name gets the next numeric suffix', async () => {
    await createTestUser({ email: 'Mixed.Case+tag@test.example', fullName: 'A', role: 'student' });
    await createTestUser({ email: 'mixed.case.tag@other.example', fullName: 'B', role: 'student' });
    expect(await usernameOf('mixed.case.tag@other.example')).toBe('mixed.case.tag-2');
  });

  test('a short local part is padded with zeros to three characters', async () => {
    await createTestUser({ email: 'ab@x.example', fullName: 'A', role: 'student' });
    expect(await usernameOf('ab@x.example')).toBe('ab0');
  });

  test('a long local part is cut to 30 characters and the suffix keeps the total within 30', async () => {
    const long = 'a'.repeat(40);
    await createTestUser({ email: `${long}@x.example`, fullName: 'A', role: 'student' });
    await createTestUser({ email: `${long}@y.example`, fullName: 'B', role: 'student' });
    expect(await usernameOf(`${long}@x.example`)).toBe('a'.repeat(30));
    expect(await usernameOf(`${long}@y.example`)).toBe(`${'a'.repeat(28)}-2`);
  });
});

describe('internal addresses', () => {
  test('the local part of an internal address is the username, exactly', async () => {
    await createTestUser({ email: 'anas.t@users.awrad.local', fullName: 'Anas', role: 'student' });
    expect(await usernameOf('anas.t@users.awrad.local')).toBe('anas.t');
  });

  test('a collision with an existing username fails with unique_violation and leaves no half-created rows', async () => {
    await createTestUser({ email: 'sara@test.example', fullName: 'Sara', role: 'student' });
    expect(await usernameOf('sara@test.example')).toBe('sara');
    await db.query(
      `insert into invitations (email, full_name, role) values ('sara@users.awrad.local', 'Sara 2', 'student')`,
    );
    const error = await failure(
      db.query(`insert into auth.users (email) values ('sara@users.awrad.local')`),
    );
    expect(error.code).toBe('23505');
    const users = await db.query(`select 1 from auth.users where email = 'sara@users.awrad.local'`);
    expect(users.rowCount).toBe(0);
    const open = await db.query(
      `select 1 from invitations where email = 'sara@users.awrad.local' and accepted_at is null`,
    );
    expect(open.rowCount).toBe(1);
    const profiles = await db.query('select 1 from profiles');
    expect(profiles.rowCount).toBe(1);
  });
});

describe('the invitation an account is built from', () => {
  const EMAIL = 'race@users.awrad.local';

  /** A pending (or accepted) invitation created `ageMinutes` ago; returns its id. */
  async function invite(opts: {
    email?: string;
    fullName: string;
    role: 'student' | 'supervisor' | 'admin';
    groupId?: string | null;
    ageMinutes: number;
    accepted?: boolean;
  }): Promise<string> {
    const found = await db.query<{ id: string }>(
      `insert into invitations (email, full_name, role, group_id, created_at, accepted_at)
       values ($1, $2, $3, $4, now() - make_interval(mins => $5),
               case when $6 then now() end)
       returning id`,
      [
        opts.email ?? EMAIL,
        opts.fullName,
        opts.role,
        opts.groupId ?? null,
        opts.ageMinutes,
        opts.accepted ?? false,
      ],
    );
    return found.rows[0]!.id;
  }

  /** Inserts the auth user as GoTrue would, then reads back the profile the trigger built. */
  async function signUp(meta: Record<string, unknown>) {
    const user = await db.query<{ id: string }>(
      'insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id',
      [EMAIL, meta],
    );
    const profile = await db.query<{
      full_name: string;
      role: string;
      group_id: string | null;
      is_active: boolean;
      username: string;
    }>('select full_name, role, group_id, is_active, username from profiles where id = $1', [
      user.rows[0]!.id,
    ]);
    return profile.rows[0]!;
  }

  async function pending(): Promise<string[]> {
    const rows = await db.query<{ id: string }>(
      'select id from invitations where accepted_at is null order by created_at',
    );
    return rows.rows.map((r) => r.id);
  }

  let g1: string;
  beforeEach(async () => {
    ({ id: g1 } = await createTestGroup('g1'));
  });

  test('an invitation_id binds the account to that invitation, even when a newer one is pending', async () => {
    // a supervisor's request and, a moment later, an admin's for the same username (the race manage-user closes)
    const older = await invite({
      fullName: 'Student',
      role: 'student',
      groupId: g1,
      ageMinutes: 2,
    });
    const newer = await invite({ fullName: 'Admin', role: 'admin', ageMinutes: 1 });
    expect(await signUp({ full_name: 'Student', invitation_id: older })).toEqual({
      full_name: 'Student',
      role: 'student',
      group_id: g1,
      is_active: true,
      username: 'race',
    });
    expect(await pending()).toEqual([newer]);
  });

  test.each([
    ['the id of another address’s invitation', 'other'],
    ['the id of an accepted invitation', 'accepted'],
    ['an id with no invitation', 'unknown'],
    ['an id that is not a uuid', 'malformed'],
  ] as const)(
    'with %s it builds an inactive student and takes no other invitation',
    async (_name, kind) => {
      const accepted = await invite({
        fullName: 'Old',
        role: 'supervisor',
        groupId: g1,
        ageMinutes: 3,
        accepted: true,
      });
      const other = await invite({
        email: 'someone@users.awrad.local',
        fullName: 'Someone',
        role: 'admin',
        ageMinutes: 2,
      });
      const own = await invite({ fullName: 'Admin', role: 'admin', ageMinutes: 1 });
      const id = {
        other,
        accepted,
        unknown: '99999999-9999-4999-8999-999999999999',
        malformed: 'not-a-uuid',
      }[kind];
      expect(await signUp({ full_name: 'Typed Name', invitation_id: id })).toEqual({
        full_name: 'Typed Name',
        role: 'student',
        group_id: null,
        is_active: false,
        username: 'race',
      });
      expect(await pending()).toEqual([other, own]);
    },
  );

  test('without an invitation_id the newest pending invitation for the address is used, as before', async () => {
    const older = await invite({
      fullName: 'Student',
      role: 'student',
      groupId: g1,
      ageMinutes: 2,
    });
    await invite({ fullName: 'Supervisor', role: 'supervisor', ageMinutes: 1 });
    expect(await signUp({ full_name: 'Supervisor' })).toMatchObject({
      full_name: 'Supervisor',
      role: 'supervisor',
      is_active: true,
    });
    expect(await pending()).toEqual([older]);
  });
});

describe('changing a username', () => {
  test('a student cannot change their own username', async () => {
    await createTestUser({ email: 'stu@test.example', fullName: 'S', role: 'student' });
    const client = await as('stu@test.example');
    const error = await failure(client.query(`update profiles set username = 'other.name'`));
    expect(error.code).toBe('42501');
  });

  test('an admin cannot change a username through the API either', async () => {
    await createTestUser({ email: 'adm@test.example', fullName: 'Ad', role: 'admin' });
    await createTestUser({ email: 'stu@test.example', fullName: 'S', role: 'student' });
    const client = await as('adm@test.example');
    const error = await failure(
      client.query(`update profiles set username = 'other.name' where username = 'stu'`),
    );
    expect(error.code).toBe('42501');
  });

  test('system context (service role, no auth.uid) can rename', async () => {
    await createTestUser({ email: 'stu@test.example', fullName: 'S', role: 'student' });
    await db.query(`update profiles set username = 'renamed.user' where username = 'stu'`);
    expect(await usernameOf('stu@test.example')).toBe('renamed.user');
  });

  test('an admin can still change other protected fields', async () => {
    await createTestUser({ email: 'adm@test.example', fullName: 'Ad', role: 'admin' });
    await createTestUser({ email: 'stu@test.example', fullName: 'S', role: 'student' });
    const client = await as('adm@test.example');
    await client.query(`update profiles set full_name = 'New' where username = 'stu'`);
    const found = await db.query(`select full_name from profiles where username = 'stu'`);
    expect(found.rows[0].full_name).toBe('New');
  });
});

describe('username constraint', () => {
  test.each(['Anas', 'a b', 'ab', '.abc', 'a'.repeat(31)])('rejects %j', async (bad) => {
    await createTestUser({ email: 'stu@test.example', fullName: 'S', role: 'student' });
    const error = await failure(db.query('update profiles set username = $1', [bad]));
    expect(error.code).toBe('23514');
  });

  test('username is not null', async () => {
    await createTestUser({ email: 'stu@test.example', fullName: 'S', role: 'student' });
    const error = await failure(db.query('update profiles set username = null'));
    expect(error.code).toBe('23502');
  });
});

describe('privileges', () => {
  test('an authenticated client cannot call derive_username or backfill_usernames', async () => {
    await createTestUser({ email: 'stu@test.example', fullName: 'S', role: 'student' });
    const client = await as('stu@test.example');
    const a = await failure(client.rpc('derive_username', { p_email: 'stu@test.example' }));
    expect(a.code).toBe('42501');
    const b = await failure(client.rpc('backfill_usernames'));
    expect(b.code).toBe('42501');
  });
});

describe('backfill of pre-existing profiles', () => {
  test('derives in created_at order, suffixes collisions, pads, and satisfies the constraint', async () => {
    await createTestUser({ email: 'z@c.example', fullName: 'Z', role: 'student' });
    await createTestUser({ email: 'bob.x@b.example', fullName: 'B2', role: 'student' });
    await createTestUser({ email: 'Bob.X@a.example', fullName: 'B', role: 'student' });
    // Pretend they pre-date 0024: explicit creation order (Bob.X@a first, then bob.x@b, then z) and no usernames.
    const order = ['Bob.X@a.example', 'bob.x@b.example', 'z@c.example'];
    await db.query('begin');
    try {
      await db.query('alter table profiles alter column username drop not null');
      await db.query('update profiles set username = null');
      for (const [i, email] of order.entries()) {
        await db.query(
          `update profiles set created_at = '2026-01-0${i + 1}T00:00:00Z'
           where id = (select id from auth.users where email = $1)`,
          [email.toLowerCase()],
        );
      }
      await db.query('select backfill_usernames()');
      const rows = await db.query<{ email: string; username: string }>(
        `select u.email, p.username from profiles p join auth.users u on u.id = p.id`,
      );
      const byEmail = Object.fromEntries(rows.rows.map((r) => [r.email, r.username]));
      expect(byEmail).toEqual({
        'bob.x@a.example': 'bob.x',
        'bob.x@b.example': 'bob.x-2',
        'z@c.example': 'z00',
      });
      for (const username of Object.values(byEmail)) {
        expect(username).toMatch(/^[a-z0-9][a-z0-9._-]{2,29}$/);
      }
      // Re-running touches nothing that already has a name.
      await db.query('select backfill_usernames()');
      const again = await db.query('select username from profiles order by username');
      expect(again.rows.map((r) => r.username)).toEqual(['bob.x', 'bob.x-2', 'z00']);
    } finally {
      await db.query('rollback');
    }
  });
});
