import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { AuthScreen } from '../../src/components/AuthScreen';
import { Button } from '../../src/components/Button';
import { TextField } from '../../src/components/TextField';
import { setDocumentTitle } from '../../src/lib/documentTitle';
import { signIn } from '../../src/lib/signIn';
import { supabase } from '../../src/lib/supabase';
import { useTheme } from '../../src/lib/theme';
import { ar } from '../../src/messages/ar';

export default function Login() {
  const { colors, space, type } = useTheme();
  useEffect(() => setDocumentTitle(ar.auth.loginTitle), []);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [reveal, setReveal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async () => {
    if (pending) return;
    setError(null);
    setPending(true);
    try {
      const result = await signIn(supabase.auth, username, password);
      // On success the session guard (AuthRouteGuard) moves the student on.
      if (!result.ok) setError(ar.auth.errors[result.error]);
    } finally {
      setPending(false);
    }
  };

  const clearError = () => {
    if (error) setError(null);
  };

  return (
    <AuthScreen
      title={ar.auth.loginTitle}
      subtitle={ar.auth.loginSubtitle}
      footer={<Text style={[type.bodySm, { color: colors.textSecondary }]}>{ar.auth.forgot}</Text>}
    >
      <TextField
        label={ar.auth.usernameLabel}
        value={username}
        onChangeText={(text) => {
          setUsername(text);
          clearError();
        }}
        ltr
        autoCapitalize="none"
        autoComplete="username"
        autoCorrect={false}
        textContentType="username"
        returnKeyType="next"
      />
      <View style={{ gap: space.s4 }}>
        <TextField
          label={ar.auth.passwordLabel}
          value={password}
          onChangeText={(text) => {
            setPassword(text);
            clearError();
          }}
          error={error ?? undefined}
          ltr
          secureTextEntry={!reveal}
          autoCapitalize="none"
          autoComplete="current-password"
          autoCorrect={false}
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
        />
        <View style={{ alignItems: 'flex-start' }}>
          <Button
            variant="quiet"
            size="sm"
            fullWidth={false}
            label={reveal ? ar.auth.hidePassword : ar.auth.showPassword}
            // One accessible name; the pressed state says whether the password shows (the visible text names the action).
            accessibilityLabel={ar.auth.showPassword}
            pressed={reveal}
            onPress={() => setReveal((v) => !v)}
          />
        </View>
      </View>
      <Button
        label={pending ? ar.auth.signingIn : ar.auth.signIn}
        accessibilityLabel={ar.auth.signIn}
        loading={pending}
        onPress={() => void submit()}
      />
    </AuthScreen>
  );
}
