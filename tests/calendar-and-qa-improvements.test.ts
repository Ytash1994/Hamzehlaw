import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  formatDateTimeValue,
  formatHijriDayShort,
  formatIsoDate,
  formatLongDate,
  formatMonthHeading,
  getCalendarMode,
  setCalendarMode,
  subscribeCalendarMode,
} from '../src/lib/calendarPreference';
import { canAccessModule } from '../src/lib/permissions';
import type { UserProfile } from '../src/types/legal';

const rootDir = path.resolve(import.meta.dirname, '..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(rootDir, relPath), 'utf8');
}

describe('calendarPreference (Gregorian / Hijri formatting)', () => {
  it('supports get/set/subscribe transitions without leaving stale mode', () => {
    const initial = getCalendarMode();
    let notifications = 0;
    const unsubscribe = subscribeCalendarMode(() => {
      notifications += 1;
    });

    try {
      setCalendarMode('gregorian');
      const before = notifications;
      setCalendarMode('hijri');
      assert.equal(getCalendarMode(), 'hijri');
      assert.equal(notifications, before + 1);

      // Setting the same mode again should not emit duplicate notifications
      setCalendarMode('hijri');
      assert.equal(notifications, before + 1);

      setCalendarMode('gregorian');
      assert.equal(getCalendarMode(), 'gregorian');
      assert.equal(notifications, before + 2);
    } finally {
      unsubscribe();
      setCalendarMode(initial);
    }
  });

  it('formats ISO YYYY-MM-DD consistently in gregorian and hijri modes', () => {
    assert.equal(formatIsoDate('2026-12-29', 'gregorian'), '2026-12-29');

    const hijri = formatIsoDate('2026-12-29', 'hijri');
    assert.ok(hijri.includes('1448'), `Expected Hijri year 1448 in "${hijri}"`);
    assert.ok(hijri.includes('20'), `Expected Hijri day 20 in "${hijri}"`);
    assert.ok(hijri.includes('رجب'), `Expected Hijri month رجب in "${hijri}"`);
  });

  it('returns em dash for empty, null, or undefined date inputs', () => {
    assert.equal(formatIsoDate('', 'gregorian'), '—');
    assert.equal(formatIsoDate('   ', 'hijri'), '—');
    assert.equal(formatIsoDate(null, 'gregorian'), '—');
    assert.equal(formatIsoDate(undefined, 'hijri'), '—');
    assert.equal(formatDateTimeValue(null, 'gregorian'), '—');
    assert.equal(formatDateTimeValue('', 'hijri'), '—');
  });

  it('formats long dates, month headings, short hijri days, and timestamps cleanly', () => {
    const longGreg = formatLongDate('2026-12-29', 'gregorian');
    const longHijri = formatLongDate('2026-12-29', 'hijri');
    assert.ok(longGreg.includes('2026'), `Expected 2026 in "${longGreg}"`);
    assert.ok(longHijri.includes('1448'), `Expected 1448 in "${longHijri}"`);

    const headingGreg = formatMonthHeading(2026, 11, 'gregorian');
    const headingHijri = formatMonthHeading(2026, 11, 'hijri');
    assert.ok(headingGreg.includes('2026'), `Expected 2026 in "${headingGreg}"`);
    assert.ok(headingHijri.includes('1448'), `Expected 1448 in "${headingHijri}"`);

    const shortDay = formatHijriDayShort('2026-12-29');
    assert.equal(shortDay, '20');

    const dtGreg = formatDateTimeValue('2026-12-29T12:00:00Z', 'gregorian');
    const dtHijri = formatDateTimeValue('2026-12-29T12:00:00Z', 'hijri');
    assert.ok(dtGreg.includes('2026'), `Expected 2026 in "${dtGreg}"`);
    assert.ok(dtHijri.includes('1448'), `Expected 1448 in "${dtHijri}"`);
  });
});

describe('QA improvements static and permission invariants', () => {
  it('denies accountant access to hearings and procedures modules and hides those tabs in ReportsView', () => {
    const accountant: UserProfile = {
      uid: 'acc_1',
      email: 'acc@hamza-law.jo',
      fullName: 'محاسب تجريبي',
      role: 'accountant',
      scope: 'all_office',
      isActive: true,
      canExport: true,
      canUseAi: false,
      canManageBackups: false,
    };
    assert.equal(canAccessModule(accountant, 'hearings'), false);
    assert.equal(canAccessModule(accountant, 'procedures'), false);

    const reportsSrc = readRepoFile('src/modules/ReportsView.tsx');
    assert.ok(reportsSrc.includes('canAccessModule(user, \'hearings\')'));
    assert.ok(reportsSrc.includes('canAccessModule(user, \'procedures\')'));
    assert.ok(reportsSrc.includes('hidden: !canViewHearings'));
    assert.ok(reportsSrc.includes('hidden: !canViewProcedures'));
    assert.ok(reportsSrc.includes('reportKind === \'hearings\' && canViewHearings'));
    assert.ok(reportsSrc.includes('reportKind === \'deadlines\' && canViewProcedures'));
  });

  it('wires accessible breadcrumbs and Gregorian/Hijri switcher in AppShell without forbidden rank labels', () => {
    const appShellSrc = readRepoFile('src/components/AppShell.tsx');
    assert.ok(appShellSrc.includes('aria-label="مسار التنقل"'));
    assert.ok(appShellSrc.includes('aria-current="page"'));
    assert.ok(appShellSrc.includes('aria-label="نظام التاريخ"'));
    assert.ok(appShellSrc.includes('ميلادي'));
    assert.ok(appShellSrc.includes('هجري'));
    assert.ok(!appShellSrc.includes('PROFESSIONAL_RANK_LABELS'));
  });

  it('exports TableSkeleton, DashboardSkeleton, and ModuleViewSkeleton from UiPrimitives and preserves ConfirmActionModal API', () => {
    const uiSrc = readRepoFile('src/components/UiPrimitives.tsx');
    assert.ok(uiSrc.includes('export const TableSkeleton'));
    assert.ok(uiSrc.includes('export const DashboardSkeleton'));
    assert.ok(uiSrc.includes('export const ModuleViewSkeleton'));
    assert.ok(uiSrc.includes('confirmDisabled?: boolean'));
    assert.ok(uiSrc.includes('disabled={busy || confirmDisabled}'));
  });
});
