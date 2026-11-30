import { useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
  type ScrollViewInstance,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useWeeklyScreen } from '../hooks/useWeeklyScreen';
import { formatDayMonth } from '../lib/format';
import { COMPACT_HEIGHT, errorMessage, reloadConfirm, saveBarLine } from '../lib/saveOutcome';
import { useTheme } from '../lib/theme';
import { entryFor } from '../lib/today';
import { contentColumn } from '../lib/web';
import { ar } from '../messages/ar';
import { Button } from './Button';
import { DayStatusBanner } from './DayStatusBanner';
import { HabitChecklist } from './HabitChecklist';
import { HabitRow } from './HabitRow';
import { SaveBar } from './SaveBar';
import { SupportStatus } from './SupportStatus';
import { TextField } from './TextField';
import { WeekHeader } from './WeekHeader';

export interface WeeklyViewProps {
  /** A fixed week (`YYYY-MM-DD`, opened from the history list): no week arrows, no last-week banner. */
  weekStart?: string;
  /** Outside the grace window (BR-06): no SaveBar, disabled controls, «للقراءة فقط». */
  readOnly?: boolean;
  /** No tab bar below (a past week's own page): the safe-area inset the SaveBar, or else the list end, must clear. */
  bottomInset?: number;
  /** Under a header that already clears the status bar (a past week's own page): no top inset of its own. */
  belowHeader?: boolean;
}

