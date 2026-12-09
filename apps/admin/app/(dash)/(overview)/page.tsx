import { ActivityGrid } from '@/components/overview/ActivityGrid';
import { GroupFilter } from '@/components/overview/GroupFilter';
import { KpiCards } from '@/components/overview/KpiCards';
import { LoginTroublePanel } from '@/components/overview/LoginTroublePanel';
import { OverviewEmpty } from '@/components/overview/OverviewEmpty';
import { studentAppUrl } from '@/lib/env';
import { formatDayMonth, formatGregorian, formatHijriSpan } from '@/lib/format';
import { troubleFor, type LoginTrouble } from '@/lib/loginTrouble';
import { OVERVIEW_DAYS, periodDates } from '@/lib/overview';
import { parseFilters } from '@/lib/students';
import { getLoginTrouble } from '@/lib/supabase/loginTrouble';
import { getOverview, type Overview } from '@/lib/supabase/overview';
import { createClient, getCurrentProfile } from '@/lib/supabase/server';
import { hijriAdjustment } from '@/lib/supabase/students';
import { ar } from '@/messages/ar';

const t = ar.overview;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * a01 / a20 — F-60: who logs, who stopped, who asked for support, and who cannot sign in. `?group=<id>` narrows
 * to one group; a supervisor only ever sees their own groups.
 */
export default async function OverviewPage({ searchParams }: { searchParams: SearchParams }) {
  const { group } = parseFilters(await searchParams);
  // The (dash) layout already sent everyone else away.
  const profile = await getCurrentProfile();
  if (!profile) return null;

  const viewer = { id: profile.id, role: profile.role };
  let overview: Overview;
  let adjustment: number;
  let trouble: LoginTrouble[] | null;
  try {
    const supabase = await createClient();
    [overview, adjustment, trouble] = await Promise.all([
      getOverview(supabase, { groupId: group ?? 'all', days: OVERVIEW_DAYS, viewer }),
      hijriAdjustment(supabase),
      // The panel says so in its place when this read fails; the rest of the overview still shows.
      getLoginTrouble(supabase).catch((error: unknown) => {
        console.error('overview: load login trouble failed', error);
        return null;
      }),
    ]);
  } catch (error) {
    // Server log only (CI shows it through Playwright's webServer pipe); the page shows the generic message.
    console.error('overview: load failed', error);
    return (
      <div className="flex flex-col gap-8">
        <h1 className="t-display-title text-fg-primary">{t.title}</h1>
        <p role="alert" className="t-body-md text-status-notdone">
          {t.loadFailed}
        </p>
      </div>
    );
  }

  const { from, to } = overview.range;
  const selected = group && overview.groups.some((g) => g.id === group) ? group : 'all';
  const shownTrouble = trouble && troubleFor(trouble, viewer, selected);

  return (
    <div className="flex flex-col gap-24">
      <div className="flex flex-wrap items-end justify-between gap-16">
        {/* Focus lands here after a reset that empties «طلاب لا يستطيعون الدخول» (LoginTroublePanel). */}
        <h1 tabIndex={-1} className="t-display-title text-fg-primary outline-none">
          {t.title}
        </h1>
        <div className="flex flex-wrap items-end gap-16">
          <GroupFilter groups={overview.groups} value={selected} />
          <div className="flex flex-col">
            <p className="t-label-sm text-fg-primary">{t.periodLabel}</p>
            <p className="t-caption text-fg-secondary">
              {t.range(formatHijriSpan(from, to, adjustment), `${formatDayMonth(from)} – ${formatGregorian(to)}`)}
            </p>
          </div>
        </div>
      </div>

      {/* Always mounted: it holds the new password after a reset that removes the last row. The student app's
          address is read only while someone is listed, so an overview with nobody listed never needs it. */}
      <LoginTroublePanel
        rows={shownTrouble}
        appUrl={shownTrouble && shownTrouble.length > 0 ? studentAppUrl() : null}
      />

      <KpiCards kpis={overview.kpis} shown={overview.rows.length} />

      {overview.rows.length === 0 ? (
        // «حساب جديد» as on the students page: an admin, or a supervisor with a group (overview.groups are theirs).
        <OverviewEmpty canCreate={profile.role === 'admin' || overview.groups.length > 0} />
      ) : (
        <ActivityGrid rows={overview.rows} dates={periodDates(to, OVERVIEW_DAYS)} hijriAdjustment={adjustment} />
      )}
    </div>
  );
}
