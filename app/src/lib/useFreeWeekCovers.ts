// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react';
import { freeWeekTimeLeft } from './hostFreeWeek';
import type { OrganizerFreeWeekStatus } from './organizer-billing-api';

/** setTimeout fires at once for a longer delay, so a longer wait is taken in steps. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

/**
 * Whether the free week covers hosting now. The status is a snapshot from the server, so the
 * component renders again when the week ends and an open page stops promising free actions.
 */
export function useFreeWeekCovers(week: OrganizerFreeWeekStatus | null | undefined): boolean {
  const [checks, setChecks] = useState(0);
  const covers = freeWeekTimeLeft(week) !== null;
  useEffect(() => {
    const left = freeWeekTimeLeft(week);
    if (left === null) {
      // The week can end between the render and this effect: render again now, there is no timer to wait for.
      if (covers) setChecks((count) => count + 1);
      return undefined;
    }
    const timer = window.setTimeout(() => setChecks((count) => count + 1), Math.min(left, LONGEST_TIMER_MS));
    return () => window.clearTimeout(timer);
  }, [week, checks, covers]);
  return covers;
}
