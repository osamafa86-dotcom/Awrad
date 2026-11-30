import { addDays, dayOfWeek, toHijri, type EntryStatus } from '@awrad/domain';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import type { LucideIcon } from 'lucide-react-native';
import { Platform, Pressable, Text, View } from 'react-native';

import { useTheme } from '../lib/theme';
import { headingLevel } from '../lib/web';
import { ar } from '../messages/ar';
import { HabitMark } from './HabitMark';
import { StreakChip } from './StreakChip';

export interface DateHeaderProps {
  date: string;
  /** The student's today (BR-08), for «اليوم» / «أمس». */
  today: string;
  hijriAdjustment: number;
  onPrev(): void;
  onNext(): void;
  canPrev: boolean;
  canNext: boolean;
  /**
   * Hide the previous/next arrows (a log opened from the history list stays on its date). That page has a header bar
   * whose title is the page's h1 on web, so the big date is an h2 there (review M5, QA-20: one h1 per screen).
   */
  hideNav?: boolean;
  /** One mark per active habit, in order. */
  marks: Array<{ id: string; status: EntryStatus | undefined }>;
  /** Current streak; the chip appears once it is known. */
  streak: number | null;
}

// 40 + 2×2 hit slop = 44 on native; web ignores hitSlop for the DOM box, so the button itself is 44 (QA-35).
const NAV_SIZE = Platform.OS === 'web' ? 44 : 40;
const NAV_SLOP = 2;

function gregorianLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return ar.today.gregorianDate(d ?? 1, ar.today.gregorianMonths[(m ?? 1) - 1] ?? '', y ?? 0);
}

/** DESIGN.md §6 DateHeader: Hijri first and large (§2), Gregorian under it, habit marks, streak. */
export function DateHeader(props: DateHeaderProps) {
  const { date, today, hijriAdjustment, onPrev, onNext, canPrev, canNext, hideNav, marks, streak } = props;
  const { colors, space, type } = useTheme();
  const relative =
    date === today ? ar.today.relToday : date === addDays(today, -1) ? ar.today.relYesterday : null;
  const weekday = ar.today.weekdays[dayOfWeek(date)] ?? '';
  const hijri = toHijri(date, hijriAdjustment);
  const done = marks.filter((m) => m.status === 'done').length;

  return (
    <View style={{ gap: space.s8, alignItems: 'center' }}>
      <View
        style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', gap: space.s8 }}
      >
        {/* Reading order: "previous" comes first (the start side in RTL) and points that way (§7 rule 3). */}
        {hideNav ? null : (
          <NavButton
            label={ar.today.prevDay}
            icon={ChevronRight}
            enabled={canPrev}
            onPress={onPrev}
          />
        )}
        <Text style={[type.labelMd, { flex: 1, textAlign: 'center', color: colors.textSecondary }]}>
          {ar.today.dayLabel(relative, weekday)}
        </Text>
        {hideNav ? null : (
          <NavButton label={ar.today.nextDay} icon={ChevronLeft} enabled={canNext} onPress={onNext} />
        )}
      </View>
      <Text
        testID="date-header-title"
        accessibilityRole="header"
        {...headingLevel(hideNav ? 2 : 1)}
        style={[type.displayHijri, { color: colors.textPrimary, textAlign: 'center' }]}
      >
        {hijri.formatted}
      </Text>
      <Text style={[type.bodySm, { color: colors.textSecondary }]}>{gregorianLabel(date)}</Text>
      <View
        accessible
        accessibilityLabel={ar.today.marksLabel(done, marks.length)}
        style={{ flexDirection: 'row', gap: space.s8, paddingVertical: space.s4 }}
      >
        {marks.map((m) => (
          <HabitMark key={m.id} status={m.status} />
        ))}
      </View>
      {streak !== null ? <StreakChip days={streak} /> : null}
    </View>
  );
}

function NavButton({
  label,
  icon: Icon,
  enabled,
  onPress,
}: {
  label: string;
  icon: LucideIcon;
  enabled: boolean;
  onPress(): void;
}) {
  const { colors, radius } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      aria-disabled={!enabled}
      disabled={!enabled}
      onPress={onPress}
      hitSlop={NAV_SLOP}
      style={({ pressed }) => ({
        width: NAV_SIZE,
        height: NAV_SIZE,
        borderRadius: radius.full,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: colors.borderSubtle,
        backgroundColor: pressed ? colors.actionPrimaryTint : colors.bgSurface,
        opacity: enabled ? 1 : 0.4,
      })}
    >
      <Icon
        color={enabled ? colors.textPrimary : colors.textTertiary}
        size={20}
        strokeWidth={1.75}
      />
    </Pressable>
  );
}
