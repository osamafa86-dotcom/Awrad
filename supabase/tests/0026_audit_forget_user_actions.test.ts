import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { adminDb, clientAs, createTestUser, resetTestData, seedFixture, type Fixture } from './helpers';

// 0026: manage-user's audit rows (user.create, user.password_reset, user.username_change; target {table:'profiles', id})
// carry the username, so they go with the profile. Only the minimal user.delete row and other people's rows stay.

let db: pg.Client;
let fx: Fixture;

beforeAll(async () => {
  await resetTestData();
  db = await adminDb();
  fx = await seedFixture();
});

afterAll(async () => {
  await db.end();
});

const insertRows = async (id: string, username: string) => {
  const rows: [string, object][] = [
    ['user.create', { username, role: 'student', group_id: null }],
    ['user.username_change', { from: username, to: `${username}2` }],
    ['user.password_reset', {}],
  ];
  for (const [action, diff] of rows) {
    await db.query(
      `insert into audit_log (actor_id, action, target, diff) values ($1, $2, $3::jsonb, $4::jsonb)`,
      [fx.adminId, action, JSON.stringify({ table: 'profiles', id }), JSON.stringify(diff)],
    );
  }
};

describe('0026_audit_forget_user_actions', () => {
  test("a deleted person's manage-user rows go; user.delete and another person's rows stay", async () => {
    const gone = await createTestUser({ email: 'gone26@test', fullName: 'سيُحذف', role: 'student', groupId: fx.g1 });
    await insertRows(gone.id, 'gone26');
    await insertRows(fx.p2, 'other26');

    const admin = await clientAs('admin@test');
    try {
      await admin.rpc('admin_delete_user', { p_user_id: gone.id });
    } finally {
      await admin.end();
    }

    const left = await db.query<{ action: string }>(
      `select action from audit_log where target ->> 'id' = $1 or diff::text like '%gone26%'`,
      [gone.id],
    );
    expect(left.rows.map((r) => r.action)).toEqual(['user.delete']);
    const others = await db.query<{ action: string }>(
      `select action from audit_log where target ->> 'id' = $1 and action like 'user.%' order by action`,
      [fx.p2],
    );
    expect(others.rows.map((r) => r.action)).toEqual(['user.create', 'user.password_reset', 'user.username_change']);
  });
});