/** The weekly review (F-20…F-24; DESIGN.md m20, d20). Composition only — state lives in useWeeklyScreen. */
export function WeeklyView({ weekStart, readOnly = false, bottomInset = 0, belowHeader = false }: WeeklyViewProps = {}) {
  const s = useWeeklyScreen({ weekStart, readOnly });
  const { colors, radius, space, type } = useTheme();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const compact = useWindowDimensions().height < COMPACT_HEIGHT;

  // QA-03: bring a failed save's banner and its action into view.
  const failed = s.banner?.kind === 'error' ? s.banner : null;
  useEffect(() => {
    if (failed) scrollRef.current?.scrollTo({ y: 0, animated: true });
  }, [failed]);

  const body = (() => {
    if (s.loading) {
      return (
        <View style={{ alignItems: 'center', gap: space.s12, paddingVertical: space.s48 }}>
          <ActivityIndicator color={colors.actionPrimary} />
          <Text style={[type.bodyMd, { color: colors.textSecondary }]}>{ar.weekly.loading}</Text>
        </View>
      );
    }
    if (s.loadError) {
      return (
        <View style={{ alignItems: 'center', gap: space.s12, paddingVertical: space.s32 }}>
          <Text style={[type.bodyMd, { color: colors.statusNotdone, textAlign: 'center' }]}>
            {ar.weekly.loadFailed}
          </Text>
          <Button
            label={ar.weekly.retry}
            variant="secondary"
            size="md"
            fullWidth={false}
            onPress={s.retryLoad}
          />
        </View>
      );
    }
    if (s.habits.length === 0) {
      return (
        <Text style={[type.bodyMd, { color: colors.textSecondary, textAlign: 'center' }]}>
          {ar.weekly.empty}
        </Text>
      );
    }
    return (
      <>
        <View
          style={{
            paddingHorizontal: space.s16,
            borderRadius: radius.xl,
            borderWidth: 1,
            borderColor: colors.borderSubtle,
            backgroundColor: colors.bgSurface,
          }}
        >
          {s.habits.map((habit, i) => {
            const entry = entryFor(s.entries, habit.id);
            return (
              <View
                key={habit.id}
                style={
                  i > 0 ? { borderTopWidth: 1, borderTopColor: colors.borderSubtle } : undefined
                }
              >
                {habit.kind === 'checklist' ? (
                  <HabitChecklist
                    habit={habit}
                    checkedIds={entry.checkedItemIds}
                    notRequired={entry.notRequired === true}
                    disabled={readOnly}
                    onChange={(next) => s.setEntry(habit.id, { ...entry, ...next })}
                  />
                ) : (
                  <HabitRow
                    habit={habit}
                    entry={entry}
                    disabled={readOnly}
                    onChange={(next) => s.setEntry(habit.id, next)}
                  />
                )}
              </View>
            );
          })}
        </View>
        <TextField
          label={ar.weekly.reviewLabel}
          multiline
          value={s.reviewText}
          onChangeText={s.setReviewText}
          editable={!readOnly}
        />
        <View style={{ gap: space.s8 }}>
          <TextField
            label={ar.weekly.supportLabel}
            helper={ar.weekly.supportHelper}
            multiline
            value={s.supportRequestText}
            onChangeText={s.setSupportRequestText}
            editable={!readOnly}
          />
          {s.supportStatus ? <SupportStatus status={s.supportStatus} /> : null}
        </View>
      </>
    );
  })();

  const banner = readOnly ? (
    <DayStatusBanner period="weekly" state="readOnly" />
  ) : s.banner?.kind === 'error' ? (
    <DayStatusBanner
      state="error"
      message={errorMessage(s.banner)}
      offline={s.banner.code === 'UNKNOWN'}
      {...(s.banner.code === 'LOG_CHANGED'
        ? { onRetry: () => void s.reload(), actionLabel: ar.today.banner.reload, confirm: reloadConfirm(s.unsaved) }
        : { onRetry: s.canSave ? () => void s.save() : undefined })}
    />
  ) : s.banner ? (
    <DayStatusBanner
      period="weekly"
      state={s.banner.kind}
      completionPct={s.banner.completionPct}
      remaining={s.banner.remaining}
    />
  ) : s.draftRestored ? (
    <DayStatusBanner period="weekly" state="draft" />
  ) : null;

  const showSaveBar = !readOnly && !s.loading && !s.loadError && s.habits.length > 0;
  const line = saveBarLine(
    s.banner,
    'weekly',
    s.missingHabit ? ar.weekly.missingStatus(s.missingHabit.name) : ar.weekly.allSpecified,
  );
  const saveBar = showSaveBar ? (
    <SaveBar
      saveLabel={ar.weekly.save}
      canSave={s.canSave}
      saving={s.saving}
      onSave={() => void s.save()}
      onMarkAllDone={s.markAllDone}
      reason={line.text}
      reasonIsError={line.error}
      inline={compact}
      bottomInset={bottomInset}
    />
  ) : null;

  return (
    <SafeAreaView
      edges={belowHeader ? ['left', 'right'] : ['top', 'left', 'right']}
      style={{ flex: 1, backgroundColor: colors.bgCanvas }}
    >
      <View role="main" style={{ flex: 1 }}>
        <ScrollView
          ref={scrollRef}
          testID="weekly-scroll"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            contentColumn,
            // The inset once (PWA review): a pinned SaveBar takes it and the list ends above the bar.
            { padding: space.s16, gap: space.s16, paddingBottom: space.s32 + (showSaveBar && !compact ? 0 : bottomInset) },
          ]}
        >
          {s.week ? (
            <WeekHeader
              weekStart={s.week.weekStart}
              weekEnd={s.week.weekEnd}
              hijriAdjustment={s.settings.hijriAdjustment}
              canPrev={s.canPrev}
              canNext={s.canNext}
              hideNav={weekStart !== undefined}
              onPrev={s.goPrev}
              onNext={s.goNext}
            />
          ) : null}
          {s.showLastWeekBanner && s.lastWeek ? (
            <View
              style={{
                gap: space.s12,
                padding: space.s16,
                borderRadius: radius.lg,
                backgroundColor: colors.actionPrimaryTint,
              }}
            >
              <View style={{ gap: space.s4 }}>
                <Text
                  testID="last-week-title"
                  style={[type.titleMd, { color: colors.textPrimary }]}
                >
                  {ar.weekly.lastWeek.titleFor(
                    `${formatDayMonth(s.lastWeek.weekStart)} – ${formatDayMonth(s.lastWeek.weekEnd)}`,
                  )}
                </Text>
                <Text style={[type.bodySm, { color: colors.textSecondary }]}>
                  {ar.weekly.lastWeek.body}
                </Text>
              </View>
              <Button
                label={ar.weekly.lastWeek.action}
                variant="secondary"
                size="md"
                fullWidth={false}
                onPress={s.goPrev}
              />
            </View>
          ) : null}
          {banner}
          {body}
          {compact ? saveBar : null}
        </ScrollView>
        {compact ? null : saveBar}
      </View>
    </SafeAreaView>
  );
}
