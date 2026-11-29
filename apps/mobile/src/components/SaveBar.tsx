import { Text, View } from 'react-native';

import { useTheme } from '../lib/theme';
import { contentColumn } from '../lib/web';
import { ar } from '../messages/ar';
import { Button } from './Button';

export interface SaveBarProps {
  canSave: boolean;
  saving: boolean;
  onSave(): void;
  onMarkAllDone(): void;
  /** The single reason line (disabled: the first habit without a status; after a save: its outcome, QA-03). */
  reason: string;
  /** The line reports a failed save (QA-03): shown in the error colour. */
  reasonIsError?: boolean;
  /** Short windows (QA-21): drawn at the end of the scrolling content instead of pinned to the bottom. */
  inline?: boolean;
  /** Extra bottom padding when no tab bar sits below (the tab bar already covers the safe area). */
  bottomInset?: number;
  /** The primary button's label; defaults to «حفظ اليوم». */
  saveLabel?: string;
}

/**
 * DESIGN.md §6 SaveBar: empty · incomplete · ready. Sticky above the tab bar: «تعليم الكل تم» then
 * «حفظ اليوم» — the primary action last in the row (§7 rule 3), with one reason line above (rule 6).
 */
export function SaveBar({
  canSave,
  saving,
  onSave,
  onMarkAllDone,
  reason,
  reasonIsError = false,
  inline = false,
  bottomInset = 0,
  saveLabel = ar.today.save,
}: SaveBarProps) {
  const { colors, radius, space, type } = useTheme();
  return (
    <View
      testID="save-bar"
      style={
        inline
          ? {
              paddingVertical: space.s12,
              paddingHorizontal: space.s16,
              borderRadius: radius.lg,
              borderWidth: 1,
              borderColor: colors.borderSubtle,
              backgroundColor: colors.bgSurface,
            }
          : {
              paddingHorizontal: space.s16,
              paddingTop: space.s12,
              paddingBottom: space.s12 + bottomInset,
              borderTopWidth: 1,
              borderTopColor: colors.borderSubtle,
              backgroundColor: colors.bgSurface,
            }
      }
    >
      <View style={[contentColumn, { gap: space.s8 }]}>
        <Text
          testID="save-bar-reason"
          accessibilityLiveRegion="polite"
          style={[
            type.caption,
            {
              color: reasonIsError ? colors.statusNotdone : colors.textSecondary,
            },
          ]}
        >
          {reason}
        </Text>
        <View style={{ flexDirection: 'row', gap: space.s12 }}>
          <View style={{ flex: 1 }}>
            <Button
              label={ar.today.markAllDone}
              variant="secondary"
              size="lg"
              onPress={onMarkAllDone}
              disabled={saving}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Button
              label={saveLabel}
              size="lg"
              onPress={onSave}
              disabled={!canSave}
              loading={saving}
            />
          </View>
        </View>
      </View>
    </View>
  );
}
