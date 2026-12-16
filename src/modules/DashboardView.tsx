import React, { useMemo } from 'react';
import {
  Briefcase,
  Calendar,
  AlertTriangle,
  Banknote,
  ArrowLeft,
  Clock,
  CheckSquare,
  HardDriveDownload,
} from 'lucide-react';
import type { ModuleId, OfficeDataBundle, UserProfile } from '../types/legal';
import {
  CASE_STATUS_LABELS,
  formatJod,
  formatTimestamp,
  PROCEDURE_TYPE_LABELS,
  TASK_PRIORITY_LABELS,
  timestampToMillis,
  todayIso,
} from '../lib/jordanCatalog';
import { computeUnifiedFinancialTotals } from '../lib/exportUtils';
import { canViewFinancials } from '../lib/permissions';
import { StatusLabel } from '../components/UiPrimitives';

interface DashboardViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
  onNavigate: (module: ModuleId, options?: { settingsTab?: 'general' | 'trash' | 'backup' }) => void;
  onOpenCase: (caseId: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  user,
  data,
  onNavigate,
  onOpenCase,
}) => {
  const today = todayIso();

  const metrics = useMemo(() => {
    const activeCases = data.cases.filter(
      (c) => !c.isDeleted && !['closed', 'archived'].includes(c.status)
    );
    const activeClients = data.clients.filter((c) => !c.isDeleted && c.status === 'active');

    const [ty, tm, td] = today.split('-').map(Number);
    const weekEnd = new Date(Date.UTC(ty, (tm || 1) - 1, (td || 1) + 7));
    const weekEndIso = `${weekEnd.getUTCFullYear()}-${String(weekEnd.getUTCMonth() + 1).padStart(2, '0')}-${String(weekEnd.getUTCDate()).padStart(2, '0')}`;

    const upcomingHearings = data.hearings
      .filter((h) => !h.isDeleted && h.status === 'scheduled' && h.hearingDate >= today)
      .sort((a, b) => `${a.hearingDate} ${a.hearingTime}`.localeCompare(`${b.hearingDate} ${b.hearingTime}`));

    const weekHearings = upcomingHearings.filter((h) => h.hearingDate <= weekEndIso);

    const urgentProcedures = data.procedures
      .filter((p) => !p.isDeleted && !['completed', 'cancelled'].includes(p.status))
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

    const overdueProcedures = urgentProcedures.filter((p) => p.dueDate < today || p.isStatutoryDeadline);

    const openTasks = data.tasks
      .filter((t) => !t.isDeleted && !['done', 'cancelled'].includes(t.status))
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

    const finTotals = computeUnifiedFinancialTotals(data.financialEntries, data.cases);

    return {
      activeCasesCount: activeCases.length,
      activeClientsCount: activeClients.length,
      weekHearingsCount: weekHearings.length,
      totalScheduledHearingsCount: upcomingHearings.length,
      upcomingHearings: upcomingHearings.slice(0, 6),
      criticalProceduresCount: overdueProcedures.length,
      urgentProcedures: urgentProcedures.slice(0, 6),
      totalOpenTasksCount: openTasks.length,
      openTasks: openTasks.slice(0, 6),
      totalPaid: finTotals.netCollected,
      outstandingFees: finTotals.outstanding,
    };
  }, [data, today]);

  const backupOverdue = useMemo(() => {
    if (user.role !== 'owner') return false;
    const last = data.backupStatus?.lastBackupAt || data.settings?.lastBackupAt;
    if (!last) return true;
    const diffDays = (Date.now() - new Date(last).getTime()) / (1000 * 60 * 60 * 24);
    return diffDays > 7;
  }, [user.role, data.backupStatus?.lastBackupAt, data.settings?.lastBackupAt]);

  const showFinancialKpi = canViewFinancials(user);

  return (
    <div className="space-y-6">
      {/* Header Summary */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            مرحباً، {user.fullName}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {data.settings?.officeName || 'مكتب المحامي حمزه الشرعة'} · {new Date().toLocaleDateString('ar-JO', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {user.role !== 'accountant' && (
            <button
              type="button"
              onClick={() => onNavigate('cases')}
              className="px-4 py-2 text-xs font-medium bg-[#1E3A5F] text-white rounded-lg hover:bg-[#162C49] transition-colors whitespace-nowrap cursor-pointer"
            >
              إدارة القضايا
            </button>
          )}
          {user.role !== 'accountant' && (
            <button
              type="button"
              onClick={() => onNavigate('ai_assistant')}
              className="px-4 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
            >
              المساعد القانوني الذكي
            </button>
          )}
        </div>
      </div>

      {/* Backup Reminder for Owner */}
      {backupOverdue && (
        <div className="bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800/70 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-800 dark:text-amber-300">
            <HardDriveDownload className="w-4 h-4 shrink-0" />
            <span>
              تذكير أمني: لم يتم أخذ نسخة احتياطية مشفّرة لبيانات المكتب خلال الأيام السبعة الماضية.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('settings', { settingsTab: 'backup' })}
            className="text-xs font-semibold text-[#1E3A5F] dark:text-sky-400 hover:underline whitespace-nowrap cursor-pointer"
          >
            أخذ نسخة احتياطية الآن
          </button>
        </div>
      )}

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs">
            <span>القضايا النشطة</span>
            <Briefcase className="w-4 h-4" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {metrics.activeCasesCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            موكلون نشطون: <span className="font-mono tabular-nums">{metrics.activeClientsCount}</span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs">
            <span>جلسات الأسبوع القادم</span>
            <Calendar className="w-4 h-4" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {metrics.weekHearingsCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            إجمالي المجدولة: <span className="font-mono tabular-nums">{metrics.totalScheduledHearingsCount}</span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs">
            <span>إجراءات ومواعيد حرجة</span>
            <AlertTriangle className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {metrics.criticalProceduresCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            مدد طعن أو مواعيد متأخرة
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs">
            <span>{showFinancialKpi ? 'الأتعاب المستحقة (JOD)' : 'المهام المفتوحة'}</span>
            {showFinancialKpi ? <Banknote className="w-4 h-4" /> : <CheckSquare className="w-4 h-4" />}
          </div>
          <div className="mt-2 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {showFinancialKpi ? formatJod(metrics.outstandingFees) : metrics.totalOpenTasksCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {showFinancialKpi ? (
              <>المحصّل: <span className="font-mono tabular-nums">{formatJod(metrics.totalPaid)}</span></>
            ) : (
              'مهام قيد المتابعة والتنفيذ'
            )}
          </div>
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Upcoming Hearings */}
        {user.role !== 'accountant' && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">الجلسات القادمة</h2>
              <button
                type="button"
                onClick={() => onNavigate('hearings')}
                className="text-xs text-[#1E3A5F] dark:text-sky-400 hover:underline flex items-center gap-1 cursor-pointer"
              >
                عرض التقويم <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {metrics.upcomingHearings.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  لا توجد جلسات مجدولة قادمة حالياً.
                </div>
              ) : (
                metrics.upcomingHearings.map((h) => (
                  <div
                    key={h.id}
                    onClick={() => onOpenCase(h.caseId)}
                    className="px-5 py-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {h.caseTitleSnapshot || h.purpose}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2">
                        <span className="font-mono">{h.caseNumberSnapshot || '—'}</span>
                        <span>·</span>
                        <span>{h.courtNameSnapshot || 'المحكمة'}</span>
                        <span>·</span>
                        <span>{h.purpose}</span>
                      </div>
                    </div>
                    <div className="text-left shrink-0">
                      <div className="text-xs font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        {h.hearingDate}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500">{h.hearingTime}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        )}

        {/* Critical Statutory Procedures */}
        {user.role !== 'accountant' && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">الإجراءات والمدد القانونية</h2>
              <button
                type="button"
                onClick={() => onNavigate('procedures')}
                className="text-xs text-[#1E3A5F] dark:text-sky-400 hover:underline flex items-center gap-1 cursor-pointer"
              >
                عرض الكل <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {metrics.urgentProcedures.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  لا توجد إجراءات قانونية مفتوحة حالياً.
                </div>
              ) : (
                metrics.urgentProcedures.map((p) => {
                  const overdue = p.dueDate < today;
                  return (
                    <div
                      key={p.id}
                      onClick={() => onOpenCase(p.caseId)}
                      className="px-5 py-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">{p.title}</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2">
                          <span>{PROCEDURE_TYPE_LABELS[p.procedureType]}</span>
                          <span>·</span>
                          <span className="font-mono">{p.caseNumberSnapshot || '—'}</span>
                        </div>
                      </div>
                      <div className="text-left shrink-0 space-y-0.5">
                        <div className="text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100">
                          {p.dueDate}
                        </div>
                        <StatusLabel
                          tone={overdue ? 'danger' : p.isStatutoryDeadline ? 'warning' : 'neutral'}
                          text={overdue ? 'متأخر' : p.isStatutoryDeadline ? 'موعد حتمي' : 'قيد المتابعة'}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        )}

        {/* Open Tasks */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">المهام المفتوحة</h2>
            <button
              type="button"
              onClick={() => onNavigate('tasks')}
              className="text-xs text-[#1E3A5F] dark:text-sky-400 hover:underline flex items-center gap-1 cursor-pointer"
            >
              إدارة المهام <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {metrics.openTasks.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                لا توجد مهام معلقة حالياً.
              </div>
            ) : (
              metrics.openTasks.map((t) => (
                <div key={t.id} className="px-5 py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-white truncate">{t.title}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {t.assignedToName || 'عضو المكتب'} · أولوية: {TASK_PRIORITY_LABELS[t.priority]}
                    </div>
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                    {t.dueDate}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Recent Cases / Timeline */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">أحدث نشاطات القضايا</h2>
            <Clock className="w-4 h-4 text-slate-400" />
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.timeline.length === 0 ? (
              data.cases
                .filter((c) => !c.isDeleted)
                .slice(0, 5)
                .map((c) => (
                  <div
                    key={c.id}
                    onClick={() => onOpenCase(c.id)}
                    className="px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 dark:text-white truncate">{c.title}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {c.caseNumber} · {c.clientNameSnapshot}
                      </div>
                    </div>
                    <StatusLabel tone="info" text={CASE_STATUS_LABELS[c.status]} />
                  </div>
                ))
            ) : (
              [...data.timeline]
                .sort((a, b) => timestampToMillis(b.occurredAt) - timestampToMillis(a.occurredAt))
                .slice(0, 6)
                .map((ev) => (
                  <div
                    key={ev.id}
                    onClick={() => onOpenCase(ev.caseId)}
                    className="px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {ev.summaryAr}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {ev.actorName} · {formatTimestamp(ev.occurredAt)}
                      </div>
                    </div>
                  </div>
                ))
            )}
            {data.timeline.length === 0 && data.cases.filter((c) => !c.isDeleted).length === 0 && (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                ابدأ بإضافة أول موكل وقضية لتظهر التحديثات هنا تلقائياً.
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
