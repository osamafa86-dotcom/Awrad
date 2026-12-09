import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, Text, View } from 'react-native';

import { requestPasswordReset } from '../lib/forgotPassword';
import { supabase } from '../lib/supabase';
import { useTheme } from '../lib/theme';
import { ar } from '../messages/ar';
import { Button } from './Button';
import { TextField } from './TextField';

const t = ar.auth.forgot;

/**
 * «نسيت كلمة المرور؟» in the login screen's footer: a quiet button that opens a small section, where the username
 * (starting from the one typed in the form) goes to the account's supervisor. The status reads the same whether or
 * not the username exists; only a username that cannot exist, or the network, shows an error.
 */
export function ForgotPassword({ typedUsername }: { typedUsername: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="quiet"
        size="sm"
        fullWidth={false}
        label={t.button}
        expanded={open}
        onPress={() => setOpen((shown) => !shown)}
      />
      {/* Mounted on each opening, so it starts again from the form's username. */}
      {open ? <ForgotPanel initialUsername={typedUsername} /> : null}
    </>
  );
}

function ForgotPanel({ initialUsername }: { initialUsername: string }) {
  const { colors, radius, space, type } = useTheme();
  const [username, setUsername] = useState(initialUsername);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  // iOS VoiceOver ignores accessibilityLiveRegion (Android-only): announce the status explicitly.
  useEffect(() => {
    if (sent && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(t.sent);
  }, [sent]);

  const submit = async () => {
    if (pending) return;
    setError(null);
    setSent(false);
    setPending(true);
    try {
      const result = await requestPasswordReset(supabase, username);
      if (result.ok) setSent(true);
      else setError(t.errors[result.error]);
    } finally {
      setPending(false);
    }
  };

  return (
    <View
      testID="forgot-panel"
      style={{
        alignSelf: 'stretch',
        gap: space.s16,
        padding: space.s16,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: colors.borderSubtle,
        backgroundColor: colors.bgSunken,
      }}
    >
      <Text style={[type.bodySm, { color: colors.textSecondary }]}>{t.explain}</Text>
      <TextField
        label={t.usernameLabel}
        value={username}
        onChangeText={(text) => {
          setUsername(text);
          // The message describes the last request only.
          setError(null);
          setSent(false);
        }}
        error={error ?? undefined}
        ltr
        autoCapitalize="none"
        autoComplete="username"
        autoCorrect={false}
        textContentType="username"
        returnKeyType="send"
        onSubmitEditing={() => void submit()}
      />
      <Button
        variant="secondary"
        label={pending ? t.sending : t.submit}
        accessibilityLabel={t.submit}
        loading={pending}
        onPress={() => void submit()}
      />
      {sent ? (
        <Text role="status" accessibilityLiveRegion="polite" style={[type.bodySm, { color: colors.statusDone }]}>
          {t.sent}
        </Text>
      ) : null}
    </View>
  );
}
