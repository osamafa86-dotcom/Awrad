import { usernameToEmail } from '@awrad/domain';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { SessionGate } from '../src/components/SessionGate';
import { SettingsView } from '../src/components/SettingsView';
import { SessionProvider, useAppSession } from '../src/hooks/SessionProvider';
import { resetSettingsCache } from '../src/hooks/useSettings';
import { ar } from '../src/messages/ar';
import { fakeDb, resetFakeDb } from './helpers/today-fixture';
import { fakeSupabase } from '../src/preview/fakeSupabase';
import { PREVIEW_PASSWORD, PREVIEW_USERNAME, seedPreviewDb } from '../src/preview/fixtures';

// Review fix: a password change makes supabase-js emit USER_UPDATED for the same user (and SIGNED_IN, when a sign-in
// shares the session). Settings must stay mounted (no splash) so its note with the new password is seen. The preview
// fake emits those events like supabase-js does.
jest.mock('expo-router', () => ({ router: { navigate: jest.fn() }, Redirect: () => null, useFocusEffect: () => {} }));
jest.mock('../src/lib/supabase', () => ({ supabase: jest.requireActual('../src/preview/fakeSupabase').fakeSupabase }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.0.0' } } }));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: async () => ({ status: 'undetermined' }),
  setNotificationChannelAsync: jest.fn(),
  AndroidImportance: { DEFAULT: 3 },
}));
jest.mock('@react-native-community/datetimepicker', () => ({ __esModule: true, default: () => null }));

let mounts = 0;
function MountCounter() {
  const { useEffect } = jest.requireActual('react');
  useEffect(() => {
    mounts += 1;
  }, []);
  return null;
}
function Tree() {
  const { session, profile, loading, error } = useAppSession();
  return (
    <SessionGate session={session} profile={profile} loading={loading} error={error}>
      <MountCounter />
      <SettingsView />
    </SessionGate>
  );
}

beforeEach(() => {
  resetFakeDb();
  resetSettingsCache();
  seedPreviewDb(fakeDb);
  mounts = 0;
});

test('USER_UPDATED then SIGNED_IN for the same user keep Settings mounted and the new-password note visible', async () => {
  await render(
    <SessionProvider>
      <Tree />
    </SessionProvider>,
  );
  await screen.findByText(ar.settings.password.title);
  await act(async () => {});
  expect(mounts).toBe(1);

  // One field: the new password. The fake emits USER_UPDATED (update) on the next tick.
  await fireEvent.changeText(screen.getByLabelText(ar.settings.password.next), 'a-new-secret');
  await fireEvent.press(screen.getByRole('button', { name: ar.settings.password.save }));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.getByText(ar.settings.password.saved)).toBeTruthy();
  expect(screen.getByTestId('password-saved-value').props.children).toBe('a-new-secret');

  // A sign-in on the same session (another tab, a refresh) announces SIGNED_IN for the same user: still mounted.
  await act(async () => {
    await fakeSupabase.auth.signInWithPassword({ email: usernameToEmail(PREVIEW_USERNAME), password: PREVIEW_PASSWORD });
    await new Promise((r) => setTimeout(r, 20));
  });
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.getByText(ar.settings.password.saved)).toBeTruthy();
  expect(mounts).toBe(1);
});
