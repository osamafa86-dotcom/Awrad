import { todayIn } from '@awrad/domain';
import { redirect } from 'next/navigation';

import { NewAccountForm } from '@/components/students/NewAccountForm';
import { studentAppUrl } from '@/lib/env';
import { DEFAULT_TIMEZONE, type GroupOption } from '@/lib/students';
import { createClient, getCurrentProfile } from '@/lib/supabase/server';
import { listGroups, supervisedGroupIds } from '@/lib/supabase/students';
import { ar } from '@/messages/ar';

const t = ar.students.newAccount;

/**
 * a09 — «حساب جديد» (spec §7.3, §7.6): an admin creates any account; a supervisor creates students in the groups they
 * supervise, so one without a group is sent back to the list (manage-user enforces the same).
 */
export default async function NewAccountPage() {
  const profile = await getCurrentProfile();
  if (profile?.role !== 'admin' && profile?.role !== 'supervisor') redirect('/students');
  // Read before anything else: a dashboard built without it fails here, never after an account is created.
  const appUrl = studentAppUrl();

  let groups: GroupOption[] = [];
  let failed = false;
  try {
    const supabase = await createClient();
    groups = await listGroups(supabase);
    if (profile.role === 'supervisor') {
      const supervised = await supervisedGroupIds(supabase, profile.id);
      groups = groups.filter((group) => supervised.has(group.id));
    }
  } catch (error) {
    console.error('students: load groups failed', error);
    failed = true;
  }
  if (!failed && profile.role === 'supervisor' && groups.length === 0) redirect('/students');

  return (
    <div className="flex max-w-640 flex-col gap-24">
      <div className="flex flex-col gap-8">
        <h1 className="t-display-title text-fg-primary">{t.title}</h1>
        <p className="t-body-md text-fg-secondary">{t.subtitle}</p>
      </div>
      {failed ? (
        <p role="alert" className="t-body-md text-status-notdone">
          {ar.students.loadFailed}
        </p>
      ) : (
        <NewAccountForm
          groups={groups}
          today={todayIn(DEFAULT_TIMEZONE)}
          viewerRole={profile.role}
          appUrl={appUrl}
        />
      )}
    </div>
  );
}
