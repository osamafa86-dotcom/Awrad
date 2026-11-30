/** Public Supabase settings. Spelled out literally so Next inlines them into client bundles. */
export function supabaseEnv(): { url: string; anonKey: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY must be set (see .env.example).');
  }
  return { url, anonKey };
}

/**
 * The student app's address for the credentials message (`https://$APP_HOST`, a build argument on the server).
 * Read on the server, so a dashboard built without it fails when the page opens, before any account is created.
 */
export function studentAppUrl(): string {
  const url = process.env.NEXT_PUBLIC_STUDENT_APP_URL;
  if (!url) throw new Error('NEXT_PUBLIC_STUDENT_APP_URL must be set (deploy/vps/env.example: https://$APP_HOST).');
  return url;
}
