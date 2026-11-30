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

// 0027 (final review I1): an invitation belongs to the account that accepted it (invitations.accepted_by, on delete
// cascade), not to an address. A rename, or a reset that moves a legacy address, changes the address; a permanent
// deletion still takes the invitation (name, role, group) with it, whatever path deletes the account. Only the
// minimal user.delete audit row is left of the person.

let db: pg.Client;
let adminId: string;
let g1: string;
const clients: UserClient[] = [];

async function as(email: string): Promise<UserClient> {
  const client = await clientAs(email);
  clients.push(client);
  return client;
}

async function count(sql: string, params: unknown[] = []): Promise<number> {
  const result = await db.query<{ n: string }>(`select count(*) as n from (${sql}) s`, params);
  return Number(result.rows[0]!.n);
}

/** As manage-user creates an account: the invitation, then the auth user that names it (invitation_id). */
async function createAccount(
  username: string,
  fullName: string,
): Promise<{ id: string; invitationId: string }> {
  const email = `${username}@users.awrad.local`;
  const inv = await db.query<{ id: string }>(
    `insert into invitations (email, full_name, role, group_id, invited_by)
     values ($1, $2, 'student', $3, $4) returning id`,
    [email, fullName, g1, adminId],
  );
  const invitationId = inv.rows[0]!.id;
  const user = await db.query<{ id: string }>(
    'insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id',
    [email, { full_name: fullName, invitation_id: invitationId }],
  );
  const id = user.rows[0]!.id;
  await audit(id, 'user.create', { username, role: 'student', group_id: g1 });
  return { id, invitationId };
}

async function audit(id: string, action: string, diff: object = {}) {
  await db.query(
    `insert into audit_log (actor_id, action, target, diff) values ($1, $2, $3::jsonb, $4::jsonb)`,
    [adminId, action, JSON.stringify({ table: 'profiles', id }), JSON.stringify(diff)],
  );
}

/** As manage-user renames: the sign-in address first, then the username (system context), then the audit row. */
async function rename(id: string, from: string, to: string) {
  await db.query('update auth.users set email = $2 where id = $1', [id, `${to}@users.awrad.local`]);
  await db.query('update profiles set username = $2 where id = $1', [id, to]);
  await audit(id, 'user.username_change', { from, to });
}

/** The account an invitation is recorded as accepted by (null: none). */
async function owner(invitationId: string): Promise<string | null> {
  const found = await db.query<{ accepted_by: string | null }>(
    'select accepted_by from invitations where id = $1',
    [invitationId],
  );
  return found.rows[0]!.accepted_by;
}

async function deleteAsAdmin(id: string) {
  const admin = await as('admin@test');
  await admin.rpc('admin_delete_user', { p_user_id: id });
}

/** Every audit row that still points at the person or names them (their id, a username, or their full name). */
async function auditLeft(id: string, needles: string[]): Promise<string[]> {
  const rows = await db.query<{ action: string }>(
    `select action from audit_log
      where target ->> 'id' = $1
         or exists (select 1 from unnest($2::text[]) n where audit_log.target::text like '%' || n || '%'
                                                         or coalesce(audit_log.diff::text, '') like '%' || n || '%')
      order by id`,
    [id, needles],
  );
  return rows.rows.map((r) => r.action);
}

beforeAll(async () => {
  db = await adminDb();
});

beforeEach(async () => {
  await resetTestData();
  ({ id: g1 } = await createTestGroup('G1'));
  ({ id: adminId } = await createTestUser({
    email: 'admin@test',
    fullName: 'Admin',
    role: 'admin',
  }));
});

afterAll(async () => {
  await Promise.all(clients.map((client) => client.end()));
  await db.end();
});

