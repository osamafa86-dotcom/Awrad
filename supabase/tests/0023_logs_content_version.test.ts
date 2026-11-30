import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { adminDb, clientAs, resetTestData, seedFixture, type UserClient } from './helpers';

// Fix round 1 (review M4): a supervisor handling a support request updated the logs row, the trigger bumped updated_at,
// and the student's next weekly save from the screen loaded before was refused with LOG_CHANGED («saved from another
// device»). The optimistic check (0020) now compares logs.content_updated_at, which only save_log moves.
const H = (suffix: string) => `00000000-0000-4000-8000-0000000000${suffix}`;
const I = (suffix: string) => `00000000-0000-4000-8000-000000000${suffix}`;
const WEEKLY_ENTRIES = JSON.stringify([
  ...[H('a6'), H('a7'), H('a8')].map((habit_id) => ({ habit_id, status: 'done' })),
  { habit_id: H('a9'), status: 'done', checked_item_ids: [I('201'), I('202')] },
]);
const NOW = '2026-11-26T10:00:00Z';
const THIS_WEEK = '2026-11-22';
const REQUEST = 'أحتاج مساعدة في مراجعة الحفظ';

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

function saveWeekly(
  client: UserClient,
  args: { review: string; support?: string | null; expected: string | null },
): Promise<string> {
  return client.rpc<string>(
    'save_log',
    {
      p_period: 'weekly',
      p_period_start: THIS_WEEK,
      p_entries: WEEKLY_ENTRIES,
      p_review_text: args.review,
      p_support_request_text: args.support ?? null,
      p_expected_updated_at: args.expected,
    },
    { settings: { 'app.test_now': NOW } },
  );
}

interface Row {
  id: string;
  review_text: string | null;
  support_status: string;
  updated_at: string;
  content_updated_at: string;
}

/** The row as the student's client reads it (timestamps as text: full microseconds, like PostgREST's JSON). */
async function readAs(client: UserClient): Promise<Row> {
  const result = await client.query<Row>(
    `select id, review_text, support_status::text as support_status,
            updated_at::text as updated_at, content_updated_at::text as content_updated_at
       from logs where period = 'weekly' and period_start = $1`,
    [THIS_WEEK],
  );
  return result.rows[0]!;
}

beforeAll(async () => {
  await resetTestData();
  db = await adminDb();
  await seedFixture();
});

beforeEach(async () => {
  await db.query('delete from logs');
});

afterAll(async () => {
  await Promise.all(clients.map((client) => client.end()));
  await db?.end();
});

describe('0023_logs_content_version', () => {
  test('save_log writes both versions together; the student reads content_updated_at on their own row', async () => {
    const p1 = await as('p1@test');
    await saveWeekly(p1, { review: 'v1', expected: '-infinity' });
    const first = await readAs(p1);
    expect(first.content_updated_at).toBe(first.updated_at);
    await saveWeekly(p1, { review: 'v2', expected: first.content_updated_at });
    const second = await readAs(p1);
    expect(second.content_updated_at).toBe(second.updated_at);
    expect(second.content_updated_at).not.toBe(first.content_updated_at);
  });

  test('handling a support request moves updated_at only; the student then saves the week loaded before it', async () => {
    const p1 = await as('p1@test');
    await saveWeekly(p1, { review: 'قبل', support: REQUEST, expected: '-infinity' });
    const loaded = await readAs(p1);

    await (await as('sup1@test')).rpc('handle_support_request', { p_log_id: loaded.id, p_note: 'ملاحظة' });
    const handled = await readAs(p1);
    expect(handled.support_status).toBe('handled');
    expect(handled.updated_at).not.toBe(loaded.updated_at);
    expect(handled.content_updated_at).toBe(loaded.content_updated_at);

    // Same request text: saved over the version loaded before handling, and the request stays handled (BR-10).
    await saveWeekly(p1, { review: 'بعد', support: REQUEST, expected: loaded.content_updated_at });
    const after = await readAs(p1);
    expect(after).toMatchObject({ review_text: 'بعد', support_status: 'handled' });
    expect(after.content_updated_at).not.toBe(loaded.content_updated_at);
  });

  test('two tabs of the student still conflict: a stale content version is refused', async () => {
    const p1 = await as('p1@test');
    await saveWeekly(p1, { review: 'base', expected: '-infinity' });
    const loaded = (await readAs(p1)).content_updated_at;
    await saveWeekly(p1, { review: 'tab A', expected: loaded });
    const stale = await failure(saveWeekly(p1, { review: 'tab B', expected: loaded }));
    expect([stale.message, stale.code]).toEqual(['LOG_CHANGED', '22023']);
    expect((await readAs(p1)).review_text).toBe('tab A');
  });

  test('the column is not null with a default, and still exactly one save_log', async () => {
    const column = await db.query<{ is_nullable: string; column_default: string | null }>(
      `select is_nullable, column_default from information_schema.columns
        where table_schema = 'public' and table_name = 'logs' and column_name = 'content_updated_at'`,
    );
    expect(column.rows[0]).toMatchObject({ is_nullable: 'NO', column_default: 'now()' });
    const fns = await db.query<{ n: string }>(
      `select count(*) as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'save_log'`,
    );
    expect(Number(fns.rows[0]!.n)).toBe(1);
  });
});
