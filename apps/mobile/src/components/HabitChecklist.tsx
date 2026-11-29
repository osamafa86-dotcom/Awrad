import type { HabitDef } from '@awrad/domain';
import type { LucideIcon } from 'lucide-react-native';
import CheckCheck from 'lucide-react-native/icons/check-check';
import Minus from 'lucide-react-native/icons/minus';
import { Platform, Pressable, Text, View } from 'react-native';

import { useTheme } from '../lib/theme';
import { markStatus } from '../lib/today';
import { webOnly } from '../lib/web';
import { ar } from '../messages/ar';
import { ChecklistChip } from './ChecklistChip';
import { HabitTitle } from './HabitRow';

export interface HabitChecklistProps {
  habit: HabitDef;
  checkedIds: string[];
  notRequired: boolean;
  onChange(next: { checkedItemIds: string[]; notRequired: boolean }): void;
  disabled?: boolean;
}

/** 44 on web, where hitSlop does not grow the DOM box (QA-35); native keeps 32 + 6 + 6 of slop. */
const ACTION_HEIGHT = Platform.OS === 'web' ? 44 : 32;
const BAR_WIDTH = 64;
const BAR_HEIGHT = 6;

/**
 * DESIGN.md §6 HabitChecklist: open · complete · not required. Counter «10/13» without spaces
 * (§7 rule 4); partial lists stay incomplete (rule 7); gold only once every item is checked (rule 1).
 */
export function HabitChecklist({
  habit,
  checkedIds,
  notRequired,
  onChange,
  disabled = false,
}: HabitChecklistProps) {
  const { colors, radius, space, type } = useTheme();
  const checked = new Set(checkedIds);
  const total = habit.items.length;
  const done = notRequired ? 0 : habit.items.filter((i) => checked.has(i.id)).length;
  const complete = !notRequired && total > 0 && done === total;
  const status = markStatus(habit, { checkedItemIds: checkedIds, notRequired });

  const toggle = (itemId: string) => {
    const next = checked.has(itemId)
      ? checkedIds.filter((id) => id !== itemId)
      : [...checkedIds, itemId];
    onChange({ checkedItemIds: next, notRequired: false });
  };

  return (
    <View style={{ gap: space.s12, paddingVertical: space.s16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.s12 }}>
        <HabitTitle habit={habit} status={status} />
        <View
          accessibilityRole="progressbar"
          accessibilityLabel={ar.today.progressLabel(done, total)}
          accessibilityValue={{ min: 0, max: total, now: done }}
          style={{ alignItems: 'flex-end', gap: space.s4 }}
        >
          {/* The counter string is bidi-isolated (LRI…PDI) so «10/13» keeps its order in RTL. */}
          <Text
            style={[
              type.numberMd,
              {
                color: complete
                  ? colors.goldText
                  : notRequired
                    ? colors.textTertiary
                    : colors.textPrimary,
              },
            ]}
          >
            {ar.today.counter(done, total)}
          </Text>
          <View
            style={{
              width: BAR_WIDTH,
              height: BAR_HEIGHT,
              borderRadius: radius.full,
              backgroundColor: colors.bgSunken,
            }}
          >
            <View
              style={{
                width: total > 0 ? (BAR_WIDTH * done) / total : 0,
                height: BAR_HEIGHT,
                borderRadius: radius.full,
                backgroundColor: complete ? colors.goldGilt : colors.actionPrimary,
              }}
            />
          </View>
        </View>
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s8 }}>
        {habit.items.map((item) => (
          <ChecklistChip
            key={item.id}
            label={item.name}
            checked={!notRequired && checked.has(item.id)}
            disabled={disabled || notRequired}
            onToggle={() => toggle(item.id)}
          />
        ))}
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s24 }}>
        <ChecklistAction
          label={ar.today.checkAll}
          icon={CheckCheck}
          disabled={disabled}
          onPress={() =>
            onChange({ checkedItemIds: habit.items.map((i) => i.id), notRequired: false })
          }
        />
        <ChecklistAction
          // QA-09: a weekly list is «not required this week».
          label={
            habit.frequency === 'weekly' ? ar.today.notRequiredThisWeek : ar.today.notRequiredToday
          }
          icon={Minus}
          selected={notRequired}
          disabled={disabled}
          onPress={() => onChange({ checkedItemIds: [], notRequired: !notRequired })}
        />
      </View>
    </View>
  );
}

function ChecklistAction({
  label,
  icon: Icon,
  onPress,
  selected,
  disabled,
}: {
  label: string;
  icon: LucideIcon;
  onPress(): void;
  selected?: boolean;
  disabled?: boolean;
}) {
  const { colors, radius, space, type } = useTheme();
  return (
    <Pressable
      // A toggle («غير مطلوب اليوم») is announced as a checkbox with its state; a one-shot action as a button.
      accessibilityRole={selected === undefined ? 'button' : 'checkbox'}
      accessibilityLabel={label}
      aria-disabled={disabled}
      aria-checked={selected}
      disabled={disabled}
      onPress={onPress}
      // QA-06: Space toggles the «غير مطلوب» checkbox (react-native-web maps Space for buttons only).
      {...webOnly({
        onKeyDown: (e: { key: string; preventDefault(): void }) => {
          if (disabled || selected === undefined || (e.key !== ' ' && e.key !== 'Spacebar')) return;
          e.preventDefault();
          onPress();
        },
      })}
      hitSlop={{ top: 6, bottom: 6 }}
      style={({ pressed }) => ({
        minHeight: ACTION_HEIGHT,
        minWidth: 44,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.s4,
        paddingHorizontal: space.s8,
        borderRadius: radius.sm,
        borderWidth: 1,
        // Unselected: the border matches the card surface, so only the selected state shows one.
        borderColor: selected ? colors.borderStrong : colors.bgSurface,
        backgroundColor: pressed ? colors.actionPrimaryTint : undefined,
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <Icon color={colors.textLink} size={16} strokeWidth={1.75} />
      <Text style={[type.labelSm, { color: colors.textLink }]}>{label}</Text>
    </Pressable>
  );
}