describe('0027: the invitation belongs to the account that accepted it', () => {
  test('the trigger records who accepted the invitation; a pending one has no one', async () => {
    const { id, invitationId } = await createAccount('acc27', 'طالب مقبول');
    const pending = await db.query<{ id: string }>(
      `insert into invitations (email, full_name) values ('pending27@users.awrad.local', 'معلّق') returning id`,
    );
    expect(await owner(invitationId)).toBe(id);
    expect(await owner(pending.rows[0]!.id)).toBeNull();
  });

  test('rename, then delete: no invitation and no name left, only the minimal user.delete row', async () => {
    const name = 'طالب يُعاد تسميته';
    const { id, invitationId } = await createAccount('ren27', name);
    await rename(id, 'ren27', 'ren27.new');

    await deleteAsAdmin(id);

    expect(await count('select 1 from auth.users where id = $1', [id])).toBe(0);
    expect(await count('select 1 from invitations where id = $1', [invitationId])).toBe(0);
    expect(await count('select 1 from invitations where full_name = $1', [name])).toBe(0);
    expect(await auditLeft(id, ['ren27', name])).toEqual(['user.delete']);
  });

  test('a legacy account healed by a reset, then deleted: no invitation left', async () => {
    // As import-legacy creates it (no invitation_id: the newest pending invitation for the address), then the reset
    // that moves the address to the internal domain (manage-user reset_password).
    const name = 'طالب سابق';
    await db.query(
      `insert into invitations (email, full_name, role, group_id, invited_by)
       values ('legacy-7@legacy.awrad.local', $1, 'student', $2, $3)`,
      [name, g1, adminId],
    );
    const user = await db.query<{ id: string }>(
      'insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id',
      ['legacy-7@legacy.awrad.local', { full_name: name }],
    );
    const id = user.rows[0]!.id;
    await db.query(`update auth.users set email = 'legacy-7@users.awrad.local' where id = $1`, [
      id,
    ]);
    await audit(id, 'user.password_reset');

    await deleteAsAdmin(id);

    expect(await count('select 1 from invitations where full_name = $1', [name])).toBe(0);
    expect(await auditLeft(id, ['legacy-7', name])).toEqual(['user.delete']);
  });

  test('GoTrue deleting a renamed account itself (auth.admin.deleteUser) takes the invitation too', async () => {
    const { id, invitationId } = await createAccount('gt27', 'طالب يحذفه GoTrue');
    await rename(id, 'gt27', 'gt27.new');
    await db.query('delete from auth.users where id = $1', [id]);
    expect(await count('select 1 from invitations where id = $1', [invitationId])).toBe(0);
  });

  test('deleting the new holder of an old address leaves the renamed account’s invitation alone', async () => {
    // A was «ab27» and became «ab27.a»; B was then created as «ab27»: both invitations carry ab27@… .
    const a = await createAccount('ab27', 'الأول');
    await rename(a.id, 'ab27', 'ab27.a');
    const b = await createAccount('ab27', 'الثاني');

    await deleteAsAdmin(b.id);
    expect(await count('select 1 from invitations where id = $1', [b.invitationId])).toBe(0);
    expect(await count('select 1 from invitations where id = $1', [a.invitationId])).toBe(1);

    await deleteAsAdmin(a.id);
    expect(await count('select 1 from invitations where id = $1', [a.invitationId])).toBe(0);
  });

  test('a pending invitation for the current address still goes with the account (as 0012)', async () => {
    const { id } = await createAccount('pend27', 'طالب');
    await db.query(
      `insert into invitations (email, full_name) values ('PEND27@users.awrad.local', 'طالب')`,
    );
    await deleteAsAdmin(id);
    expect(
      await count(`select 1 from invitations where lower(email) = 'pend27@users.awrad.local'`),
    ).toBe(0);
  });
});

describe('0027: accounts accepted before it are linked by the backfill', () => {
  /** Back to the state before 0027: no invitation names its account. */
  const forget = () => db.query('update invitations set accepted_by = null');

  test('links the account each invitation built, renamed or healed, and nothing else', async () => {
    const kept = await createAccount('kept27', 'لم يتغيّر');
    const renamed = await createAccount('old27', 'أُعيدت تسميته');
    await rename(renamed.id, 'old27', 'new27');
    // A then B on the same address (A renamed first): each invitation goes back to its own account.
    const a = await createAccount('same27', 'الأول');
    await rename(a.id, 'same27', 'same27.a');
    const b = await createAccount('same27', 'الثاني');
    // An accepted invitation whose account is long gone, and a pending one: no account to link.
    const orphan = await db.query<{ id: string }>(
      `insert into invitations (email, full_name, accepted_at)
       values ('gone27@users.awrad.local', 'محذوف قديم', now() - interval '3 days') returning id`,
    );
    const pending = await db.query<{ id: string }>(
      `insert into invitations (email, full_name) values ('wait27@users.awrad.local', 'معلّق') returning id`,
    );
    await forget();

    await db.query('select link_accepted_invitations()');

    expect(await owner(kept.invitationId)).toBe(kept.id);
    expect(await owner(renamed.invitationId)).toBe(renamed.id);
    expect(await owner(a.invitationId)).toBe(a.id);
    expect(await owner(b.invitationId)).toBe(b.id);
    expect(await owner(orphan.rows[0]!.id)).toBeNull();
    expect(await owner(pending.rows[0]!.id)).toBeNull();

    // So deleting the account renamed before 0027 now takes its invitation.
    await deleteAsAdmin(renamed.id);
    expect(await count('select 1 from invitations where id = $1', [renamed.invitationId])).toBe(0);
  });

  test('accounts created in one transaction: the address, then the name, tell them apart; equals are left alone', async () => {
    // seed-demo and the like create several accounts in one transaction: their profiles share one created_at.
    const ids: Record<string, { id: string; invitationId: string }> = {};
    await db.query('begin');
    try {
      for (const [username, fullName] of [
        ['tx1', 'اسم أول'],
        ['tx2', 'اسم ثان'],
        ['tx3', 'اسم مكرّر'],
        ['tx4', 'اسم مكرّر'],
      ] as const) {
        ids[username] = await createAccount(username, fullName);
      }
      await db.query('commit');
    } catch (error) {
      await db.query('rollback');
      throw error;
    }
    await rename(ids.tx2!.id, 'tx2', 'tx2.b'); // the name still tells
    await rename(ids.tx3!.id, 'tx3', 'tx3.b'); // tx3 and tx4: same name, both renamed
    await rename(ids.tx4!.id, 'tx4', 'tx4.b');
    await forget();

    await db.query('select link_accepted_invitations()');

    expect(await owner(ids.tx1!.invitationId)).toBe(ids.tx1!.id);
    expect(await owner(ids.tx2!.invitationId)).toBe(ids.tx2!.id);
    expect(await owner(ids.tx3!.invitationId)).toBeNull();
    expect(await owner(ids.tx4!.invitationId)).toBeNull();
  });

  test('an authenticated client cannot call the backfill', async () => {
    const admin = await as('admin@test');
    await expect(admin.rpc('link_accepted_invitations')).rejects.toMatchObject({ code: '42501' });
  });
});
