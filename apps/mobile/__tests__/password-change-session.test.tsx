import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { SessionGate } from '../src/components/SessionGate';
import { SettingsView } from '../src/components/SettingsView';
import { SessionProvider, useAppSession } from '../src/hooks/SessionProvider';
import { resetSettingsCache } from '../src/hooks/useSettings';
import { ar } from '../src/messages/ar';
import { fakeDb, resetFakeDb } from './helpers/today-fixture';
import { PREVIEW_PASSWORD, seedPreviewDb } from '../src/preview/fixtures';

// Review fix: a password change makes supabase-js emit USER_UPDATED and SIGNED_IN for the same user. Settings must
// stay mounted (no splash) so its «saved» note is seen. The preview fake emits those events like supabase-js does.
jest.mock('expo-router', () => ({ router: { navigate: jest.fn() }, Redirect: () => null }));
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

test('USER_UPDATED then SIGNED_IN for the same user keep Settings mounted and «saved» visible', async () => {
  await render(
    <SessionProvider>
      <Tree />
    </SessionProvider>,
  );
  await screen.findByText(ar.settings.password.title);
  await act(async () => {});
  expect(mounts).toBe(1);

  await fireEvent.changeText(screen.getByLabelText(ar.settings.password.current), PREVIEW_PASSWORD);
  await fireEvent.changeText(screen.getByLabelText(ar.settings.password.next), 'a-new-secret');
  await fireEvent.changeText(screen.getByLabelText(ar.settings.password.confirm), 'a-new-secret');
  await fireEvent.press(screen.getByRole('button', { name: ar.settings.password.save }));
  // The fake emits SIGNED_IN (re-check) and USER_UPDATED (update) on the next ticks.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });

  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.getByText(ar.settings.password.saved)).toBeTruthy();
  expect(mounts).toBe(1);
});
