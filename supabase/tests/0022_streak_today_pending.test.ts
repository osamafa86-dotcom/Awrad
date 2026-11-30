import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { FixtureLoader, type StudentSummary } from './fixtures';
import { adminDb, clientAs, resetTestData, seedFixture, type UserClient } from './helpers';

// Owner decision OQ-1 (QA STU3-01): STU3 had 28 and 29 Nov achieved and a partial 30 Nov, and saw «السلسلة الحالية 0»
// until the evening. Today now counts only once achieved; until the student's local day ends it cannot break the run.
// The day-by-day cases live in the shared fixtures (0007_summary.test.ts); this file pins the day boundary.
const TODAY = '2026-11-30';

let db: pg.Client;
let loader: FixtureLoader;
const clients: UserClient[] = [];

async function as(email: string): Promise<UserClient> {
  const client = await clientAs(email);
  clients.push(client);
  return client;
}

function summaryAt(client: UserClient, userId: string, now: string): Promise<StudentSummary> {
  return client.rpc<StudentSummary>('get_student_summary', { p_user_id: userId }, { settings: { 'app.test_now': now } });
}

beforeAll(async () => {
  await resetTestData();
  db = await adminDb();
  await seedFixture();
  loader = await FixtureLoader.open(db);
});

afterAll(async () => {
  await Promise.all(clients.map((client) => client.end()));
  await loader?.end();
  await db?.end();
});

describe('0022_streak_today_pending', () => {
  test("a partial today keeps the streak until the student's local day ends, then breaks it", async () => {
    // FX group = Asia/Riyadh (UTC+3): 20:00Z is 23:00 on the 30th there; 21:30Z is 00:30 on 1 Dec.
    const student = await loader.createStudent('2026-11-01');
    await loader.saveState(student, '2026-11-28', 'achieved', TODAY);
    await loader.saveState(student, '2026-11-29', 'achieved', TODAY);
    await loader.saveState(student, TODAY, 'failed', TODAY);
    const admin = await as('admin@test');

    const lateEvening = await summaryAt(admin, student, '2026-11-30T20:00:00Z');
    expect([lateEvening.current_streak, lateEvening.longest_streak]).toEqual([2, 2]);

    const afterMidnight = await summaryAt(admin, student, '2026-11-30T21:30:00Z');
    expect([afterMidnight.current_streak, afterMidnight.longest_streak]).toEqual([0, 2]);
  });

  test('achieving today extends the streak at once', async () => {
    const student = await loader.createStudent('2026-11-01');
    await loader.saveState(student, '2026-11-28', 'achieved', TODAY);
    await loader.saveState(student, '2026-11-29', 'achieved', TODAY);
    await loader.saveState(student, TODAY, 'achieved', TODAY);
    const admin = await as('admin@test');
    const summary = await summaryAt(admin, student, '2026-11-30T09:00:00Z');
    expect([summary.current_streak, summary.longest_streak]).toEqual([3, 3]);
  });

  test('still exactly one get_student_summary (create or replace), executable by authenticated', async () => {
    const result = await db.query<{ n: string; auth: boolean }>(
      `select count(*) as n,
              bool_and(has_function_privilege('authenticated', p.oid, 'execute')) as auth
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'get_student_summary'`,
    );
    expect(Number(result.rows[0]!.n)).toBe(1);
    expect(result.rows[0]!.auth).toBe(true);
  });
});
