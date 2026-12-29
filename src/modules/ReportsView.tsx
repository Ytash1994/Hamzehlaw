import React, { useEffect, useMemo, useState } from 'react';
import { Printer, Download, BarChart3, Calendar, AlertTriangle, Banknote, Briefcase } from 'lucide-react';
import type { CaseStatus, OfficeDataBundle, UserProfile } from '../types/legal';
import {
  CASE_STATUS_LABELS,
  CASE_TYPE_LABELS,
  FINANCIAL_TYPE_LABELS,
  formatIsoDate,
  formatJod,
  HEARING_STATUS_LABELS,
  PROCEDURE_STATUS_LABELS,
  PROCEDURE_TYPE_LABELS,
  todayIso,
  USER_ROLE_LABELS,
} from '../lib/jordanCatalog';
import { logAudit } from '../lib/firestoreService';
import { computeUnifiedFinancialTotals, downloadSafeCsv } from '../lib/exportUtils';
import { canAccessModule, canViewFinancials } from '../lib/permissions';
import { useCalendarMode } from '../hooks/useCalendarMode';
import { inputClass, labelClass, StatusLabel } from '../components/UiPrimitives';

interface ReportsViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
}

type ReportKind = 'cases' | 'hearings' | 'deadlines' | 'finances' | 'workload';

