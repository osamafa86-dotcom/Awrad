import { useLocalSearchParams } from 'expo-router';
import type { ReactNode } from 'react';

import { LogDetailView } from '../../../src/components/LogDetailView';
import { SessionGate } from '../../../src/components/SessionGate';
import { useAppSession } from '../../../src/hooks/SessionProvider';
import { isOneSiteWeb } from '../../../src/lib/web';

export default function LogDetailScreen() {
  const { period, date } = useLocalSearchParams<{ period: string; date: string }>();
  const view = <LogDetailView period={String(period)} date={String(date)} />;
  // One site (spec §7.3, «any /app/... page»): a past day opened by its link is gated like the tabs, so a signed-out
  // visitor (an old saved link) signs in and comes back here. Native and preview keep the screen as it was.
  return isOneSiteWeb() ? <WebGated>{view}</WebGated> : view;
}

function WebGated({ children }: { children: ReactNode }) {
  const { session, profile, loading, error, signOut, refreshProfile } = useAppSession();
  return (
    <SessionGate
      session={session}
      profile={profile}
      loading={loading}
      error={error}
      onRetry={() => void refreshProfile()}
      onSignOut={() => void signOut()}
    >
      {children}
    </SessionGate>
  );
}
