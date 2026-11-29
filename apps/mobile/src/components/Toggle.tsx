import { Platform, Switch, View } from 'react-native';

import { useTheme } from '../lib/theme';
import { webOnly } from '../lib/web';

export interface ToggleProps {
  value: boolean;
  onValueChange: (value: boolean) => void;
  /** Spoken name of the switch (the row title). */
  label: string;
  disabled?: boolean;
}

const MIN_TOUCH = 44;

/**
 * DESIGN.md §6 Toggle: RN `Switch` in token colours; the on-state uses the primary action colour, never gold.
 *
 * Web (react-native-web), QA-07/QA-18:
 * - the 44 pt hit area is a wrapper, so the Switch keeps its own size and the thumb stays on the track;
 * - RNW places the thumb with start/end styles resolved from its own writing direction (LTR unless told), while
 *   the layout follows the document's RTL: the wrapper's `dir` puts both on RTL (on = thumb at the start side);
 * - the ON thumb needs `activeThumbColor` (RNW's default is teal);
 * - RNW already renders a named `<input role="switch">`; a role or state on the Switch itself landed on its root
 *   View and made a second, unnamed, focusable switch. Native keeps role and state for its screen readers.
 */
export function Toggle({ value, onValueChange, label, disabled = false }: ToggleProps) {
  const { colors } = useTheme();
  const web = Platform.OS === 'web';
  return (
    <View
      style={{ minHeight: MIN_TOUCH, minWidth: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' }}
      {...webOnly({ dir: 'rtl' })}
    >
      <Switch
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        accessibilityLabel={label}
        {...(web
          ? webOnly({ activeThumbColor: colors.bgSurface })
          : {
              accessibilityRole: 'switch' as const,
              // Native screen readers read accessibilityState.
              accessibilityState: { checked: value, disabled },
              'aria-checked': value,
              'aria-disabled': disabled,
            })}
        trackColor={{ false: colors.borderInput, true: colors.actionPrimary }}
        thumbColor={colors.bgSurface}
        ios_backgroundColor={colors.borderInput}
        style={web ? { height: 24 } : { minHeight: MIN_TOUCH, minWidth: 52 }}
      />
    </View>
  );
}
