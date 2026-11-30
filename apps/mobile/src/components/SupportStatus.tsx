import CircleCheck from 'lucide-react-native/icons/circle-check';
import Clock from 'lucide-react-native/icons/clock';
import { Text, View } from 'react-native';

import { useTheme } from '../lib/theme';
import { ar } from '../messages/ar';

/**
 * OQ-3 (owner decision): under the weekly support field, what became of the request saved with that week —
 * sent and awaiting (`open`) or seen by the sheikh or the supervisor (`handled`). Only `logs.support_status` is shown;
 * the staff's internal note is never read. Neutral and green tokens: gold stays for completion (DESIGN rule 3).
 */
export function SupportStatus({ status }: { status: 'open' | 'handled' }) {
  const { colors, radius, space, type } = useTheme();
  const handled = status === 'handled';
  const text = handled ? ar.weekly.supportStatus.handled : ar.weekly.supportStatus.open;
  const Icon = handled ? CircleCheck : Clock;
  const fg = handled ? colors.statusDone : colors.statusNeutral;
  return (
    <View
      testID="support-status"
      accessible
      accessibilityLabel={`${ar.weekly.supportStatus.label}: ${text}`}
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: space.s8,
        paddingVertical: space.s8,
        paddingHorizontal: space.s12,
        borderRadius: radius.md,
        backgroundColor: handled ? colors.statusDoneTint : colors.statusNeutralTint,
      }}
    >
      <Icon color={fg} size={18} strokeWidth={1.75} />
      <Text style={[type.bodySm, { flex: 1, color: colors.textPrimary }]}>{text}</Text>
    </View>
  );
}
