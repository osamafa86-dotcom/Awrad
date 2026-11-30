import type { BannerState } from '../hooks/useTodayScreen';
import { ar } from '../messages/ar';

/** Below this window height the pinned SaveBar and tab bar leave almost no room (QA-21, 200–400% zoom). */
export const COMPACT_HEIGHT = 480;

/** The one-line outcome of a save, in the banner and in the always-visible SaveBar line (QA-03). */
export function savedTitle(
  state: 'achieved' | 'failed' | 'neutral',
  period: 'daily' | 'weekly',
  remaining: number,
): string {
  const words = period === 'weekly' ? ar.weekly.banner : ar.today.banner;
  if (state === 'achieved') return words.achieved;
  if (state === 'neutral') return words.neutral;
  return words.failed(remaining);
}

/** The text of a failed save's banner body: the error, plus the draft note when this device kept the edits. */
export function errorMessage(banner: Extract<BannerState, { kind: 'error' }>): string {
  return banner.draftKept
    ? `${ar.errors[banner.code]} ${ar.today.banner.draftKept}`
    : ar.errors[banner.code];
}

/**
 * The SaveBar's one line (QA-03): after a save its outcome, which stays on screen wherever the student scrolled;
 * otherwise the pre-save hint.
 */
export function saveBarLine(
  banner: BannerState | null,
  period: 'daily' | 'weekly',
  hint: string,
): { text: string; error: boolean } {
  if (!banner) return { text: hint, error: false };
  if (banner.kind === 'error') {
    return { text: ar.today.banner.errorLine(ar.errors[banner.code]), error: true };
  }
  return { text: savedTitle(banner.kind, period, banner.remaining), error: false };
}

/** Review M1: the reload after LOG_CHANGED asks first (in the banner) when it would drop unsaved edits. */
export function reloadConfirm(unsaved: boolean): { message: string; confirmLabel: string; cancelLabel: string } | undefined {
  return unsaved
    ? {
        message: ar.today.banner.reloadConfirm,
        confirmLabel: ar.today.banner.reloadConfirmAction,
        cancelLabel: ar.today.banner.reloadCancel,
      }
    : undefined;
}
