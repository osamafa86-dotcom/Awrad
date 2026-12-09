import { useSyncExternalStore } from 'react';

import { DEFAULT_TIMEZONE } from './students';

const noSubscription = () => () => {};

/**
 * The viewer's own time zone, for clock times (a lock's end, a request's moment). The server renders the app's
 * default zone and the browser switches to its own right after hydration, so the two renders never disagree.
 */
export function useViewerTimeZone(): string {
  return useSyncExternalStore(
    noSubscription,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => DEFAULT_TIMEZONE,
  );
}
