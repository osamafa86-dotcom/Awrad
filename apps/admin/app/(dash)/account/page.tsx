import { ChangePasswordForm } from '@/components/ChangePasswordForm';
import { fetchUsername } from '@/lib/supabase/profile';
import { createClient, getCurrentProfile } from '@/lib/supabase/server';
import { ar } from '@/messages/ar';

const t = ar.account;

/**
 * «حسابي» — every active staff member (admin and supervisor alike; proxy.ts and the (dash) layout keep everyone else
 * out): their name and the username they sign in with, and the form to change their own password (spec §7.2).
 */
export default async function AccountPage() {
  const profile = await getCurrentProfile();
  if (!profile) return null; // the (dash) layout already sent a signed-out visitor to /login

  let username: string | null = null;
  let loadFailed = false;
  try {
    username = await fetchUsername(await createClient(), profile.id);
  } catch (error) {
    // Server log only; the page still offers the password change, which needs only the session.
    console.error('account: load failed', error);
    loadFailed = true;
  }

  return (
    <div className="flex flex-col gap-40">
      <div className="flex flex-col gap-8">
        <h1 className="t-display-title text-fg-primary">{t.title}</h1>
        <p className="t-body-md text-fg-secondary">{t.subtitle}</p>
      </div>

      {loadFailed ? (
        <p role="alert" className="t-body-md text-status-notdone">
          {t.loadFailed}
        </p>
      ) : (
        <dl className="flex max-w-480 flex-col gap-16 rounded-xl border border-line-subtle bg-surface p-24">
          <div className="flex flex-col gap-4">
            <dt className="t-label-sm text-fg-secondary">{t.name}</dt>
            <dd className="t-body-strong text-fg-primary">{profile.fullName}</dd>
          </div>
          <div className="flex flex-col gap-4">
            <dt className="t-label-sm text-fg-secondary">{t.username}</dt>
            {/* Latin text inside an RTL page: isolated and LTR so `.` `_` `-` stay where they are typed. */}
            <dd className="t-body-strong text-fg-primary">
              <bdi dir="ltr" data-testid="account-username">
                {username ?? '—'}
              </bdi>
            </dd>
          </div>
        </dl>
      )}

      <section aria-labelledby="password-title" className="flex flex-col gap-16">
        <h2 id="password-title" className="t-display-section text-fg-primary">
          {t.password.title}
        </h2>
        <ChangePasswordForm username={username} />
      </section>
    </div>
  );
}
