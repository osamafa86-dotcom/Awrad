import '../global.css';

import { useFonts } from 'expo-font';
import { Stack, ThemeProvider, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { enableScreens } from 'react-native-screens';

import { SessionProvider } from '../src/hooks/SessionProvider';
import { fontMap } from '../src/lib/fonts';
import { handleColdStartNotification, setupNotificationResponseHandler } from '../src/lib/notifications';
import { ensureRTL } from '../src/lib/rtl';
import { toNavigationTheme, useTheme } from '../src/lib/theme';
import { ar } from '../src/messages/ar';
import { registerServiceWorker } from '../src/pwa/register';

// RTL before anything renders; keep the splash up until the Arabic fonts are ready.
ensureRTL();
// QA-19: react-native-screens is off on web by default, so the navigators kept every visited tab mounted as a
// plain View behind the active one, still in the accessibility tree («حفظ اليوم» and 25 controls on الإعدادات).
// Enabled, inactive screens are display:none and hidden.
if (Platform.OS === 'web') enableScreens(true);
void SplashScreen.preventAutoHideAsync();

export { ErrorBoundary } from 'expo-router';

export const unstable_settings = {
  anchor: '(tabs)',
};

/**
 * PWA brief §A.4: on web, expo-router's root hands every screen zero safe-area insets (it never measures), so in the
 * installed app the tab bar sat on the iPhone's home indicator. On web this provider measures env(safe-area-inset-*)
 * once hydrated (zero until then, as rendered statically); native keeps expo-router's own provider.
 */
function WebSafeArea({ children }: { children: ReactNode }) {
  return Platform.OS === 'web' ? <SafeAreaProvider>{children}</SafeAreaProvider> : <>{children}</>;
}

export default function RootLayout() {
  const [loaded, error] = useFonts(fontMap);
  const theme = useTheme();
  const router = useRouter();
  const navigationTheme = useMemo(() => toNavigationTheme(theme), [theme]);
  const ready = loaded || error !== null;

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  // Web export only: the offline page and the home-screen app (PWA brief §A.3); does nothing on native.
  useEffect(() => registerServiceWorker(), []);

  // Reminder taps open Today; installs once (the helper ignores repeats and web).
  useEffect(() => {
    setupNotificationResponseHandler(router);
    void handleColdStartNotification(router);
  }, [router]);

  // A font error falls back to the system font rather than blocking the app.
  if (!ready) return null;

  return (
    <WebSafeArea>
      <ThemeProvider value={navigationTheme}>
        <StatusBar style={theme.scheme === 'dark' ? 'light' : 'dark'} />
        {/* One auth subscription; (tabs) is guarded by SessionGate, (auth) by AuthRouteGuard. */}
        <SessionProvider>
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="(auth)" />
            {/* A past day/week from the history list (F-40); the screen sets its own title. */}
            <Stack.Screen
              name="log/[period]/[date]"
              options={{ presentation: 'card', headerShown: true, headerBackTitle: ar.history.back }}
            />
          </Stack>
        </SessionProvider>
      </ThemeProvider>
    </WebSafeArea>
  );
}
