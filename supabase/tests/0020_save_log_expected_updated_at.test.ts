import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { adminDb, clientAs, resetTestData, seedFixture, type Fixture, type UserClient } from './helpers';

// QA-05: two tabs or devices on the same day. save_log takes the logs.updated_at the client loaded
// (p_expected_updated_at, '-infinity' = "I saw no log") and refuses a write over a version it never saw.
const H = (suffix: string) => `00000000-0000-4000-8000-0000000000${suffix}`;
const I = (suffix: string) => `00000000-0000-4000-8000-000000000${suffix}`;
const DAILY_TRISTATE = [H('a1'), H('a3'), H('a4'), H('a5')];
const ADHKAR = H('a2');
const ADHKAR_ITEMS = Array.from({ length: 13 }, (_, i) => I(String(101 + i)));

// G1 is Asia/Riyadh: today = Thu 2026-11-26.
const NOW = '2026-11-26T10:00:00Z';
const TODAY = '2026-11-26';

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

function entries(firstStatus = 'done') {
  return [
    ...DAILY_TRISTATE.map((habit_id, i) => ({ habit_id, status: i === 0 ? firstStatus : 'done' })),
    { habit_id: ADHKAR, status: 'done', checked_item_ids: ADHKAR_ITEMS },
  ];
}

function save(
  client: UserClient,
  args: { note?: string; firstStatus?: string; expected?: string | null; omitExpected?: boolean; userId?: string },
): Promise<string> {
  return client.rpc<string>(
    'save_log',
    {
      p_period: 'daily',
      p_period_start: TODAY,
      p_entries: JSON.stringify(entries(args.firstStatus)),
      p_note: args.note ?? null,
      p_review_text: null,
      p_support_request_text: null,
      p_user_id: args.userId ?? null,
      ...(args.omitExpected ? {} : { p_expected_updated_at: args.expected ?? null }),
    },
    { settings: { 'app.test_now': NOW } },
  );
}

/** The stored row as the client sees it (updated_at as text: full microseconds, like PostgREST's JSON). */
async function stored(): Promise<{ note: string | null; updated_at: string; first: string } | null> {
  const r = await db.query<{ note: string | null; updated_at: string; first: string }>(
    `select l.note, l.updated_at::text as updated_at, e.status::text as first
       from logs l join log_entries e on e.log_id = l.id and e.habit_id = $1
      where l.period = 'daily' and l.period_start = $2`,
    [DAILY_TRISTATE[0], TODAY],
  );
  return r.rows[0] ?? null;
}

beforeAll(async () => {
  await resetTestData();
  db = await adminDb();
  fx = await seedFixture();
});

beforeEach(async () => {
  await db.query('delete from logs');
  await db.query('delete from audit_log');
});

afterAll(async () => {
  await Promise.all(clients.map((client) => client.end()));
  await db?.end();
});

describe('0020_save_log_expected_updated_at', () => {
  test('a second save carrying the same loaded version is refused with LOG_CHANGED, and the first write survives', async () => {
    const p1 = await as('p1@test');
    await save(p1, { note: 'base', expected: '-infinity' });
    const loaded = (await stored())!.updated_at;

    // Tab A saves first, from the version both tabs loaded.
    await save(p1, { note: 'tab A', firstStatus: 'not_done', expected: loaded });
    const afterA = (await stored())!;
    expect(afterA).toMatchObject({ note: 'tab A', first: 'not_done' });
    expect(afterA.updated_at).not.toBe(loaded);

    // Tab B still holds the old version: refused, nothing overwritten.
    const stale = await failure(save(p1, { note: 'tab B', expected: loaded }));
    expect(stale.message).toBe('LOG_CHANGED');
    expect(stale.code).toBe('22023');
    expect(await stored()).toEqual(afterA);

    // After reloading, tab B saves with the fresh version.
    await save(p1, { note: 'tab B', expected: afterA.updated_at });
    expect(await stored()).toMatchObject({ note: 'tab B', first: 'done' });
  });

  test("'-infinity' means no log was loaded: the first save goes through, a second first-save is refused", async () => {
    const p1 = await as('p1@test');
    const id = await save(p1, { note: 'device 1', expected: '-infinity' });
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const other = await failure(save(p1, { note: 'device 2', expected: '-infinity' }));
    expect(other.message).toBe('LOG_CHANGED');
    expect((await stored())!.note).toBe('device 1');
  });

  test('a version for a log that no longer exists is refused', async () => {
    const p1 = await as('p1@test');
    const gone = await failure(save(p1, { note: 'x', expected: '2026-11-26 09:00:00+00' }));
    expect(gone.message).toBe('LOG_CHANGED');
    expect(await stored()).toBeNull();
  });

  test('without the parameter (old callers, import, admin) the last write wins as before', async () => {
    const p1 = await as('p1@test');
    await save(p1, { note: 'one', omitExpected: true });
    await save(p1, { note: 'two', omitExpected: true });
    expect((await stored())!.note).toBe('two');
    await save(p1, { note: 'three', expected: null });
    expect((await stored())!.note).toBe('three');

    const admin = await as('admin@test');
    await save(admin, { note: 'by admin', userId: fx.p1, omitExpected: true });
    expect((await stored())!.note).toBe('by admin');
  });

  test('validation still comes first: a stale version for a future date reports FUTURE_DATE', async () => {
    const p1 = await as('p1@test');
    const err = await failure(
      p1.rpc(
        'save_log',
        {
          p_period: 'daily',
          p_period_start: '2026-11-27',
          p_entries: JSON.stringify(entries()),
          p_expected_updated_at: '2020-01-01 00:00:00+00',
        },
        { settings: { 'app.test_now': NOW } },
      ),
    );
    expect(err.message).toBe('FUTURE_DATE');
  });

  test('there is exactly one save_log (no ambiguous overload) and authenticated may execute it', async () => {
    const fns = await db.query<{ args: string; can: boolean }>(
      `select pg_get_function_identity_arguments(p.oid) as args,
              has_function_privilege('authenticated', p.oid, 'execute') as can
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'save_log'`,
    );
    expect(fns.rows).toHaveLength(1);
    expect(fns.rows[0]!.args).toContain('p_expected_updated_at timestamp with time zone');
    expect(fns.rows[0]!.can).toBe(true);
  });
});
