import { useSyncExternalStore } from 'react';
import {
  getCalendarMode,
  setCalendarMode,
  subscribeCalendarMode,
  type CalendarMode,
} from '../lib/calendarPreference';

/**
 * Shared Gregorian (Miladi) / Hijri calendar display preference hook.
 * Persists preference solely in localStorage; stored Firestore dates remain ISO YYYY-MM-DD.
 */
export function useCalendarMode(): readonly [CalendarMode, (next: CalendarMode) => void] {
  const mode = useSyncExternalStore<CalendarMode>(
    subscribeCalendarMode,
    getCalendarMode,
    () => 'gregorian'
  );
  return [mode, setCalendarMode] as const;
}
