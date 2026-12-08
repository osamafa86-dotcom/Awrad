import { signOut } from '@/actions/auth';
import { AuthCard } from '@/components/AuthCard';
import { Button } from '@/components/ui/button';
import { getCurrentProfile } from '@/lib/supabase/server';
import { ar } from '@/messages/ar';

const t = ar.unauthorized;

/**
 * a30: a signed-in account that may not use the dashboard (proxy.ts sends it here). On the one site (spec §7.3) a
 * student goes to the student app instead, so two cases are left: an inactive account, and a profile that could not
 * be read — that one may retry: a full load of the overview (a plain <a>, not a client navigation), which reads the
 * profile again and sends each role where it belongs, a student to the student app.
 */
export default async function UnauthorizedPage() {
  const profile = await getCurrentProfile();
  const inactive = profile?.isActive === false;
  return (
    <AuthCard
      title={inactive ? t.inactiveTitle : t.loadFailedTitle}
      subtitle={inactive ? t.inactiveBody : t.loadFailedBody}
    >
      {inactive ? null : (
        <Button asChild>
          <a href="/">{t.retry}</a>
        </Button>
      )}
      <form action={signOut} className="flex flex-col">
        <Button type="submit" variant="secondary">
          {ar.auth.signOut}
        </Button>
      </form>
    </AuthCard>
  );
}
