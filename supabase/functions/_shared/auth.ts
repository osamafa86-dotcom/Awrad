// Supabase clients for Edge Functions (Deno only: reads Deno.env). The runtime injects SUPABASE_URL,
// SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY; the service-role key never leaves the function.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const NO_SESSION = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

function env(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** Acts as the caller: anon key plus the request's Authorization header, so RLS and auth.uid() apply. */
export function userClient(req: Request): SupabaseClient {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: NO_SESSION,
  });
}

/** Bypasses RLS. Only for the steps the caller was checked for. */
export function serviceClient(): SupabaseClient {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: NO_SESSION });
}

/** The caller as manage-user's rights see them (the same shape as its handler's Caller). */
export interface Caller {
  id: string;
  role: 'student' | 'supervisor' | 'admin';
  isActive: boolean;
  supervisedGroupIds: string[];
}

/**
 * The caller behind the request's JWT, with their role, active flag and supervised groups; null without a valid
 * session or without a profile. GoTrue vouches for the token; the profile and group_supervisors rows are read with
 * the service client, so the answer does not depend on what RLS lets the caller see.
 */
export async function staffCallerOf(req: Request): Promise<Caller | null> {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data, error } = await userClient(req).auth.getUser(token);
  if (error || !data.user) return null;
  const id = data.user.id;

  const admin = serviceClient();
  const [profile, supervised] = await Promise.all([
    admin.from('profiles').select('role, is_active').eq('id', id).maybeSingle(),
    admin.from('group_supervisors').select('group_id').eq('user_id', id),
  ]);
  if (profile.error) throw profile.error;
  if (supervised.error) throw supervised.error;
  if (!profile.data) return null;
  return {
    id,
    role: profile.data.role as Caller['role'],
    isActive: profile.data.is_active === true,
    supervisedGroupIds: (supervised.data ?? []).map((row) => row.group_id as string),
  };
}
