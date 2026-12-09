import type { TypedClient } from '@awrad/supabase-client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getLoginTrouble, resetRequestedAt } from '@/lib/supabase/loginTrouble';

type Row = Record<string, unknown>;

/** A stand-in for the calls the loaders make: rpc('login_trouble') and select/in/eq/maybeSingle on a table. */
function fakeClient(opts: {
  trouble?: Row[];
  troubleError?: unknown;
  profiles?: Row[];
  requests?: Row[];
  requestsError?: unknown;
}) {
  const calls: string[] = [];
  const client = {
    rpc(name: string) {
      calls.push(`rpc:${name}`);
      return Promise.resolve(
        opts.troubleError ? { data: null, error: opts.troubleError } : { data: opts.trouble ?? [], error: null },
      );
    },
    from(table: string) {
      calls.push(`from:${table}`);
      const filters: Array<(row: Row) => boolean> = [];
      const rows = () => (table === 'profiles' ? (opts.profiles ?? []) : (opts.requests ?? []));
      const builder = {
        select: () => builder,
        in(column: string, values: unknown[]) {
          filters.push((row) => values.includes(row[column]));
          return builder;
        },
        eq(column: string, value: unknown) {
          filters.push((row) => row[column] === value);
          return builder;
        },
        maybeSingle() {
          if (opts.requestsError) return Promise.resolve({ data: null, error: opts.requestsError });
          return Promise.resolve({ data: rows().find((row) => filters.every((f) => f(row))) ?? null, error: null });
        },
        then(resolve: (r: { data: Row[]; error: null }) => unknown) {
          return Promise.resolve({ data: rows().filter((row) => filters.every((f) => f(row))), error: null }).then(
            resolve,
          );
        },
      };
      return builder;
    },
  };
  // why: only the calls the loaders make are faked; the cast stands in for the full typed client.
  return { client: client as unknown as TypedClient, calls };
}

const trouble = (userId: string, extra: Row = {}): Row => ({
  user_id: userId,
  full_name: `name ${userId}`,
  username: `user.${userId}`,
  group_id: 'g1',
  requested_at: null,
  request_count: null,
  failures: 0,
  locked_until: null,
  ...extra,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('getLoginTrouble', () => {
  it('maps login_trouble’s rows with each person’s role, in its order, nulls kept as null', async () => {
    const { client } = fakeClient({
      trouble: [
        trouble('u1', { requested_at: '2026-11-26T06:05:00Z', request_count: 2, failures: 1 }),
        trouble('s2', { group_id: null, failures: 10, locked_until: '2026-11-26T11:12:00Z' }),
      ],
      profiles: [
        { id: 'u1', role: 'student' },
        { id: 's2', role: 'supervisor' },
      ],
    });
    expect(await getLoginTrouble(client)).toEqual([
      {
        userId: 'u1',
        fullName: 'name u1',
        username: 'user.u1',
        role: 'student',
        groupId: 'g1',
        requestedAt: '2026-11-26T06:05:00Z',
        failures: 1,
        lockedUntil: null,
      },
      {
        userId: 's2',
        fullName: 'name s2',
        username: 'user.s2',
        role: 'supervisor',
        groupId: null,
        requestedAt: null,
        failures: 10,
        lockedUntil: '2026-11-26T11:12:00Z',
      },
    ]);
  });

  it('drops a row whose profile it cannot read', async () => {
    const { client } = fakeClient({
      trouble: [trouble('u1'), trouble('gone')],
      profiles: [{ id: 'u1', role: 'student' }],
    });
    expect((await getLoginTrouble(client)).map((r) => r.userId)).toEqual(['u1']);
  });

  it('reads no profiles when nobody is listed', async () => {
    const { client, calls } = fakeClient({ trouble: [] });
    expect(await getLoginTrouble(client)).toEqual([]);
    expect(calls).toEqual(['rpc:login_trouble']);
  });

  it('throws when login_trouble fails (the page shows the failure, not an empty list)', async () => {
    const { client } = fakeClient({ troubleError: { code: 'PGRST202', message: 'no function' } });
    await expect(getLoginTrouble(client)).rejects.toMatchObject({
      code: 'PGRST202',
    });
  });
});

describe('resetRequestedAt', () => {
  it('gives the open request’s time, or null without one', async () => {
    const { client } = fakeClient({ requests: [{ user_id: 'u1', requested_at: '2026-11-26T06:05:00Z' }] });
    expect(await resetRequestedAt(client, 'u1')).toBe('2026-11-26T06:05:00Z');
    expect(await resetRequestedAt(client, 'u2')).toBeNull();
  });

  it('logs a failed read and gives null: the notice is left out, the page still loads', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { client } = fakeClient({ requestsError: { message: 'boom' } });
    expect(await resetRequestedAt(client, 'u1')).toBeNull();
    expect(log).toHaveBeenCalledWith('students: load reset request failed', { message: 'boom' });
  });
});
