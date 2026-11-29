import { Tabs, usePathname } from 'expo-router';
import type { LucideIcon } from 'lucide-react-native';
// Per-icon imports keep the web bundle from pulling in the whole icon set.
import CalendarCheck from 'lucide-react-native/icons/calendar-check';
import CalendarRange from 'lucide-react-native/icons/calendar-range';
import ChartColumn from 'lucide-react-native/icons/chart-column';
import History from 'lucide-react-native/icons/history';
import Settings from 'lucide-react-native/icons/settings';
import { useEffect } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SessionGate } from '../../src/components/SessionGate';
import { useAppSession } from '../../src/hooks/SessionProvider';
import { usePushOnSignIn } from '../../src/hooks/usePushOnSignIn';
import { setDocumentTitle } from '../../src/lib/documentTitle';
import { useTheme, type Theme } from '../../src/lib/theme';
import { ar } from '../../src/messages/ar';

type TabName = keyof typeof ar.tabs;

/** The five tabs in reading order (first = right-most in RTL), as in Figma's TabBar. */
export const TABS: readonly { name: TabName; icon: LucideIcon }[] = [
  { name: 'today', icon: CalendarCheck },
  { name: 'weekly', icon: CalendarRange },
  { name: 'summary', icon: ChartColumn },
  { name: 'history', icon: History },
  { name: 'settings', icon: Settings },
];

const ICON_SIZE = 24;
const ICON_STROKE = 1.75;
/**
 * QA-02: the library's 49 pt bar was sized for its own 10 pt label; ours is labelSm (13/20), which got a 10 px box
 * and was cut in half. 5 + 28 (icon box) + 20 (label line) + 5 + 1 (top border) = 59 ≤ 60.
 */
export const TAB_BAR_HEIGHT = 60;

/** The navigator's tab bar options (exported for tests). */
export function tabBarOptions({ colors, type }: Pick<Theme, 'colors' | 'type'>, bottomInset: number) {
  return {
    // QA-17: a text colour, not the fill colour (dark #2c7558 on the surface was 3.02:1).
    tabBarActiveTintColor: colors.textLink,
    tabBarInactiveTintColor: colors.textSecondary,
    tabBarStyle: {
      backgroundColor: colors.bgSurface,
      borderTopColor: colors.borderSubtle,
      height: TAB_BAR_HEIGHT + bottomInset,
    },
    tabBarLabelStyle: {
      fontFamily: type.labelSm.fontFamily,
      fontSize: type.labelSm.fontSize,
      lineHeight: type.labelSm.lineHeight,
    },
  };
}

export default function TabLayout() {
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
      <AppTabs />
    </SessionGate>
  );
}

function AppTabs() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  // Inside the gate: an active, tracked student is signed in — get this device ready for their reminders.
  usePushOnSignIn(useAppSession().profile);
  // QA-20: each tab names itself in the browser tab and history («اليوم — أوراد»), not «أوراد» everywhere.
  useEffect(() => {
    const tab = TABS.find((t) => pathname === `/${t.name}`);
    if (tab) setDocumentTitle(ar.tabs[tab.name]);
  }, [pathname]);
  return (
    <Tabs screenOptions={{ headerShown: false, ...tabBarOptions(theme, insets.bottom) }}>
      {TABS.map(({ name, icon: Icon }) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{
            title: ar.tabs[name],
            tabBarAccessibilityLabel: ar.tabs[name],
            tabBarIcon: ({ color }) => <Icon color={color} size={ICON_SIZE} strokeWidth={ICON_STROKE} />,
          }}
        />
      ))}
    </Tabs>
  );
}
