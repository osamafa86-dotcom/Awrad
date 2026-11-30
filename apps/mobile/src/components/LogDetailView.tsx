import { addDays, isWithinBackfill, isWithinWeeklyGrace, weekStartFor } from '@awrad/domain';
import { Stack, router } from 'expo-router';
import { HeaderBackButton } from 'expo-router/react-navigation';
import type { NativeStackHeaderBackProps } from 'expo-router/native-stack';
import { useEffect } from 'react';
import { ActivityIndicator, Platform, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSettings } from '../hooks/useSettings';
import { setDocumentTitle } from '../lib/documentTitle';
import { formatDayMonth } from '../lib/format';
import { useTheme } from '../lib/theme';
import { ar } from '../messages/ar';
import { localToday } from '../lib/clock';
import { Button } from './Button';
import { TodayView } from './TodayView';
import { WeeklyView } from './WeeklyView';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(date: string): boolean {
  if (!DATE_RE.test(date)) return false;
  const [y, m, d] = date.split('-').map(Number);
  const probe = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1));
  return probe.toISOString().slice(0, 10) === date;
}

/**
 * QA-28 (web): the library names the back link «رجوع, back»; ours says «رجوع». Native keeps its own header.
 */
const webBack =
  Platform.OS === 'web'
    ? {
        headerLeft: ({ tintColor, canGoBack }: NativeStackHeaderBackProps) =>
          canGoBack ? (
            <HeaderBackButton
              tintColor={typeof tintColor === 'string' ? tintColor : undefined}
              label={ar.history.back}
              accessibilityLabel={ar.history.back}
              onPress={() => router.back()}
            />
          ) : null,
      }
    : {};

/**
 * A past day or week opened from the history list (F-40; DESIGN.md m23, m14): the Today / Weekly view
 * on a fixed date, editable only inside the BR-05 backfill window / BR-06 grace, else read-only.
 */
export function LogDetailView({ period, date }: { period: string; date: string }) {
  const settings = useSettings();
  const { colors, space, type } = useTheme();
  // No tab bar below this page: the views clear the home indicator themselves (PWA brief §A.4); the stack header above
  // already clears the status bar, so they add no top inset (PWA review: it was applied twice).
  const { bottom: bottomInset } = useSafeAreaInsets();

  const shapeValid = (period === 'daily' || period === 'weekly') && isRealDate(date);
  const today = settings.loading ? null : localToday(settings.timezone);
  // Deep links: no future dates, and a weekly log is addressed by its week start.
  const valid =
    shapeValid &&
    today !== null &&
    date <= today &&
    (period === 'daily' || date === weekStartFor(date, settings.weekStartsOn));

  // QA-15: nothing depends on the settings until they have loaded, so the static export (rendered with
  // placeholder params and no data) and the first client render are the same tree: spinner + generic title.
  // QA-31: the big header already shows the Hijri date; the bar carries the short Gregorian one.
  const title =
    today === null || !valid
      ? ar.history.detailTitle
      : period === 'daily'
        ? formatDayMonth(date)
        : ar.weekly.title(formatDayMonth(date), formatDayMonth(addDays(date, 6)));

  useEffect(() => {
    if (today !== null) setDocumentTitle(title);
  }, [today, title]);

  const header = (
    <Stack.Screen
      options={{ title, headerShown: true, headerBackTitle: ar.history.back, ...webBack }}
    />
  );

  if (today === null) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgCanvas }}>
        {header}
        <View style={{ alignItems: 'center', gap: space.s12, paddingVertical: space.s48 }}>
          <ActivityIndicator color={colors.actionPrimary} />
          <Text style={[type.bodyMd, { color: colors.textSecondary }]}>{ar.history.loading}</Text>
        </View>
      </SafeAreaView>
    );
  }
  if (!valid) {
    // QA-27: say why (a day that has not come yet) and offer the way back.
    const future = shapeValid && date > today;
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgCanvas }}>
        {header}
        <View style={{ padding: space.s24, alignItems: 'center', gap: space.s16 }}>
          <Text style={[type.bodyMd, { color: colors.textSecondary, textAlign: 'center' }]}>
            {future
              ? period === 'weekly'
                ? ar.history.futureWeekLog
                : ar.history.futureLog
              : ar.history.invalidLog}
          </Text>
          <Button
            label={ar.history.backToToday}
            variant="secondary"
            size="md"
            fullWidth={false}
            onPress={() => router.replace('/(tabs)/today')}
          />
        </View>
      </SafeAreaView>
    );
  }

  if (period === 'daily') {
    const editable = isWithinBackfill(date, today, settings.backfillDays);
    return (
      <>
        {header}
        <TodayView initialDate={date} readOnly={!editable} lockDate bottomInset={bottomInset} belowHeader />
      </>
    );
  }
  const editable = isWithinWeeklyGrace(addDays(date, 6), today, settings.weeklyGraceDays);
  return (
    <>
      {header}
      <WeeklyView weekStart={date} readOnly={!editable} bottomInset={bottomInset} belowHeader />
    </>
  );
}
