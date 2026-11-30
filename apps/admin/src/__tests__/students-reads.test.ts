import type { TypedClient } from '@awrad/supabase-client';
import { describe, expect, it } from 'vitest';

import { listStudents } from '@/lib/supabase/students';

type Row = Record<string, unknown>;

/** `col.op.value` as PostgREST's or= reads it: eq/neq on a text or boolean column. */
function condition(filter: string): (row: Row) => boolean {
  const [column, op, raw] = filter.split('.') as [string, 'eq' | 'neq', string];
  const value = raw === 'true' ? true : raw === 'false' ? false : raw;
  return op === 'eq' ? (row) => row[column] === value : (row) => row[column] !== value;
}

/** A stand-in for the PostgREST builder listStudents uses (select/or/eq/order), recording each or= filter. */
function fakeClient(profiles: Row[]) {
  const ors: string[] = [];
  const client = {
    from() {
      const filters: Array<(row: Row) => boolean> = [];
      const builder = {
        select: () => builder,
        or(expression: string) {
          ors.push(expression);
          const any = expression.split(',').map(condition);
          filters.push((row) => any.some((test) => test(row)));
          return builder;
        },
        eq(column: string, value: unknown) {
          filters.push((row) => row[column] === value);
          return builder;
        },
        order: () => builder,
        then(resolve: (r: { data: Row[]; error: null }) => unknown) {
          return Promise.resolve({ data: profiles.filter((row) => filters.every((f) => f(row))), error: null }).then(
            resolve,
          );
        },
      };
      return builder;
    },
  };
  // why: only the calls listStudents makes are faked; the cast stands in for the full typed client.
  return { client: client as unknown as TypedClient, ors };
}

const profile = (id: string, role: string, isTracked: boolean): Row => ({
  id,
  full_name: id,
  username: id,
  role,
  group_id: role === 'admin' ? null : 'g1',
  is_active: true,
  is_tracked: isTracked,
  joined_at: '2026-11-01',
  timezone: null,
  groups: role === 'admin' ? null : { name: 'G1', timezone: 'Asia/Riyadh', week_starts_on: 0 },
});

// The sheikh and a second admin are untracked staff (spec §5); a supervisor and a student; a tracked admin.
const people = [
  profile('sheikh', 'admin', false),
  profile('admin2', 'admin', false),
  profile('tracked-admin', 'admin', true),
  profile('sup', 'supervisor', true),
  profile('stu', 'student', true),
];

describe('listStudents (final review I3: an admin reaches every account from the list)', () => {
  it('an admin gets everyone, untracked admins included, each with their role', async () => {
    const { client, ors } = fakeClient(people);
    const rows = await listStudents(client, {}, 'admin');
    expect(rows.map((row) => [row.id, row.role])).toEqual([
      ['sheikh', 'admin'],
      ['admin2', 'admin'],
      ['tracked-admin', 'admin'],
      ['sup', 'supervisor'],
      ['stu', 'student'],
    ]);
    expect(ors).toEqual([]);
  });

  it('a supervisor’s list stays as it was: their groups’ people (RLS), an admin only when tracked', async () => {
    const { client, ors } = fakeClient(people);
    const rows = await listStudents(client, {}, 'supervisor');
    expect(rows.map((row) => row.id)).toEqual(['tracked-admin', 'sup', 'stu']);
    expect(ors).toEqual(['role.neq.admin,is_tracked.eq.true']);
  });
});
