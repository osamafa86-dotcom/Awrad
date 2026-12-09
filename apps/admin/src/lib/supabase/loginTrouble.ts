// The overview's «طلاب لا يستطيعون الدخول» (0028). The caller's cookie client is passed in: login_trouble() is
// security invoker, so RLS on profiles, login_failures and password_reset_requests gives an admin everyone and a
// supervisor the people of their groups.
import type { TypedClient } from '@awrad/supabase-client';

import type { Role } from '../access';
import type { LoginTrouble } from '../loginTrouble';
import { chunk } from '../overview';

import { IDS_PER_QUERY } from './postgrest';

/** profiles.role for the listed people: login_trouble() does not return it. */
async function rolesOf(client: TypedClient, userIds: string[]): Promise<Map<string, Role>> {
  const pages = await Promise.all(
    chunk(userIds, IDS_PER_QUERY).map(async (ids) => {
      const { data, error } = await client.from('profiles').select('id, role').in('id', ids);
      if (error) throw error;
      return data;
    }),
  );
  return new Map(pages.flat().map((p) => [p.id, p.role]));
}

/**
 * Everyone RLS lets the viewer see who cannot sign in, in login_trouble's order: open requests first (newest
 * first), then the most wrong passwords. `troubleFor` narrows it to the rows the viewer can act on. Throws when a
 * read fails; the page says so in the panel's place.
 */
export async function getLoginTrouble(client: TypedClient): Promise<LoginTrouble[]> {
  const { data, error } = await client.rpc('login_trouble');
  if (error) throw error;
  if (data.length === 0) return [];
  const roles = await rolesOf(
    client,
    data.map((row) => row.user_id),
  );
  return data.flatMap((row): LoginTrouble[] => {
    const role = roles.get(row.user_id);
    if (!role) return [];
    return [
      {
        userId: row.user_id,
        fullName: row.full_name,
        username: row.username,
        role,
        // why: the generated Returns are all non-null, but SQL gives null for no group, no request and no lock.
        groupId: (row.group_id as string | null) ?? null,
        requestedAt: (row.requested_at as string | null) ?? null,
        failures: row.failures ?? 0,
        lockedUntil: (row.locked_until as string | null) ?? null,
      },
    ];
  });
}

/** When the person's open «نسيت كلمة المرور» request was made, or null (none, or RLS hides it, or the read failed). */
export async function resetRequestedAt(client: TypedClient, userId: string): Promise<string | null> {
  const { data, error } = await client
    .from('password_reset_requests')
    .select('requested_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    console.error('students: load reset request failed', error);
    return null;
  }
  return data?.requested_at ?? null;
}
