import { useRef, useState, type ComponentRef } from 'react';
import { I18nManager, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { useTheme } from '../lib/theme';
import { ar } from '../messages/ar';

export interface OtpInputProps {
  value: string;
  onChange: (value: string) => void;
  /** Called once when the last digit is entered (typed or pasted). */
  onComplete?: (value: string) => void;
  length?: number;
  error?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
}

/**
 * Row that always reads left to right. Web: CSS `direction: ltr` (I18nManager.isRTL is false there).
 * Native: `direction` is not honoured on Android, and under forceRTL `row` is mirrored, so flip
 * with `row-reverse` instead.
 */
export function otpRowStyle(isRTL: boolean, os: typeof Platform.OS) {
  return os === 'web'
    ? ({ direction: 'ltr', flexDirection: 'row' } as const)
    : ({ flexDirection: isRTL ? 'row-reverse' : 'row' } as const);
}

const BOX_W = 48;
const BOX_H = 56;

/**
 * DESIGN.md §6 OtpInput: empty · partial · complete · error. One real (invisible) input owns the
 * text, so paste, SMS autofill and backspace work natively; the boxes only display it. The row
 * is `direction: ltr` — the one place besides email where the RTL UI reads left to right.
 */
export function OtpInput({
  value,
  onChange,
  onComplete,
  length = 6,
  error = false,
  disabled = false,
  autoFocus = false,
}: OtpInputProps) {
  const { colors, radius, space, type } = useTheme();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);
  const activeIndex = Math.min(value.length, length - 1);

  const handleChange = (raw: string) => {
    const next = raw.replace(/\D/g, '').slice(0, length);
    if (next === value) return;
    onChange(next);
    if (next.length === length) onComplete?.(next);
  };

  return (
    <View>
      <View testID="otp-row" style={[otpRowStyle(I18nManager.isRTL, Platform.OS), { justifyContent: 'center', gap: space.s8 }]}>
        {Array.from({ length }, (_, i) => {
          const digit = value[i] ?? '';
          const isActive = focused && !disabled && i === activeIndex;
          const borderColor = error ? colors.statusNotdone : isActive ? colors.borderFocus : colors.borderInput;
          return (
            <Pressable
              key={i}
              accessible={false}
              importantForAccessibility="no-hide-descendants"
              onPress={() => input.current?.focus()}
              testID={`otp-box-${i}`}
              style={{
                // Up to 48 wide, narrower when six boxes and their gaps do not fit (a 320 px phone has 288 px).
                flexBasis: BOX_W,
                flexShrink: 1,
                maxWidth: BOX_W,
                height: BOX_H,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: radius.md,
                borderWidth: isActive || error ? 2 : 1,
                borderColor,
                backgroundColor: colors.bgSurface,
              }}
            >
              <Text style={[type.numberLg, { color: colors.textPrimary }]}>{digit}</Text>
            </Pressable>
          );
        })}
      </View>
      <TextInput
        ref={input}
        value={value}
        onChangeText={handleChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        editable={!disabled}
        autoFocus={autoFocus}
        maxLength={length}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        caretHidden
        accessibilityLabel={ar.auth.otpLabel}
        aria-invalid={error ? true : undefined}
        // Invisible but full-size, so taps, long-press paste and autofill hit the real input. bodyMd's 16 px: iOS zooms
        // the page in when a field under 16 px takes focus, a hidden one too (PWA brief §A.4).
        style={[StyleSheet.absoluteFill, { opacity: 0, writingDirection: 'ltr', fontSize: type.bodyMd.fontSize }]}
      />
    </View>
  );
}
