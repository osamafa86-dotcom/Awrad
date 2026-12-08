import { MIN_PASSWORD_LENGTH } from '@awrad/domain';
import { requestAccountDeletion } from '@awrad/supabase-client';
import DateTimePicker from '@react-native-community/datetimepicker';
import Constants from 'expo-constants';
import * as Linking from 'expo-linking';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, ScrollView, Text, View, type TextStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAppSession } from '../hooks/SessionProvider';
import { useProfileSettings, type ProfileSettingsPatch } from '../hooks/useProfileSettings';
import { useSettings } from '../hooks/useSettings';
import {
  devicePushStatus,
  registerForPushDetailed,
  unregisterThisDevice,
  type DevicePushStatus,
} from '../lib/notifications';
import { changePassword } from '../lib/changePassword';
import { supabase } from '../lib/supabase';
import { useTheme } from '../lib/theme';
import { zoneName } from '../lib/timezones';
import { contentColumn, headingLevel } from '../lib/web';
import { DASHBOARD_HOME } from '../lib/webGate';
import { ar } from '../messages/ar';
import { Button } from './Button';
import { ConfirmDeleteSheet } from './ConfirmDeleteSheet';
import { ListRow } from './ListRow';
import { TextField } from './TextField';
import { TimezonePicker } from './TimezonePicker';
import { Toggle } from './Toggle';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const pad = (n: number) => String(n).padStart(2, '0');
/** How long «حُفظ ✓» stays after a settings change reaches the server (QA-13). */
const SAVED_MS = 2500;

/** QA-33: the hint itself uses Arabic-Indic digits («٢٤ ساعة»), so «٢١:٣٠» (and Persian ۲۱:۳۰) is accepted. */
export function normalizeDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) & 0xf));
}

function Section({ title, children }: { title?: string; children: ReactNode }) {
  const { colors, radius, space, type } = useTheme();
  return (
    <View style={{ gap: space.s8 }}>
      {title ? (
        <Text
          accessibilityRole="header"
          {...headingLevel(2)}
          style={[type.labelMd, { color: colors.textSecondary, paddingHorizontal: space.s4 }]}
        >
          {title}
        </Text>
      ) : null}
      <View
        style={{
          overflow: 'hidden',
          borderRadius: radius.lg,
          borderWidth: 1,
          borderColor: colors.borderSubtle,
          backgroundColor: colors.bgSurface,
        }}
      >
        {children}
      </View>
    </View>
  );
}

/** Web only: let a long unbroken string (a username) wrap at any character (React Native's style types lack it). */
function breakAnywhereOnWeb(): TextStyle | null {
  // why: react-native-web passes CSS `word-break` through; native Text wraps such strings on its own.
  return Platform.OS === 'web' ? ({ wordBreak: 'break-all' } as TextStyle) : null;
}

/**
 * OQ-4 (owner decision): who is signed in — full name, group and username — so a shared phone shows whose account
 * this is. Every line wraps (DESIGN rule 9: no truncation of a name); the username reads left to right, isolated.
 */
