import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { FixtureLoader, noonOf } from './fixtures';
import { adminDb, clientAs, resetTestData, seedFixture, type Fixture, type UserClient } from './helpers';

// QA-12: a student who joined on 16 Nov saw 1–15 Nov as «غير مسجَّل». The calendar now starts at joined_at;
// a day before it comes back only when it has a log (imported or written by the admin).
const TODAY = '2026-11-30';
const NOW = noonOf(TODAY);
const JOINED = '2026-11-16';

interface CalendarRow {
  log_date: string;
  state: string;
  completion_pct: string | null;
}

let db: pg.Client;
let fx: Fixture;
let loader: FixtureLoader;
const clients: UserClient[] = [];

async function as(email: string): Promise<UserClient> {
  const client = await clientAs(email);
  clients.push(client);
  return client;
}

function calendar(client: UserClient, userId: string, from: string, to: string): Promise<CalendarRow[]> {
  return client.rpc<CalendarRow[]>(
    'get_calendar',
    { p_user_id: userId, p_from: from, p_to: to },
    { settings: { 'app.test_now': NOW } },
  );
}

beforeAll(async () => {
  await resetTestData();
  db = await adminDb();
  fx = await seedFixture();
  await db.query('update profiles set joined_at = $2 where id = $1', [fx.p1, JOINED]);
  loader = await FixtureLoader.open(db);
});

beforeEach(async () => {
  await db.query('delete from logs');
});

afterAll(async () => {
  await Promise.all(clients.map((client) => client.end()));
  await loader?.end();
  await db?.end();
});

describe('0021_calendar_from_joined', () => {
  test('no row before joined_at; from joined_at on, every day up to today', async () => {
    await loader.saveState(fx.p1, '2026-11-20', 'achieved', TODAY);
    const p1 = await as('p1@test');
    const rows = await calendar(p1, fx.p1, '2026-11-01', TODAY);
    expect(rows.some((r) => r.log_date < JOINED)).toBe(false);
    expect(rows[0]!.log_date).toBe(JOINED);
    expect(rows.at(-1)!.log_date).toBe(TODAY);
    expect(rows).toHaveLength(15);
    expect(rows.filter((r) => r.state === 'missing')).toHaveLength(14);
    expect(rows.find((r) => r.log_date === '2026-11-20')!.state).toBe('achieved');
  });

  test('a log dated before joined_at still shows (imported history is never hidden)', async () => {
    await loader.saveState(fx.p1, '2026-11-10', 'failed', '2026-11-10');
    const sup1 = await as('sup1@test');
    const rows = await calendar(sup1, fx.p1, '2026-11-01', '2026-11-17');
    expect(rows.map((r) => [r.log_date, r.state])).toEqual([
      ['2026-11-10', 'failed'],
      ['2026-11-16', 'missing'],
      ['2026-11-17', 'missing'],
    ]);
  });

  test('a month wholly before joined_at is empty', async () => {
    const p1 = await as('p1@test');
    expect(await calendar(p1, fx.p1, '2026-10-01', '2026-10-31')).toEqual([]);
  });
});
