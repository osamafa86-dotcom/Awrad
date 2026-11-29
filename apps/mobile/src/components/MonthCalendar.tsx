import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import Svg, { Line } from 'react-native-svg';

import type { CalendarDay } from '../hooks/useCalendar';
import type { WeekStart } from '../hooks/useSettings';
import { formatHijriSpan, formatMonthYear } from '../lib/format';
import { monthBounds } from '../lib/month';
import { useTheme } from '../lib/theme';
import { headingLevel } from '../lib/web';
import { ar } from '../messages/ar';
import { CalendarCell } from './CalendarCell';
import { NavButton } from './WeekHeader';

export interface MonthCalendarProps {
  /** `YYYY-MM` (Gregorian) */
  month: string;
  /** Every day of the month, in order; empty while loading. */
  days: CalendarDay[];
  weekStartsOn: WeekStart;
  hijriAdjustment: number;
  onPrevMonth(): void;
  onNextMonth(): void;
  /** False on the current month: nothing to show beyond today. */
  canNext: boolean;
  loading?: boolean;
}

/** F-31: the Gregorian month with its Hijri month(s) under the title; columns start at `weekStartsOn`. */
export function MonthCalendar({
  month,
  days,
  weekStartsOn,
  hijriAdjustment,
  onPrevMonth,
  onNextMonth,
  canNext,
  loading = false,
}: MonthCalendarProps) {
  const { colors, radius, space, type } = useTheme();

  const { from: first, to: last } = monthBounds(month);
  const [y, m] = month.split('-').map(Number);
  const firstDow = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, 1)).getUTCDay(); // 0 = Sunday
  const lead = (firstDow - weekStartsOn + 7) % 7;
  const cells: Array<CalendarDay | null> = [...Array<null>(lead).fill(null), ...days];
  while (cells.length % 7 !== 0) cells.push(null);
  const rows = Array.from({ length: cells.length / 7 }, (_, r) => cells.slice(r * 7, r * 7 + 7));

  return (
    <View
      style={{
        gap: space.s12,
        padding: space.s16,
        borderRadius: radius.xl,
        borderWidth: 1,
        borderColor: colors.borderSubtle,
        backgroundColor: colors.bgSurface,
      }}
    >
      <View style={{ alignItems: 'center', gap: space.s4 }}>
        <Text
          testID="calendar-title"
          accessibilityRole="header"
          {...headingLevel(2)}
          style={[type.titleMd, { color: colors.textPrimary, textAlign: 'center' }]}
        >
          {formatMonthYear(month)}
        </Text>
        <Text
          testID="calendar-hijri"
          style={[type.bodySm, { color: colors.textSecondary, textAlign: 'center' }]}
        >
          {formatHijriSpan(first, last, hijriAdjustment)}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s16 }}>
          {/* "previous" first (the start side in RTL) and pointing that way (§7 rule 3). */}
          <NavButton
            label={ar.summary.prevMonth}
            icon={ChevronRight}
            enabled
            onPress={onPrevMonth}
          />
          <NavButton
            label={ar.summary.nextMonth}
            icon={ChevronLeft}
            enabled={canNext}
            onPress={onNextMonth}
          />
        </View>
      </View>

      <View style={{ flexDirection: 'row' }}>
        {Array.from({ length: 7 }, (_, i) => {
          const dow = (weekStartsOn + i) % 7;
          return (
            <View key={i} style={{ flex: 1, alignItems: 'center' }}>
              <Text
                testID={`weekday-${i}`}
                accessibilityLabel={ar.today.weekdays[dow]}
                style={[type.labelSm, { color: colors.textSecondary }]}
              >
                {ar.summary.weekdayShort[dow]}
              </Text>
            </View>
          );
        })}
      </View>

      {loading ? (
        <View
          testID="calendar-skeleton"
          style={{ height: 6 * 44, borderRadius: radius.lg, backgroundColor: colors.bgSunken }}
        />
      ) : (
        <View style={{ gap: 0 }}>
          {rows.map((row, r) => (
            <View key={r} testID={`grid-row-${r}`} style={{ flexDirection: 'row' }}>
              {row.map((d, c) => (
                <View
                  key={d?.date ?? `blank-${c}`}
                  testID={d ? `grid-cell-${d.date}` : undefined}
                  style={{ flex: 1 }}
                >
                  {d ? (
                    <CalendarCell
                      day={d.date}
                      state={d.state}
                      isToday={d.isToday}
                      isFuture={d.isFuture}
                      isBeforeJoin={d.isBeforeJoin}
                      completionPct={d.completionPct}
                    />
                  ) : null}
                </View>
              ))}
            </View>
          ))}
        </View>
      )}
      <CalendarLegend />
    </View>
  );
}

const MARK = 14;

/**
 * QA-11 (spec §11.1): «■ مُنجَز ▦ غير مُنجَز □ بلا تكليف · غير مسجَّل» under the grid, in the cells' own shapes.
 * Hidden from screen readers: every cell already says its state.
 */
export function CalendarLegend() {
  const { colors, radius, space, type } = useTheme();
  const box = { width: MARK, height: MARK, borderRadius: radius.sm / 2 };
  const items: Array<{ key: string; label: string; mark: ReactNode }> = [
    {
      key: 'achieved',
      label: ar.summary.state.achieved,
      mark: <View style={[box, { backgroundColor: colors.statusDoneFill }]} />,
    },
    {
      key: 'failed',
      label: ar.summary.state.failed,
      mark: (
        <View
          style={[box, { borderWidth: 1, borderColor: colors.statusDoneHatch, overflow: 'hidden' }]}
        >
          <Svg width={MARK} height={MARK} viewBox={`0 0 ${MARK} ${MARK}`}>
            {[0, 5, 10, 15, 20, 25].map((o) => (
              <Line
                key={o}
                x1={o}
                y1={0}
                x2={o - MARK}
                y2={MARK}
                stroke={colors.statusDoneHatch}
                strokeWidth={1}
              />
            ))}
          </Svg>
        </View>
      ),
    },
    {
      key: 'neutral',
      label: ar.summary.state.neutral,
      mark: <View style={[box, { borderWidth: 1.5, borderColor: colors.statusNeutral }]} />,
    },
    {
      key: 'missing',
      label: ar.summary.state.missing,
      mark: (
        <View style={[box, { alignItems: 'center', justifyContent: 'center' }]}>
          <View
            style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: colors.statusMissing }}
          />
        </View>
      ),
    },
  ];
  return (
    <View
      testID="calendar-legend"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      aria-hidden
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'center',
        columnGap: space.s16,
        rowGap: space.s8,
      }}
    >
      {items.map((i) => (
        <View key={i.key} style={{ flexDirection: 'row', alignItems: 'center', gap: space.s4 }}>
          {i.mark}
          <Text style={[type.caption, { color: colors.textSecondary }]}>{i.label}</Text>
        </View>
      ))}
    </View>
  );
}