function AccountHeader({ name, group, username }: { name: string; group: string | null; username: string | null }) {
  const { colors, radius, space, type } = useTheme();
  return (
    <View
      testID="account-header"
      style={{
        gap: space.s4,
        padding: space.s16,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: colors.borderSubtle,
        backgroundColor: colors.bgSurface,
      }}
    >
      <Text testID="account-name" style={[type.titleLg, { color: colors.textPrimary }]}>
        {name}
      </Text>
      {group ? (
        <Text
          testID="account-group"
          accessibilityLabel={`${ar.settings.account.group}: ${group}`}
          style={[type.bodyMd, { color: colors.textSecondary }]}
        >
          {group}
        </Text>
      ) : null}
      {username ? (
        // The username makes its own line left-to-right by its style, not by isolate characters (a copy would carry
        // them); the wrapper keeps that line at the start edge like the lines above it (no physical alignment). A
        // username is at most 30 characters with no break point, so it is capped at the card's width and on web may
        // break anywhere.
        <View style={{ alignItems: 'flex-start' }}>
          <Text
            testID="account-username"
            accessibilityLabel={`${ar.settings.account.username}: ${username}`}
            style={[
              type.bodySm,
              { color: colors.textSecondary, writingDirection: 'ltr', maxWidth: '100%' },
              breakAnywhereOnWeb(),
            ]}
          >
            {username}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/**
 * The student's own new password (brief 2026-12-07): one field, visible by default, with no current password (many
 * have lost the first one) and no confirmation. iOS offers no generated password (autoComplete off, textContentType
 * none), so what is saved is what the student typed and saw. An error uses the login screen's pattern (TextField's
 * polite alert under the field). A success shows the password that was set, large and left to right, until the
 * student types again or leaves Settings: it lives in this component's state only and is never logged.
 */
function PasswordSection() {
  const { colors, space, type } = useTheme();
  const t = ar.settings.password;
  const min = MIN_PASSWORD_LENGTH.student;
  const [next, setNext] = useState('');
  const [visible, setVisible] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // Tabs stay mounted, so leaving Settings is a blur: the new password leaves the screen with it.
  useFocusEffect(useCallback(() => () => setSaved(null), []));

  const submit = async () => {
    if (pending) return;
    setError(null);
    setSaved(null);
    setPending(true);
    try {
      const result = await changePassword(supabase.auth, next, min);
      if (result.ok) {
        setNext('');
        setSaved(result.password);
      } else {
        const copy = t.errors[result.error];
        setError(typeof copy === 'function' ? copy(min) : copy);
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <Section title={t.title}>
      <View testID="password-section" style={{ gap: space.s16, padding: space.s16 }}>
        <View style={{ gap: space.s4 }}>
          <TextField
            label={t.next}
            helper={t.helper(min)}
            error={error ?? undefined}
            value={next}
            onChangeText={(text) => {
              setNext(text);
              setError(null);
              setSaved(null);
            }}
            ltr
            secureTextEntry={!visible}
            autoComplete="off"
            textContentType="none"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
          />
          <View style={{ alignItems: 'flex-start' }}>
            <Button
              variant="quiet"
              size="sm"
              fullWidth={false}
              // A toggle button: a constant label inside a constant name (WCAG 2.5.3); the pressed state says it shows.
              label={t.show}
              accessibilityLabel={t.showLabel}
              pressed={visible}
              onPress={() => setVisible((shown) => !shown)}
            />
          </View>
        </View>
        <View testID="password-saved" accessibilityLiveRegion="polite" style={{ gap: space.s4 }}>
          {saved !== null ? (
            <>
              <Text style={[type.bodyMd, { color: colors.textLink }]}>{t.saved}</Text>
              {/* Left to right by its style, at the start edge like the lines around it; a long one wraps anywhere.
                  No isolate characters: the student may copy it, and a copy must sign in. */}
              <View style={{ alignItems: 'flex-start' }}>
                <Text
                  testID="password-saved-value"
                  selectable
                  style={[
                    type.titleLg,
                    { color: colors.textPrimary, writingDirection: 'ltr', maxWidth: '100%' },
                    breakAnywhereOnWeb(),
                  ]}
                >
                  {saved}
                </Text>
              </View>
              <Text style={[type.bodySm, { color: colors.textSecondary }]}>{t.keepIt}</Text>
            </>
          ) : null}
        </View>
        <Button
          label={pending ? t.saving : t.save}
          accessibilityLabel={t.save}
          loading={pending}
          disabled={pending}
          onPress={() => void submit()}
        />
      </View>
    </Section>
  );
}

/** Web has no native picker: a typed `HH:MM` field that commits only a valid 24h time. */
function WebTimeField({ value, onCommit }: { value: string; onCommit: (t: string) => void }) {
  const { space } = useTheme();
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const invalid = !TIME_RE.test(normalizeDigits(text));
  return (
    <View style={{ padding: space.s16 }}>
      <TextField
        label={ar.settings.reminderTime}
        helper={ar.settings.reminderTimeHint}
        error={invalid ? ar.settings.reminderTimeInvalid : undefined}
        value={text}
        ltr
        onChangeText={(t) => {
          setText(t);
          const time = normalizeDigits(t);
          if (TIME_RE.test(time) && time !== value) onCommit(time);
        }}
      />
    </View>
  );
}

/** QA-34: on web a page outside the app opens in a new tab instead of replacing the app. */
function openExternal(url: string): void {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener');
    return;
  }
  void Linking.openURL(url);
}

/** الإعدادات (F-50…F-52; DESIGN.md m24, m25, d24, w02). Data lives in the hooks; this only composes rows. */
export function SettingsView() {
  const { colors, radius, space, type } = useTheme();
  const { session, profile, signOut } = useAppSession();
  const uid = session?.user.id ?? null;
  const prefs = useProfileSettings();
  const app = useSettings();
  const isWeb = Platform.OS === 'web';

  // This device's registration (mobile I1): the switch shows it, not whether some other phone of the user has a token.
  const [push, setPush] = useState<DevicePushStatus | null>(isWeb ? 'unavailable' : null);
  const [pushAttempted, setPushAttempted] = useState(false);
  const [pushError, setPushError] = useState(false);
  const [draftTime, setDraftTime] = useState<Date | null>(null);
  const [deletionOpen, setDeletionOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [zonePicker, setZonePicker] = useState(false);
  const [timePicker, setTimePicker] = useState(false);

  // One read each: is this device registered for this user / is a deletion request open?
  useEffect(() => {
    if (!uid) return;
    let live = true;
    // Independent reads: one failing must not leave the other control stuck.
    const device: Promise<DevicePushStatus> = isWeb ? Promise.resolve('unavailable') : devicePushStatus(uid);
    const requests = Promise.resolve(
      supabase.from('deletion_requests').select('id').eq('user_id', uid).is('handled_at', null).limit(1),
    );
    void Promise.allSettled([device, requests]).then(([d, r]) => {
      if (!live) return;
      setPush(d.status === 'fulfilled' ? d.value : 'not-registered');
      setDeletionOpen(r.status === 'fulfilled' && !r.value.error && (r.value.data?.length ?? 0) > 0);
    });
    return () => {
      live = false;
    };
  }, [uid, isWeb]);

  // QA-13: a change that reached the server says so for a moment, in a polite live region.
  const [saved, setSaved] = useState(false);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (savedTimer.current) clearTimeout(savedTimer.current);
    },
    [],
  );
  const { update } = prefs;
  const save = useCallback(
    (patch: ProfileSettingsPatch) => {
      setSaved(false);
      void update(patch).then((ok) => {
        if (!ok) return;
        setSaved(true);
        if (savedTimer.current) clearTimeout(savedTimer.current);
        savedTimer.current = setTimeout(() => setSaved(false), SAVED_MS);
      });
    },
    [update],
  );

  // QA-13: «off» is stored as no time, so remember the last one chosen; switching back on restores it.
  const lastTime = useRef<string | null>(null);
  useEffect(() => {
    if (prefs.reminderTime) lastTime.current = prefs.reminderTime;
  }, [prefs.reminderTime]);

  const enablePush = async () => {
    setPushAttempted(true);
    setPushError(false);
    try {
      const result = await registerForPushDetailed();
      if (result.status === 'no-user') setPushError(true);
      else setPush(result.status === 'granted' ? 'registered' : result.status);
    } catch {
      setPushError(true);
    }
  };

  const togglePush = async (next: boolean) => {
    if (next) return enablePush();
    setPushError(false);
    try {
      await unregisterThisDevice(uid);
      setPush('not-registered');
    } catch {
      setPushError(true);
    }
  };

  /** A reminder switched on (mobile I2): register this device in context if it is not yet, so the reminder can arrive. */
  const reminderSwitchedOn = () => {
    if (!isWeb && push !== 'registered' && push !== 'unavailable') void enablePush();
  };

  const requestDeletion = async (): Promise<boolean> => {
    await requestAccountDeletion(supabase);
    setDeletionOpen(true);
    return true;
  };

  const reminderOn = prefs.reminderTime !== null;
  // A reminder is on, so this device should be able to receive it (spec §12, F-50/F-51).
  const wantsReminders = reminderOn || prefs.weeklyReminder;
  const showDenied = !isWeb && push === 'denied' && (wantsReminders || pushAttempted);
  const showNeedPush = !isWeb && push === 'not-registered' && wantsReminders;
  const showUnavailable = !isWeb && push === 'unavailable' && (wantsReminders || pushAttempted);
  // One site (spec §7.6): on web the privacy page is this site's own; native opens the configured dashboard site.
  const adminUrl = process.env.EXPO_PUBLIC_ADMIN_URL; // read literally so Expo inlines it
  const privacyUrl = isWeb ? '/privacy' : adminUrl ? `${adminUrl}/privacy` : null;
  // Spec §7.4: staff who record their own awrad use the student web too; from here they go back to the dashboard.
  const staffOnWeb = isWeb && (profile?.role === 'supervisor' || profile?.role === 'admin');
  const effectiveZone = app.timezone;
  const [h, m] = (prefs.reminderTime ?? app.defaultReminderTime).split(':').map(Number);
  const commitTime = (d: Date) => {
    const t = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    if (t !== prefs.reminderTime) save({ reminder_time: t });
  };
  const pickerDate = new Date(2026, 0, 1, h, m);

  const banner = (text: string, tone: 'error' | 'info', action?: ReactNode) => (
    <View
      accessibilityRole={tone === 'error' ? 'alert' : undefined}
      style={{
        gap: space.s12,
        padding: space.s16,
        borderRadius: radius.lg,
        backgroundColor: tone === 'error' ? colors.statusNotdoneTint : colors.statusNeutralTint,
      }}
    >
      <Text style={[type.bodyMd, { color: tone === 'error' ? colors.statusNotdone : colors.textPrimary }]}>{text}</Text>
      {action}
    </View>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgCanvas }} edges={['top']}>
      <ScrollView
        role="main"
        contentContainerStyle={[contentColumn, { padding: space.s16, gap: space.s24 }]}
      >
        <Text
          accessibilityRole="header"
          {...headingLevel(1)}
          style={[type.displayTitle, { color: colors.textPrimary }]}
        >
          {ar.tabs.settings}
        </Text>

        {profile ? (
          <AccountHeader
            name={profile.full_name}
            group={profile.group_id ? app.groupName : null}
            username={profile.username ?? null}
          />
        ) : null}

        {staffOnWeb ? (
          // A full navigation: the dashboard is the other app on this site, signed in by the same cookie.
          <Button
            role="link"
            variant="secondary"
            label={ar.settings.dashboard}
            onPress={() => window.location.assign(DASHBOARD_HOME)}
          />
        ) : null}

        {prefs.error ? banner(ar.settings.saveFailed, 'error') : null}
        <Text
          testID="settings-saved"
          accessibilityLiveRegion="polite"
          style={[type.caption, { color: colors.textLink, minHeight: type.caption.lineHeight }]}
        >
          {saved ? ar.settings.saved : ''}
        </Text>

        <Section title={ar.settings.reminders}>
          <ListRow
            kind="toggle"
            title={ar.settings.dailyReminder}
            right={
              <Toggle
                label={ar.settings.dailyReminder}
                value={reminderOn}
                onValueChange={(on) => {
                  save({ reminder_time: on ? (lastTime.current ?? app.defaultReminderTime) : null });
                  if (on) reminderSwitchedOn();
                }}
              />
            }
          />
          {reminderOn && prefs.reminderTime ? (
            isWeb ? (
              <WebTimeField value={prefs.reminderTime} onCommit={(t) => save({ reminder_time: t })} />
            ) : (
              <ListRow
                kind="value"
                title={ar.settings.reminderTime}
                value={prefs.reminderTime}
                onPress={() => setTimePicker(true)}
              />
            )
          ) : null}
          {timePicker && !isWeb ? (
            <>
              <DateTimePicker
                mode="time"
                is24Hour
                locale="ar"
                display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                value={draftTime ?? pickerDate}
                onChange={(event, date) => {
                  if (Platform.OS === 'android') {
                    // The dialog reports once: set or dismissed.
                    setTimePicker(false);
                    if (event.type === 'set' && date) commitTime(date);
                  } else if (date) {
                    setDraftTime(date); // iOS fires on every scroll tick; write once on «تم»
                  }
                }}
              />
              {Platform.OS === 'ios' ? (
                <View style={{ padding: space.s12 }}>
                  <Button
                    label={ar.settings.done}
                    size="md"
                    onPress={() => {
                      setTimePicker(false);
                      if (draftTime) commitTime(draftTime);
                      setDraftTime(null);
                    }}
                  />
                </View>
              ) : null}
            </>
          ) : null}
          <ListRow
            kind="toggle"
            title={ar.settings.weeklyReminder}
            right={
              <Toggle
                label={ar.settings.weeklyReminder}
                value={prefs.weeklyReminder}
                onValueChange={(on) => {
                  save({ weekly_reminder: on });
                  if (on) reminderSwitchedOn();
                }}
              />
            }
          />
          {isWeb ? null : (
            <ListRow
              kind="toggle"
              title={ar.settings.notifications}
              right={
                <Toggle
                  label={ar.settings.notifications}
                  value={push === 'registered'}
                  disabled={push === null}
                  onValueChange={(on) => void togglePush(on)}
                />
              }
            />
          )}
        </Section>
        {/* Web: the settings above drive the phone app's reminders; this browser gets none, installed or not. */}
        {isWeb ? banner(ar.settings.webRemindersNote, 'info') : null}
        {showDenied
          ? banner(
              ar.settings.pushDenied,
              'error',
              <Button
                label={ar.settings.openSettings}
                variant="secondary"
                size="md"
                fullWidth={false}
                onPress={() => void Linking.openSettings()}
              />,
            )
          : null}
        {showNeedPush
          ? banner(
              ar.settings.remindersNeedPush,
              'info',
              <Button
                label={ar.settings.enablePush}
                variant="secondary"
                size="md"
                fullWidth={false}
                onPress={() => void enablePush()}
              />,
            )
          : null}
        {showUnavailable ? banner(ar.settings.pushUnavailable, 'info') : null}
        {pushError ? banner(ar.settings.saveFailed, 'error') : null}

        <Section title={ar.settings.timezoneSection}>
          <ListRow
            kind="chevron"
            title={ar.settings.timezone}
            value={prefs.timezone ? zoneName(prefs.timezone, ar.settings.zoneNames) : ar.settings.groupDefault}
            subtitle={
              prefs.timezone === null
                ? ar.settings.effectiveZone(zoneName(effectiveZone, ar.settings.zoneNames))
                : undefined
            }
            onPress={() => setZonePicker(true)}
          />
        </Section>

        <Section title={ar.settings.about}>
          <ListRow kind="value" title={ar.settings.version} value={Constants.expoConfig?.version ?? ar.common.dash} />
          {privacyUrl ? (
            <ListRow kind="chevron" title={ar.settings.privacy} onPress={() => openExternal(privacyUrl)} />
          ) : null}
          {/* QA-10: the in-app channel to the supervisor is the weekly review's support field. */}
          <ListRow
            kind="chevron"
            title={ar.settings.support}
            subtitle={ar.settings.supportHint}
            onPress={() => router.navigate('/(tabs)/weekly')}
          />
        </Section>

        <PasswordSection />

        <Section>
          <ListRow
            kind="delete"
            title={deletionOpen ? ar.settings.deletionPending : ar.settings.requestDeletion}
            disabled={deletionOpen}
            onPress={() => setSheet(true)}
          />
        </Section>

        <Button label={ar.settings.signOut} variant="secondary" onPress={() => void signOut()} />
      </ScrollView>

      <TimezonePicker
        visible={zonePicker}
        selected={prefs.timezone}
        groupZone={app.groupTimezone}
        onClose={() => setZonePicker(false)}
        onSelect={(tz) => {
          setZonePicker(false);
          save({ timezone: tz });
        }}
      />
      <ConfirmDeleteSheet visible={sheet} onConfirm={requestDeletion} onClose={() => setSheet(false)} />
    </SafeAreaView>
  );
}
