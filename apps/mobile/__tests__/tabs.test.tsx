import { renderRouter, screen, within } from 'expo-router/testing-library';

import { darkColors, lightColors, type } from '@awrad/design-tokens';
import TabLayout, { TAB_BAR_HEIGHT, tabBarOptions } from '../app/(tabs)/_layout';
import History from '../app/(tabs)/history';
import Settings from '../app/(tabs)/settings';
import Summary from '../app/(tabs)/summary';
import Today from '../app/(tabs)/today';
import Weekly from '../app/(tabs)/weekly';
import { ar } from '../src/messages/ar';

// The tab bar sits behind SessionGate; here the visitor is a signed-in, active, tracked student.
jest.mock('../src/hooks/SessionProvider', () => ({
  useAppSession: () => ({
    session: { user: { id: 'u1' } },
    profile: { id: 'u1', is_active: true, is_tracked: true },
    loading: false,
    error: null,
    signOut: jest.fn(),
    refreshProfile: jest.fn(),
  }),
}));

// The Today tab reads data; give it an empty, offline-safe backend.
jest.mock('../src/lib/supabase', () => ({ supabase: jest.requireActual('./helpers/today-fixture').fakeSupabase }));
jest.mock('@awrad/supabase-client', () => ({
  fetchActiveHabits: () => Promise.resolve([]),
  // A complete summary (the Summary tab renders it) with no habits, so the only buttons are the tabs'.
  getStudentSummary: () =>
    Promise.resolve({
      daysLogged: 3,
      completionPct: 50,
      attendancePct: null,
      longestStreak: 0,
      currentStreak: 0,
      perHabit: [],
      weekly: null,
    }),
  getCalendar: () => Promise.resolve([]),
  saveLog: jest.fn(),
  parseRpcError: () => 'UNKNOWN',
}));

const routes = {
  '(tabs)/_layout': TabLayout,
  '(tabs)/today': Today,
  '(tabs)/weekly': Weekly,
  '(tabs)/summary': Summary,
  '(tabs)/history': History,
  '(tabs)/settings': Settings,
};

describe('tab bar', () => {
  it('shows the five Arabic tabs in order: today, weekly, summary, history, settings', async () => {
    await renderRouter(routes, { initialUrl: '/history' });

    // The tab bar's buttons are the only buttons on a placeholder screen (the History tab).
    const tabs = await screen.findAllByRole('button');
    const expected = [ar.tabs.today, ar.tabs.weekly, ar.tabs.summary, ar.tabs.history, ar.tabs.settings];
    expect(tabs.map((tab) => tab.props.accessibilityLabel)).toEqual(expected);
    tabs.forEach((tab, i) => expect(within(tab).getByText(expected[i]!)).toBeTruthy());
  });

  it('opens on the today screen', async () => {
    await renderRouter(routes, { initialUrl: '/today' });
    expect(await screen.findByText(ar.today.empty)).toBeTruthy();
  });
});

/** WCAG relative luminance contrast of two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) =>
      c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe('tab bar options', () => {
  test('QA-02: the bar is tall enough for the 13/20 label under the 28 pt icon box, plus the safe area', () => {
    const theme = { colors: lightColors, type };
    const o = tabBarOptions(theme, 34);
    expect(o.tabBarStyle.height).toBe(TAB_BAR_HEIGHT + 34);
    expect(o.tabBarLabelStyle.lineHeight).toBe(theme.type.labelSm.lineHeight);
    // 5 (padding) + 28 (icon box) + label line + 5 (padding) + 1 (border) fits.
    expect(5 + 28 + theme.type.labelSm.lineHeight + 5 + 1).toBeLessThanOrEqual(TAB_BAR_HEIGHT);
  });

  test.each(['light', 'dark'] as const)('QA-17: the active label meets 4.5:1 on the bar in %s', (scheme) => {
    const theme = { colors: scheme === 'dark' ? darkColors : lightColors, type };
    const o = tabBarOptions(theme, 0);
    expect(contrast(o.tabBarActiveTintColor, o.tabBarStyle.backgroundColor)).toBeGreaterThanOrEqual(4.5);
  });
});