export const ReportsView: React.FC<ReportsViewProps> = ({ user, data }) => {
  const [reportKind, setReportKind] = useState<ReportKind>('cases');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [calendarMode] = useCalendarMode();

  const canExport = user.role === 'owner' || user.canExport === true;
  const canViewFinances = canViewFinancials(user);
  const canViewHearings = canAccessModule(user, 'hearings');
  const canViewProcedures = canAccessModule(user, 'procedures');
  const today = todayIso();

  useEffect(() => {
    if (
      (reportKind === 'hearings' && !canViewHearings) ||
      (reportKind === 'deadlines' && !canViewProcedures) ||
      (reportKind === 'finances' && !canViewFinances)
    ) {
      setReportKind('cases');
    }
  }, [reportKind, canViewHearings, canViewProcedures, canViewFinances]);

  const activeCases = useMemo(
    () =>
      data.cases
        .filter((c) => !c.isDeleted)
        .filter((c) => (!fromDate || c.registrationDate >= fromDate) && (!toDate || c.registrationDate <= toDate)),
    [data.cases, fromDate, toDate]
  );

  const casesByStatus = useMemo(() => {
    const map = new Map<CaseStatus, number>();
    for (const c of activeCases) {
      map.set(c.status, (map.get(c.status) ?? 0) + 1);
    }
    return Array.from(map.entries());
  }, [activeCases]);

  const hearingsReport = useMemo(
    () =>
      data.hearings
        .filter((h) => !h.isDeleted)
        .filter((h) => (!fromDate || h.hearingDate >= fromDate) && (!toDate || h.hearingDate <= toDate))
        .sort((a, b) => `${a.hearingDate} ${a.hearingTime}`.localeCompare(`${b.hearingDate} ${b.hearingTime}`)),
    [data.hearings, fromDate, toDate]
  );

  const deadlinesReport = useMemo(
    () =>
      data.procedures
        .filter((p) => !p.isDeleted && !['completed', 'cancelled'].includes(p.status))
        .filter((p) => (!fromDate || p.dueDate >= fromDate) && (!toDate || p.dueDate <= toDate))
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [data.procedures, fromDate, toDate]
  );

  const financeReport = useMemo(() => {
    const rows = data.financialEntries
      .filter((f) => !f.isDeleted)
      .filter((f) => (!fromDate || f.entryDate >= fromDate) && (!toDate || f.entryDate <= toDate))
      .sort((a, b) => b.entryDate.localeCompare(a.entryDate));

    const scopedCases =
      !fromDate && !toDate
        ? data.cases
        : data.cases.filter(
            (c) =>
              !c.isDeleted &&
              (!fromDate || (c.registrationDate || '') >= fromDate) &&
              (!toDate || (c.registrationDate || '') <= toDate)
          );

    const unified = computeUnifiedFinancialTotals(rows, scopedCases);
    return {
      rows,
      totals: {
        agreed: unified.agreed,
        collected: unified.collected,
        court: unified.courtExpenses,
        office: unified.officeExpenses,
        refunds: unified.refunds,
      },
    };
  }, [data.financialEntries, data.cases, fromDate, toDate]);

  const workloadReport = useMemo(() => {
    const map = new Map<
      string,
      { uid: string; name: string; rankLabel?: string; activeCases: number; upcomingHearings: number; openTasks: number }
    >();
    for (const u of data.users.filter((x) => x.isActive)) {
      map.set(u.uid, {
        uid: u.uid,
        name: u.fullName,
        rankLabel: USER_ROLE_LABELS[u.role],
        activeCases: 0,
        upcomingHearings: 0,
        openTasks: 0,
      });
    }
    for (const c of data.cases.filter((x) => !x.isDeleted && !['closed', 'archived'].includes(x.status))) {
      const curr = map.get(c.assignedLawyerId) ?? {
        uid: c.assignedLawyerId,
        name: c.assignedLawyerName,
        activeCases: 0,
        upcomingHearings: 0,
        openTasks: 0,
      };
      curr.activeCases += 1;
      map.set(c.assignedLawyerId, curr);
    }
    for (const h of data.hearings.filter((x) => !x.isDeleted && x.status === 'scheduled' && x.hearingDate >= today)) {
      const curr = map.get(h.assignedLawyerId);
      if (curr) curr.upcomingHearings += 1;
    }
    for (const t of data.tasks.filter((x) => !x.isDeleted && !['done', 'cancelled'].includes(x.status))) {
      const curr = map.get(t.assignedToUserId);
      if (curr) curr.openTasks += 1;
    }
    return Array.from(map.values());
  }, [data.users, data.cases, data.hearings, data.tasks, today]);

  const handleExportCsv = async () => {
    if (!canExport) return;
    const stamp = todayIso();

    if (reportKind === 'cases') {
      downloadSafeCsv(
        `report-cases-${stamp}.csv`,
        ['رقم القضية', 'العنوان', 'النوع', 'المحكمة', 'الموكل', 'المحامي المسؤول', 'تاريخ التسجيل', 'الحالة'],
        activeCases.map((c) => [
          c.caseNumber,
          c.title,
          CASE_TYPE_LABELS[c.caseType],
          c.courtName,
          c.clientNameSnapshot,
          c.assignedLawyerName,
          formatIsoDate(c.registrationDate, calendarMode),
          CASE_STATUS_LABELS[c.status],
        ])
      );
    } else if (reportKind === 'hearings' && canViewHearings) {
      downloadSafeCsv(
        `report-hearings-${stamp}.csv`,
        ['التاريخ', 'الوقت', 'رقم القضية', 'الموكل', 'المحكمة', 'الغرض', 'الحالة'],
        hearingsReport.map((h) => [
          formatIsoDate(h.hearingDate, calendarMode),
          h.hearingTime,
          h.caseNumberSnapshot ?? '',
          h.clientNameSnapshot ?? '',
          h.courtNameSnapshot ?? '',
          h.purpose,
          HEARING_STATUS_LABELS[h.status],
        ])
      );
    } else if (reportKind === 'deadlines' && canViewProcedures) {
      downloadSafeCsv(
        `report-deadlines-${stamp}.csv`,
        ['تاريخ الاستحقاق', 'رقم القضية', 'نوع الإجراء', 'العنوان', 'مدة حتمية', 'الحالة'],
        deadlinesReport.map((p) => [
          formatIsoDate(p.dueDate, calendarMode),
          p.caseNumberSnapshot ?? '',
          PROCEDURE_TYPE_LABELS[p.procedureType],
          p.title,
          p.isStatutoryDeadline ? 'نعم' : 'لا',
          PROCEDURE_STATUS_LABELS[p.status],
        ])
      );
    } else if (reportKind === 'finances' && canViewFinances) {
      downloadSafeCsv(
        `report-finances-${stamp}.csv`,
        ['التاريخ', 'النوع', 'الموكل', 'رقم القضية', 'المبلغ (د.أ)', 'رقم السند', 'البيان'],
        financeReport.rows.map((f) => [
          formatIsoDate(f.entryDate, calendarMode),
          FINANCIAL_TYPE_LABELS[f.entryType],
          f.clientNameSnapshot ?? '',
          f.caseNumberSnapshot ?? '',
          f.amountJod.toFixed(3),
          f.receiptNumber ?? '',
          f.description,
        ])
      );
    } else if (reportKind === 'workload') {
      downloadSafeCsv(
        `report-workload-${stamp}.csv`,
        ['العضو', 'القضايا النشطة', 'الجلسات القادمة', 'المهام المفتوحة'],
        workloadReport.map((w) => [w.name, w.activeCases, w.upcomingHearings, w.openTasks])
      );
    } else {
      return;
    }

    let auditLogged = true;
    try {
      await logAudit(user, 'export', 'reports', reportKind, `تصدير تقرير CSV من نوع (${reportKind})`);
    } catch {
      auditLogged = false;
    }
    setExportNotice(
      auditLogged
        ? 'تم تصدير ملف CSV بترميز عربي UTF-8 وتوثيق العملية في سجل التدقيق.'
        : 'تم تصدير ملف CSV بترميز عربي UTF-8.'
    );
    setTimeout(() => setExportNotice(null), 4000);
  };

  const tabs: Array<{ id: ReportKind; label: string; icon: React.ComponentType<{ className?: string }>; hidden?: boolean }> = [
    { id: 'cases', label: 'تقرير القضايا', icon: Briefcase },
    { id: 'hearings', label: 'كشف الجلسات', icon: Calendar, hidden: !canViewHearings },
    { id: 'deadlines', label: 'المواعيد والمدد الحتمية', icon: AlertTriangle, hidden: !canViewProcedures },
    { id: 'finances', label: 'التقرير المالي (د.أ)', icon: Banknote, hidden: !canViewFinances },
    { id: 'workload', label: 'توزيع أعباء الفريق', icon: BarChart3 },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">التقارير الإدارية والمالية</h1>
          <p className="text-xs text-[#574843] dark:text-[#C7B8B0] mt-0.5">
            تقارير قابلة للطباعة بتنسيق عربي RTL والتصدير إلى CSV مع تسجيل كل عملية تصدير في سجل التدقيق.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-[#EFE4D8]/65 dark:hover:bg-[#2F2731]/75 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            طباعة / PDF
          </button>
          {canExport && (
            <button
              type="button"
              onClick={() => void handleExportCsv()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg clay-btn-primary cursor-pointer"
            >
              <Download className="w-4 h-4" />
              تصدير CSV
            </button>
          )}
        </div>
      </div>

      {exportNotice && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-300 no-print">
          {exportNotice}
        </div>
      )}

      {/* Report Tabs + Date Filters */}
      <div className="clay-card p-4 space-y-4 no-print">
        <div className="flex flex-wrap gap-2">
          {tabs
            .filter((t) => !t.hidden)
            .map((t) => {
              const Icon = t.icon;
              const active = reportKind === t.id;
              return (
                <button
                  type="button"
                  key={t.id}
                  onClick={() => setReportKind(t.id)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                    active
                      ? 'clay-btn-primary'
                      : 'border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 text-slate-700 dark:text-slate-300 hover:bg-[#EFE4D8]/65 dark:hover:bg-[#2F2731]/75'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              );
            })}
        </div>

        {reportKind !== 'workload' ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div>
              <label className={labelClass}>من تاريخ</label>
              <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>إلى تاريخ</label>
              <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className={inputClass} />
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={() => {
                  setFromDate('');
                  setToDate('');
                }}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 text-slate-600 dark:text-slate-300 hover:bg-[#EFE4D8]/65 dark:hover:bg-[#2F2731]/75 cursor-pointer"
              >
                إعادة ضبط الفترة
              </button>
            </div>
          </div>
        ) : (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-[#574843] dark:text-[#C7B8B0]">
            يعرض هذا التقرير الحالة الآنية للقضايا النشطة والجلسات القادمة والمهام المفتوحة لكل عضو في الفريق.
          </div>
        )}
      </div>

      {/* Printable Header */}
      <div className="clay-card p-5 space-y-5">
        <div className="flex items-center justify-between border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 pb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              {data.settings?.officeName || 'مكتب المحامي حمزه الشرعة'}
            </h2>
            <p className="text-xs text-[#574843] dark:text-[#C7B8B0] mt-0.5">
              {tabs.find((t) => t.id === reportKind)?.label} • تاريخ الإصدار: {formatIsoDate(today, calendarMode)}
            </p>
          </div>
          <div className="text-xs text-[#574843] dark:text-[#C7B8B0] tabular-nums">
            {reportKind === 'workload'
              ? 'اللقطة الحالية لأعباء الفريق'
              : fromDate || toDate
                ? `الفترة: ${fromDate ? formatIsoDate(fromDate, calendarMode) : 'البداية'} ← ${toDate ? formatIsoDate(toDate, calendarMode) : 'الآن'}`
                : 'كامل السجل المتاح'}
          </div>
        </div>

        {/* CASES REPORT */}
        {reportKind === 'cases' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                <div className="text-[11px] text-[#574843] dark:text-[#C7B8B0]">إجمالي القضايا</div>
                <div className="text-lg font-bold tabular-nums mt-0.5">{activeCases.length}</div>
              </div>
              {casesByStatus.slice(0, 3).map(([st, count]) => (
                <div
                  key={st}
                  className="p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10"
                >
                  <div className="text-[11px] text-[#574843] dark:text-[#C7B8B0]">{CASE_STATUS_LABELS[st]}</div>
                  <div className="text-lg font-bold tabular-nums mt-0.5">{count}</div>
                </div>
              ))}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-[#EFE4D8]/65 dark:bg-[#1A161C] border-y border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-[#574843] dark:text-[#C7B8B0]">
                  <tr>
                    <th className="py-2.5 px-3">رقم القضية</th>
                    <th className="py-2.5 px-3">العنوان</th>
                    <th className="py-2.5 px-3">النوع</th>
                    <th className="py-2.5 px-3">المحكمة</th>
                    <th className="py-2.5 px-3">الموكل</th>
                    <th className="py-2.5 px-3">المحامي</th>
                    <th className="py-2.5 px-3">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
                  {activeCases.map((c) => (
                    <tr key={c.id}>
                      <td className="py-2.5 px-3 font-semibold tabular-nums">{c.caseNumber}</td>
                      <td className="py-2.5 px-3">{c.title}</td>
                      <td className="py-2.5 px-3">{CASE_TYPE_LABELS[c.caseType]}</td>
                      <td className="py-2.5 px-3">{c.courtName}</td>
                      <td className="py-2.5 px-3">{c.clientNameSnapshot}</td>
                      <td className="py-2.5 px-3">{c.assignedLawyerName}</td>
                      <td className="py-2.5 px-3">{CASE_STATUS_LABELS[c.status]}</td>
                    </tr>
                  ))}
                  {activeCases.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-[#574843] dark:text-[#C7B8B0]">
                        لا توجد قضايا في الفترة المحددة.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* HEARINGS REPORT */}
        {reportKind === 'hearings' && canViewHearings && (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#EFE4D8]/65 dark:bg-[#1A161C] border-y border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-[#574843] dark:text-[#C7B8B0]">
                <tr>
                  <th className="py-2.5 px-3">التاريخ والوقت</th>
                  <th className="py-2.5 px-3">رقم القضية</th>
                  <th className="py-2.5 px-3">الموكل</th>
                  <th className="py-2.5 px-3">المحكمة</th>
                  <th className="py-2.5 px-3">الغرض</th>
                  <th className="py-2.5 px-3">الحالة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
                {hearingsReport.map((h) => (
                  <tr key={h.id}>
                    <td className="py-2.5 px-3 tabular-nums font-semibold">
                      {formatIsoDate(h.hearingDate, calendarMode)} — {h.hearingTime}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">{h.caseNumberSnapshot || '—'}</td>
                    <td className="py-2.5 px-3">{h.clientNameSnapshot || '—'}</td>
                    <td className="py-2.5 px-3">{h.courtNameSnapshot || '—'}</td>
                    <td className="py-2.5 px-3">{h.purpose}</td>
                    <td className="py-2.5 px-3">{HEARING_STATUS_LABELS[h.status]}</td>
                  </tr>
                ))}
                {hearingsReport.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-[#574843] dark:text-[#C7B8B0]">
                      لا توجد جلسات مسجّلة في هذه الفترة.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* DEADLINES REPORT */}
        {reportKind === 'deadlines' && canViewProcedures && (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#EFE4D8]/65 dark:bg-[#1A161C] border-y border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-[#574843] dark:text-[#C7B8B0]">
                <tr>
                  <th className="py-2.5 px-3">تاريخ الاستحقاق</th>
                  <th className="py-2.5 px-3">القضية</th>
                  <th className="py-2.5 px-3">النوع</th>
                  <th className="py-2.5 px-3">الإجراء</th>
                  <th className="py-2.5 px-3">تصنيف المدة</th>
                  <th className="py-2.5 px-3">الحالة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
                {deadlinesReport.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 px-3 tabular-nums font-semibold">{formatIsoDate(p.dueDate, calendarMode)}</td>
                    <td className="py-2.5 px-3 tabular-nums">{p.caseNumberSnapshot || '—'}</td>
                    <td className="py-2.5 px-3">{PROCEDURE_TYPE_LABELS[p.procedureType]}</td>
                    <td className="py-2.5 px-3">{p.title}</td>
                    <td className="py-2.5 px-3">
                      <StatusLabel
                        tone={p.isStatutoryDeadline ? 'danger' : 'neutral'}
                        text={p.isStatutoryDeadline ? 'مدة قانونية حتمية' : 'إجراء اعتيادي'}
                      />
                    </td>
                    <td className="py-2.5 px-3">{PROCEDURE_STATUS_LABELS[p.status]}</td>
                  </tr>
                ))}
                {deadlinesReport.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-[#574843] dark:text-[#C7B8B0]">
                      لا توجد إجراءات مفتوحة أو مدد حتمية في هذه الفترة.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* FINANCES REPORT */}
        {reportKind === 'finances' && canViewFinances && (
          <div className="space-y-4">
            <div className={`grid grid-cols-2 ${financeReport.totals.refunds > 0 ? 'sm:grid-cols-5' : 'sm:grid-cols-4'} gap-3`}>
              <div className="p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                <div className="text-[11px] text-[#574843] dark:text-[#C7B8B0]">اتفاقيات الأتعاب</div>
                <div className="text-base font-bold tabular-nums mt-0.5">{formatJod(financeReport.totals.agreed)}</div>
              </div>
              <div className="p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                <div className="text-[11px] text-[#574843] dark:text-[#C7B8B0]">المقبوضات</div>
                <div className="text-base font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
                  {formatJod(financeReport.totals.collected)}
                </div>
              </div>
              {financeReport.totals.refunds > 0 && (
                <div className="p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                  <div className="text-[11px] text-[#574843] dark:text-[#C7B8B0]">المبالغ المستردة</div>
                  <div className="text-base font-bold text-red-700 dark:text-red-400 tabular-nums mt-0.5">
                    {formatJod(financeReport.totals.refunds)}
                  </div>
                </div>
              )}
              <div className="p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                <div className="text-[11px] text-[#574843] dark:text-[#C7B8B0]">رسوم المحاكم</div>
                <div className="text-base font-bold tabular-nums mt-0.5">{formatJod(financeReport.totals.court)}</div>
              </div>
              <div className="p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                <div className="text-[11px] text-[#574843] dark:text-[#C7B8B0]">مصاريف المكتب</div>
                <div className="text-base font-bold tabular-nums mt-0.5">{formatJod(financeReport.totals.office)}</div>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-[#EFE4D8]/65 dark:bg-[#1A161C] border-y border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-[#574843] dark:text-[#C7B8B0]">
                  <tr>
                    <th className="py-2.5 px-3">التاريخ</th>
                    <th className="py-2.5 px-3">النوع</th>
                    <th className="py-2.5 px-3">الموكل</th>
                    <th className="py-2.5 px-3">البيان</th>
                    <th className="py-2.5 px-3">المبلغ (د.أ)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
                  {financeReport.rows.map((f) => (
                    <tr key={f.id}>
                      <td className="py-2.5 px-3 tabular-nums">{formatIsoDate(f.entryDate, calendarMode)}</td>
                      <td className="py-2.5 px-3">{FINANCIAL_TYPE_LABELS[f.entryType]}</td>
                      <td className="py-2.5 px-3">{f.clientNameSnapshot || 'مكتب المحامي'}</td>
                      <td className="py-2.5 px-3">{f.description}</td>
                      <td className="py-2.5 px-3 font-bold tabular-nums">{formatJod(f.amountJod)}</td>
                    </tr>
                  ))}
                  {financeReport.rows.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-[#574843] dark:text-[#C7B8B0]">
                        لا توجد قيود مالية في الفترة المحددة.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* WORKLOAD REPORT */}
        {reportKind === 'workload' && (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#EFE4D8]/65 dark:bg-[#1A161C] border-y border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-[#574843] dark:text-[#C7B8B0]">
                <tr>
                  <th className="py-2.5 px-3">عضو المكتب</th>
                  <th className="py-2.5 px-3">القضايا النشطة</th>
                  <th className="py-2.5 px-3">الجلسات القادمة</th>
                  <th className="py-2.5 px-3">المهام المفتوحة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
                {workloadReport.map((w) => (
                  <tr key={w.uid}>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold">{w.name}</div>
                      {w.rankLabel && <div className="text-[11px] text-[#574843] dark:text-[#C7B8B0]">{w.rankLabel}</div>}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">{w.activeCases}</td>
                    <td className="py-2.5 px-3 tabular-nums">{w.upcomingHearings}</td>
                    <td className="py-2.5 px-3 tabular-nums">{w.openTasks}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
