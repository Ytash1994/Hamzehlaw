export type CalendarMode = 'gregorian' | 'hijri';

export const CALENDAR_STORAGE_KEY = 'maktabi_calendar_mode';

const GREGORIAN_LONG_LOCALE = 'ar-JO-u-ca-gregory-nu-latn';
const GREGORIAN_DATETIME_LOCALE = 'ar-JO-u-ca-gregory-nu-latn';
const HIJRI_LOCALES = [
  'ar-JO-u-ca-islamic-umalqura-nu-latn',
  'ar-SA-u-ca-islamic-umalqura-nu-latn',
  'ar-u-ca-islamic-nu-latn',
] as const;

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function readInitialMode(): CalendarMode {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem(CALENDAR_STORAGE_KEY);
      if (saved === 'hijri' || saved === 'gregorian') return saved;
    }
  } catch {
    // Ignore storage access errors
  }
  return 'gregorian';
}

let currentMode: CalendarMode = readInitialMode();
const listeners = new Set<() => void>();

export function getCalendarMode(): CalendarMode {
  return currentMode;
}

export function setCalendarMode(mode: CalendarMode): void {
  if (currentMode === mode) return;
  currentMode = mode;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(CALENDAR_STORAGE_KEY, mode);
    }
  } catch {
    // Ignore storage quota or restricted-mode errors
  }
  listeners.forEach((listener) => listener());
}

export function subscribeCalendarMode(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function parseIsoDateNoonUtc(isoDate: string): Date | null {
  const m = ISO_DATE_RE.exec(isoDate.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return d;
}

function formatWithHijriFallback(
  date: Date,
  options: Intl.DateTimeFormatOptions,
  fallback: string
): string {
  for (const locale of HIJRI_LOCALES) {
    try {
      return new Intl.DateTimeFormat(locale, options).format(date);
    } catch {
      // Try next fallback locale
    }
  }
  return fallback;
}

function toValidDate(ts: unknown): Date | null {
  if (!ts) return null;
  if (ts instanceof Date) return Number.isNaN(ts.getTime()) ? null : ts;
  if (typeof ts === 'number') {
    if (!Number.isFinite(ts) || ts <= 0) return null;
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof ts === 'string') {
    const trimmed = ts.trim();
    if (!trimmed) return null;
    const isoNoon = parseIsoDateNoonUtc(trimmed);
    if (isoNoon) return isoNoon;
    const ms = Date.parse(trimmed);
    if (Number.isNaN(ms)) return null;
    return new Date(ms);
  }
  if (typeof ts === 'object') {
    if ('toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
      const d = (ts as { toDate: () => Date }).toDate();
      return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
    }
    if ('seconds' in ts && typeof (ts as { seconds: unknown }).seconds === 'number') {
      const secs = (ts as { seconds: number }).seconds;
      const nanos =
        'nanoseconds' in ts && typeof (ts as { nanoseconds: unknown }).nanoseconds === 'number'
          ? (ts as { nanoseconds: number }).nanoseconds
          : 0;
      const d = new Date(secs * 1000 + Math.floor(nanos / 1_000_000));
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }
  return null;
}

export function formatIsoDate(isoDate?: string | null, mode?: CalendarMode): string {
  if (!isoDate || !isoDate.trim()) return '—';
  const trimmed = isoDate.trim();
  const activeMode = mode ?? getCalendarMode();
  const parsed = parseIsoDateNoonUtc(trimmed);
  if (!parsed) return trimmed;
  if (activeMode === 'gregorian') {
    return trimmed;
  }
  return formatWithHijriFallback(
    parsed,
    { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' },
    trimmed
  );
}

export function formatLongDate(dateOrIso?: Date | string | null, mode?: CalendarMode): string {
  const activeMode = mode ?? getCalendarMode();
  let date: Date | null;
  let timeZone = 'Asia/Amman';

  if (dateOrIso === undefined || dateOrIso === null || dateOrIso === '') {
    date = new Date();
  } else if (typeof dateOrIso === 'string') {
    date = parseIsoDateNoonUtc(dateOrIso) ?? toValidDate(dateOrIso);
    if (ISO_DATE_RE.test(dateOrIso.trim())) {
      timeZone = 'UTC';
    }
  } else {
    date = toValidDate(dateOrIso);
  }

  if (!date) return '—';
  const options: Intl.DateTimeFormatOptions = {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone,
  };
  if (activeMode === 'hijri') {
    return formatWithHijriFallback(date, options, new Intl.DateTimeFormat(GREGORIAN_LONG_LOCALE, options).format(date));
  }
  return new Intl.DateTimeFormat(GREGORIAN_LONG_LOCALE, options).format(date);
}

function getHijriMonthYearParts(date: Date): { month: string; year: string; full: string } | null {
  for (const locale of HIJRI_LOCALES) {
    try {
      const fmt = new Intl.DateTimeFormat(locale, {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      });
      const parts = fmt.formatToParts(date);
      const month = parts.find((p) => p.type === 'month')?.value ?? '';
      const year = parts.find((p) => p.type === 'year')?.value ?? '';
      const era = parts.find((p) => p.type === 'era')?.value ?? '';
      const full = fmt.format(date);
      if (month && year) {
        return { month, year: era ? `${year} ${era}` : year, full };
      }
    } catch {
      // Try next locale
    }
  }
  return null;
}

export function formatMonthHeading(year: number, monthIndex0: number, mode?: CalendarMode): string {
  const activeMode = mode ?? getCalendarMode();
  const firstDay = new Date(Date.UTC(year, monthIndex0, 1, 12, 0, 0));
  const lastDay = new Date(Date.UTC(year, monthIndex0 + 1, 0, 12, 0, 0));
  const gregFallback = new Intl.DateTimeFormat(GREGORIAN_LONG_LOCALE, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(firstDay);

  if (activeMode === 'gregorian') {
    return gregFallback;
  }

  const first = getHijriMonthYearParts(firstDay);
  const last = getHijriMonthYearParts(lastDay);
  if (!first || !last) return gregFallback;
  if (first.month === last.month && first.year === last.year) {
    return first.full;
  }
  if (first.year === last.year) {
    return `${first.month} – ${last.month} ${first.year}`;
  }
  return `${first.full} – ${last.full}`;
}

export function formatHijriDayShort(isoDate: string): string {
  const parsed = parseIsoDateNoonUtc(isoDate);
  if (!parsed) return '';
  for (const locale of HIJRI_LOCALES) {
    try {
      const parts = new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'long',
        timeZone: 'UTC',
      }).formatToParts(parsed);
      const day = parts.find((p) => p.type === 'day')?.value ?? '';
      const month = parts.find((p) => p.type === 'month')?.value ?? '';
      if (!day) continue;
      return day === '1' && month ? `1 ${month}` : day;
    } catch {
      // Try next locale
    }
  }
  return '';
}

export function formatDateTimeValue(ts: unknown, mode?: CalendarMode): string {
  if (!ts) return '—';
  const d = toValidDate(ts);
  if (!d) {
    return typeof ts === 'string' && ts.trim() ? ts : '—';
  }
  const activeMode = mode ?? getCalendarMode();
  const options: Intl.DateTimeFormatOptions = {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Amman',
  };
  if (activeMode === 'hijri') {
    return formatWithHijriFallback(
      d,
      options,
      new Intl.DateTimeFormat(GREGORIAN_DATETIME_LOCALE, options).format(d)
    );
  }
  return new Intl.DateTimeFormat(GREGORIAN_DATETIME_LOCALE, options).format(d);
}
