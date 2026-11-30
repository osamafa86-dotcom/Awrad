import { Modal, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TIMEZONES, zoneName } from '../lib/timezones';
import { useTheme } from '../lib/theme';
import { headingLevel } from '../lib/web';
import { ar } from '../messages/ar';
import { Button } from './Button';
import { ListRow } from './ListRow';

export interface TimezonePickerProps {
  visible: boolean;
  /** The profile's own zone, null = the group's default. */
  selected: string | null;
  /** The zone «افتراضي المجموعة» stands for (the group's), named under that row (QA-43). */
  groupZone?: string;
  onSelect: (timezone: string | null) => void;
  onClose: () => void;
}

/** A simple sheet listing the common zones plus «افتراضي المجموعة» (null). */
export function TimezonePicker({ visible, selected, groupZone, onSelect, onClose }: TimezonePickerProps) {
  const { colors, radius, space, type } = useTheme();
  // «إغلاق» stays clear of the home indicator (PWA brief §A.4), like the deletion sheet's buttons.
  const insets = useSafeAreaInsets();
  const names = ar.settings.zoneNames;
  const options: Array<{ id: string | null; label: string; subtitle?: string }> = [
    {
      id: null,
      label: ar.settings.groupDefault,
      subtitle: groupZone ? ar.settings.effectiveZone(zoneName(groupZone, names)) : undefined,
    },
    ...TIMEZONES.map((z) => ({ id: z as string | null, label: zoneName(z, names) })),
  ];
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: colors.bgScrim }}>
        <View
          accessibilityViewIsModal
          style={{
            maxHeight: '80%',
            gap: space.s8,
            paddingTop: space.s24,
            paddingBottom: space.s16 + insets.bottom,
            borderTopStartRadius: radius.xxl,
            borderTopEndRadius: radius.xxl,
            backgroundColor: colors.bgSurface,
          }}
        >
          <Text
            accessibilityRole="header"
            {...headingLevel(2)}
            style={[type.titleLg, { color: colors.textPrimary, paddingHorizontal: space.s24 }]}
          >
            {ar.settings.timezonePickerTitle}
          </Text>
          <ScrollView>
            {options.map((o) => (
              <ListRow
                key={o.id ?? 'group-default'}
                kind="value"
                title={o.label}
                subtitle={o.subtitle}
                value={o.id === selected ? ar.settings.selected : undefined}
                onPress={() => onSelect(o.id)}
              />
            ))}
          </ScrollView>
          <View style={{ paddingHorizontal: space.s16 }}>
            <Button label={ar.settings.close} variant="secondary" onPress={onClose} />
          </View>
        </View>
      </View>
    </Modal>
  );
}
