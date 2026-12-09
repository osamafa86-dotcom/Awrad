import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { AuthScreen } from '../../src/components/AuthScreen';
import { Button } from '../../src/components/Button';
import { ForgotPassword } from '../../src/components/ForgotPassword';
import { TextField } from '../../src/components/TextField';
import { setDocumentTitle } from '../../src/lib/documentTitle';
import { signIn } from '../../src/lib/signIn';
import { supabase } from '../../src/lib/supabase';
import { useTheme } from '../../src/lib/theme';
import { handOffOnce, isOneSiteWeb } from '../../src/lib/web';
import { webLoginTarget } from '../../src/lib/webGate';
import { ar } from '../../src/messages/ar';

/**
 * The one site (spec §7.1): on web the dashboard's /login is the only sign-in page, so this route (an old saved link,
 * /app/login) renders nothing and hands over to it, keeping `next`, in its place in the history (Back skips it).
 * Native keeps its own login screen; so do preview and a dev server without the /app base path (isOneSiteWeb).
 */
export default function Login() {
  return isOneSiteWeb() ? <ToDashboardLogin /> : <LoginForm />;
}

/**
 * The tabs' gate under this route (the root stack's anchor) hands off too: once per page (handOffOnce), and to this
 * route's own target (webGateTarget on /app/login), so the URL is the same whichever effect runs first.
 */
function ToDashboardLogin() {
  useEffect(() => {
    handOffOnce(webLoginTarget(window.location.search));
  }, []);
  return null;
}

function LoginForm() {
  const { space } = useTheme();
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
      footer={<ForgotPassword typedUsername={username} />}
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
            // A toggle button: a constant label inside a constant name (WCAG 2.5.3); the pressed state says it shows.
            label={ar.auth.show}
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
