import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

export interface WebLifecycleHandlers {
  /** The tab became visible again or the window regained focus (QA-05: pick up a save made elsewhere). */
  onFocus?(): void;
  /** The browser reports the connection is back (QA-14: retry a save that failed offline). */
  onOnline?(): void;
}

/** Throttle for `onFocus`: switching tabs fires both `visibilitychange` and `focus`. */
const FOCUS_GAP_MS = 1000;

/**
 * Web-only page lifecycle events, with the latest handlers (no re-subscription per render). Native has no
 * equivalent wired yet (NetInfo / AppState can follow); there it does nothing.
 */
export function useWebLifecycle(handlers: WebLifecycleHandlers): void {
  const ref = useRef(handlers);
  useEffect(() => {
    ref.current = handlers;
  });

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof document === 'undefined') return;
    let lastFocus = 0;
    const focus = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastFocus < FOCUS_GAP_MS) return;
      lastFocus = now;
      ref.current.onFocus?.();
    };
    const online = () => ref.current.onOnline?.();
    window.addEventListener('focus', focus);
    document.addEventListener('visibilitychange', focus);
    window.addEventListener('online', online);
    return () => {
      window.removeEventListener('focus', focus);
      document.removeEventListener('visibilitychange', focus);
      window.removeEventListener('online', online);
    };
  }, []);
}
