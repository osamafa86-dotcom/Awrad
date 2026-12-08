import type { TypedClient } from '@awrad/supabase-client';

import type { Role } from '../access';

export interface CurrentProfile {
  id: string;
  fullName: string;
  role: Role;
  isActive: boolean;
  /** Records their own awrad: staff see «أورادي» and may use the student app (spec §7.3/§7.4). */
  isTracked: boolean;
  groupId: string | null;
}

/** The user's own profile row (RLS lets everyone read their own), or null when it is missing. */
export async function fetchProfile(client: TypedClient, userId: string): Promise<CurrentProfile | null> {
  const { data, error } = await client
    .from('profiles')
    .select('id, full_name, role, is_active, is_tracked, group_id')
    .eq('id', userId)
    .maybeSingle();
  if (error || !data) return null;
  return {
    id: data.id,
    fullName: data.full_name,
    role: data.role,
    isActive: data.is_active,
    isTracked: data.is_tracked,
    groupId: data.group_id,
  };
}

/** The username a profile signs in with (shown on «حسابي»); null when the row is missing, a throw when the read fails. */
export async function fetchUsername(client: TypedClient, userId: string): Promise<string | null> {
  const { data, error } = await client.from('profiles').select('username').eq('id', userId).maybeSingle();
  if (error) throw error;
  return data?.username ?? null;
}
