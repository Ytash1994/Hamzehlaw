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
  Scale,
  FileSignature,
  MessageCircle,
  Printer,
} from 'lucide-react';
import type { ModuleId, ModuleNavigationOptions, OfficeDataBundle, UserProfile } from '../types/legal';
import {
  CASE_STATUS_LABELS,
  formatIsoDate,
  formatJod,
  formatLongDate,
  formatTimestamp,
  PROCEDURE_TYPE_LABELS,
  TASK_PRIORITY_LABELS,
  timestampToMillis,
  todayIso,
} from '../lib/jordanCatalog';
import { computeUnifiedFinancialTotals, triggerIsolatedPrint } from '../lib/exportUtils';
import { buildWhatsappReminderUrl } from '../lib/calendarAndWhatsapp';
import { useCalendarMode } from '../hooks/useCalendarMode';
import {
  canAccessModule,
  canAddCourtExpense,
  canCreateCase,
  canCreateClient,
  canManagePoas,
  canUseAiTask,
  canViewFinancials,
} from '../lib/permissions';
import { StatusLabel } from '../components/UiPrimitives';
import {
  ClayAiPenIcon,
  ClayCaseIcon,
  ClayClientIcon,
  ClayDeadlineIcon,
  ClayDocumentIcon,
  ClayFinanceIcon,
  ClayHearingIcon,
  ClayMojPortalIcon,
  ClayPoaIcon,
} from '../components/ClayShortcutIcons';

interface DashboardViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
  onNavigate: (module: ModuleId, options?: ModuleNavigationOptions) => void;
  onOpenCase: (caseId: string) => void;
}

interface QuickShortcutItem {
  id: string;
  label: string;
  tooltipTitle: string;
  tooltipDesc: string;
  icon: React.ReactNode;
  visible: boolean;
  onClick: () => void;
}

const ARABIC_MONTH_NAMES = [
  'كانون الثاني',
  'شباط',
  'آذار',
  'نيسان',
  'أيار',
  'حزيران',
  'تموز',
  'آب',
  'أيلول',
  'تشرين الأول',
  'تشرين الثاني',
  'كانون الأول',
];

export const DashboardView: React.FC<DashboardViewProps> = ({
  user,
  data,
  onNavigate,
  onOpenCase,
}) => {
  const today = todayIso();
  const [calendarMode] = useCalendarMode();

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

    // Real 6-month activity chart buckets (cases opened vs hearings scheduled/held)
    const months: Array<{ ym: string; label: string; casesCount: number; hearingsCount: number }> = [];
    for (let offset = 5; offset >= 0; offset--) {
      const dt = new Date(Date.UTC(ty || new Date().getUTCFullYear(), (tm || 1) - 1 - offset, 1));
      const ym = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
      months.push({
        ym,
        label: ARABIC_MONTH_NAMES[dt.getUTCMonth()] || ym,
        casesCount: 0,
        hearingsCount: 0,
      });
    }
    for (const c of data.cases) {
      if (c.isDeleted) continue;
      const ym = (c.registrationDate || '').slice(0, 7);
      const bucket = months.find((m) => m.ym === ym);
      if (bucket) bucket.casesCount += 1;
    }
    for (const h of data.hearings) {
      if (h.isDeleted) continue;
      const ym = (h.hearingDate || '').slice(0, 7);
      const bucket = months.find((m) => m.ym === ym);
      if (bucket) bucket.hearingsCount += 1;
    }
    const maxMonthlyCount = Math.max(
      1,
      ...months.map((m) => Math.max(m.casesCount, m.hearingsCount))
    );

    const todayMs = Date.UTC(ty || new Date().getUTCFullYear(), (tm || 1) - 1, td || 1);
    const parseIsoDayDiff = (isoDate: string): number | null => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((isoDate || '').trim());
      if (!m) return null;
      const y = Number(m[1]);
      const mo = Number(m[2]);
      const d = Number(m[3]);
      const dt = new Date(Date.UTC(y, mo - 1, d));
      if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
        return null;
      }
      return Math.round((dt.getTime() - todayMs) / (1000 * 60 * 60 * 24));
    };

    const statutoryDeadlineAlerts: Array<{
      id: string;
      caseId: string;
      caseNumber: string;
      title: string;
      dueDate: string;
      daysLeft: number;
      tier: 'overdue' | 'critical_3d' | 'warning_7d';
      source: 'procedure' | 'appeal';
    }> = [];

    for (const p of urgentProcedures) {
      if (!p.isStatutoryDeadline) continue;
      const daysLeft = parseIsoDayDiff(p.dueDate);
      if (daysLeft === null || daysLeft > 7) continue;
      statutoryDeadlineAlerts.push({
        id: `proc-${p.id}`,
        caseId: p.caseId,
        caseNumber: p.caseNumberSnapshot || data.cases.find((c) => c.id === p.caseId)?.caseNumber || '—',
        title: p.title,
        dueDate: p.dueDate,
        daysLeft,
        tier: daysLeft < 0 ? 'overdue' : daysLeft <= 3 ? 'critical_3d' : 'warning_7d',
        source: 'procedure',
      });
    }

    for (const j of data.judgments) {
      if (j.isDeleted || !j.isAppealable || !j.appealDeadline) continue;
      const daysLeft = parseIsoDayDiff(j.appealDeadline);
      if (daysLeft === null || daysLeft > 7) continue;
      const linkedCase = data.cases.find((c) => c.id === j.caseId);
      if (linkedCase && (linkedCase.isDeleted || ['closed', 'archived'].includes(linkedCase.status))) continue;
      statutoryDeadlineAlerts.push({
        id: `app-${j.id}`,
        caseId: j.caseId,
        caseNumber: linkedCase?.caseNumber || j.judgmentNumber,
        title: `موعد طعن / استئناف للحكم رقم ${j.judgmentNumber}`,
        dueDate: j.appealDeadline,
        daysLeft,
        tier: daysLeft < 0 ? 'overdue' : daysLeft <= 3 ? 'critical_3d' : 'warning_7d',
        source: 'appeal',
      });
    }

    statutoryDeadlineAlerts.sort((a, b) => a.daysLeft - b.daysLeft);

    const expiringPoas = data.poas
      .filter((p) => !p.isDeleted && p.status === 'active' && Boolean(p.expiryDate))
      .map((p) => {
        const daysLeft = parseIsoDayDiff(p.expiryDate!);
        return daysLeft !== null && daysLeft <= 30 ? { poa: p, daysLeft } : null;
      })
      .filter((item): item is { poa: (typeof data.poas)[number]; daysLeft: number } => item !== null)
      .sort((a, b) => a.daysLeft - b.daysLeft);

    const todayHearings = upcomingHearings.filter((h) => h.hearingDate === today);
    const urgentMorningTasks = openTasks.filter(
      (t) => (t.dueDate && t.dueDate <= today) || t.priority === 'urgent'
    );

    return {
      activeCasesCount: activeCases.length,
      activeClientsCount: activeClients.length,
      weekHearingsCount: weekHearings.length,
      totalScheduledHearingsCount: upcomingHearings.length,
      todayHearings,
      upcomingHearings: upcomingHearings.slice(0, 6),
      criticalProceduresCount: overdueProcedures.length,
      urgentProcedures: urgentProcedures.slice(0, 6),
      statutoryDeadlineAlerts,
      expiringPoas,
      totalOpenTasksCount: openTasks.length,
      openTasks: openTasks.slice(0, 6),
      urgentMorningTasks,
      totalPaid: finTotals.netCollected,
      outstandingFees: finTotals.outstanding,
      monthlyActivity: months,
      maxMonthlyCount,
    };
  }, [data, today]);

  const backupOverdue = useMemo(() => {
    if (user.role !== 'owner') return false;
    const last = data.backupStatus?.lastBackupAt || data.settings?.lastBackupAt;
    if (!last) return true;
    const lastMs = new Date(last).getTime();
    if (Number.isNaN(lastMs)) return true;
    const diffDays = (Date.now() - lastMs) / (1000 * 60 * 60 * 24);
    return diffDays > 7;
  }, [user.role, data.backupStatus?.lastBackupAt, data.settings?.lastBackupAt]);

  const showFinancialKpi = canViewFinancials(user);

  const quickShortcuts: QuickShortcutItem[] = useMemo(
    () =>
      [
        {
          id: 'new_case',
          label: 'قضية جديدة',
          tooltipTitle: 'إضافة قضية جديدة',
          tooltipDesc: 'فتح نموذج تسجيل دعوى أو ملف جديد فوراً',
          icon: <ClayCaseIcon className="w-11 h-11" />,
          visible: canCreateCase(user),
          onClick: () => onNavigate('cases', { openCreate: true, submenuKey: 'cases:new' }),
        },
        {
          id: 'new_client',
          label: 'موكل جديد',
          tooltipTitle: 'إضافة موكل جديد',
          tooltipDesc: 'تسجيل بيانات الموكل وفحص تضارب المصالح',
          icon: <ClayClientIcon className="w-11 h-11" />,
          visible: canCreateClient(user),
          onClick: () =>
            onNavigate('clients', { clientsTab: 'clients', openCreate: true, submenuKey: 'clients:new' }),
        },
        {
          id: 'new_hearing',
          label: 'جدولة جلسة',
          tooltipTitle: 'جدولة جلسة محكمة',
          tooltipDesc: 'إضافة موعد جلسة جديدة وربطه بملف القضية',
          icon: <ClayHearingIcon className="w-11 h-11" />,
          visible: canAccessModule(user, 'hearings') && user.role !== 'accountant',
          onClick: () => onNavigate('hearings', { openCreate: true, submenuKey: 'hearings:new' }),
        },
        {
          id: 'deadline_calc',
          label: 'المدد القانونية',
          tooltipTitle: 'حاسبة المدد الأردنية',
          tooltipDesc: 'احتساب مواعيد الطعن واللوائح مع ترحيل العطل',
          icon: <ClayDeadlineIcon className="w-11 h-11" />,
          visible: canAccessModule(user, 'procedures'),
          onClick: () =>
            onNavigate('procedures', { openCalculator: true, submenuKey: 'procedures:calc' }),
        },
        {
          id: 'new_poa',
          label: 'توثيق وكالة',
          tooltipTitle: 'إضافة وكالة جديدة',
          tooltipDesc: 'توثيق وكالة عامة أو خاصة وربطها بالموكل',
          icon: <ClayPoaIcon className="w-11 h-11" />,
          visible: canManagePoas(user),
          onClick: () => onNavigate('poa', { openCreate: true }),
        },
        {
          id: 'new_doc',
          label: 'رفع مستند',
          tooltipTitle: 'أرشفة مستند أو مرفق',
          tooltipDesc: 'حفظ لائحة أو بينة وربطها بالقضية',
          icon: <ClayDocumentIcon className="w-11 h-11" />,
          visible: canAccessModule(user, 'documents') && user.role !== 'accountant',
          onClick: () => onNavigate('documents', { openCreate: true, submenuKey: 'documents:new' }),
        },
        {
          id: 'new_finance',
          label: 'سند أتعاب',
          tooltipTitle: 'تسجيل دفعة أو رسم محكمة',
          tooltipDesc: 'إدخال مقبوضات الأتعاب أو مصاريف المحاكم',
          icon: <ClayFinanceIcon className="w-11 h-11" />,
          visible: canAddCourtExpense(user),
          onClick: () => onNavigate('finances', { openCreate: true, submenuKey: 'finances:new' }),
        },
        {
          id: 'ai_assistant',
          label: 'المساعد الذكي',
          tooltipTitle: 'المساعد القانوني الذكي',
          tooltipDesc: 'تلخيص الملفات وصياغة المسودات بخصوصية محمية',
          icon: <ClayAiPenIcon className="w-11 h-11" />,
          visible: canAccessModule(user, 'ai_assistant') && canUseAiTask(user, 'admin_report'),
          onClick: () => onNavigate('ai_assistant'),
        },
        {
          id: 'moj_studio',
          label: 'بوابة العدل',
          tooltipTitle: 'بوابة العدل واللوائح',
          tooltipDesc: 'توليد اللوائح، تحويل رسائل المحاكم، وحاسبة الرسوم والأدلة',
          icon: <ClayMojPortalIcon className="w-11 h-11" />,
          visible: canAccessModule(user, 'moj_studio'),
          onClick: () => onNavigate('moj_studio', { mojTab: 'overview' }),
        },
      ].filter((item) => item.visible),
    [user, onNavigate]
  );

  const shortcutsGridCols =
    quickShortcuts.length >= 9
      ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-9'
      : quickShortcuts.length >= 7
        ? 'grid-cols-2 sm:grid-cols-4 xl:grid-cols-8'
        : quickShortcuts.length >= 5
          ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6'
          : quickShortcuts.length >= 3
            ? 'grid-cols-2 sm:grid-cols-4'
            : 'grid-cols-2';

  const handleSendMorningDigestWhatsapp = () => {
    const officeName = data.settings?.officeName || 'مكتب المحاماة';
    const todayLabel = formatLongDate(new Date(), calendarMode);
    const criticalDeadlines = metrics.statutoryDeadlineAlerts.filter((a) => a.daysLeft <= 3);
    const urgentPoas = metrics.expiringPoas.filter((p) => p.daysLeft <= 7);
    const urgentTasks = metrics.urgentMorningTasks;

    const lines: string[] = [
      `📋 *ملخص الصباح اليومي*`,
      `${officeName}`,
      `📅 ${todayLabel}`,
      '',
    ];

    lines.push(`⚖️ *جلسات اليوم (${metrics.todayHearings.length}):*`);
    if (metrics.todayHearings.length === 0) {
      lines.push('• لا توجد جلسات مجدولة لليوم.');
    } else {
      metrics.todayHearings.slice(0, 8).forEach((h) => {
        lines.push(
          `• ${h.hearingTime || '—'} — قضية ${h.caseNumberSnapshot || ''} (${h.clientNameSnapshot || ''}) · ${h.courtNameSnapshot || ''} · ${h.purpose || ''}`
        );
      });
    }

    lines.push('');
    lines.push(`🚨 *مدد قانونية حرجة / متأخرة (${criticalDeadlines.length}):*`);
    if (criticalDeadlines.length === 0) {
      lines.push('• لا توجد مدد حرجة خلال 3 أيام.');
    } else {
      criticalDeadlines.slice(0, 6).forEach((a) => {
        const timing =
          a.daysLeft < 0
            ? `متأخر ${Math.abs(a.daysLeft)} يوم`
            : a.daysLeft === 0
              ? 'ينتهي اليوم'
              : `متبقي ${a.daysLeft} يوم`;
        lines.push(`• قضية ${a.caseNumber}: ${a.title} (${timing} — ${formatIsoDate(a.dueDate, calendarMode)})`);
      });
    }

    if (urgentPoas.length > 0) {
      lines.push('');
      lines.push(`📜 *وكالات منتهية أو قريبة الانتهاء (${urgentPoas.length}):*`);
      urgentPoas.slice(0, 5).forEach(({ poa, daysLeft }) => {
        const timing =
          daysLeft < 0
            ? `منتهية منذ ${Math.abs(daysLeft)} يوم`
            : daysLeft === 0
              ? 'تنتهي اليوم'
              : `متبقي ${daysLeft} يوم`;
        lines.push(`• ${poa.clientNameSnapshot || 'موكل'} — وكالة ${poa.poaNumber} (${timing})`);
      });
    }

    if (urgentTasks.length > 0) {
      lines.push('');
      lines.push(`✅ *مهام عاجلة لليوم (${urgentTasks.length}):*`);
      urgentTasks.slice(0, 5).forEach((t) => {
        lines.push(`• ${t.title}${t.dueDate ? ` (${formatIsoDate(t.dueDate, calendarMode)})` : ''}`);
      });
    }

    const url = buildWhatsappReminderUrl({ message: lines.join('\n') });
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="space-y-6">
      {/* Header Summary */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#2C2422] dark:text-[#F5EDE4]">
            مرحباً، {user.fullName}
          </h1>
          <p className="text-xs text-[#574843] dark:text-[#C7B8B0] mt-1">
            {data.settings?.officeName || 'مكتب المحامي حمزه الشرعة'} ·{' '}
            {formatLongDate(new Date(), calendarMode)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {user.role !== 'accountant' && (
            <button
              type="button"
              onClick={handleSendMorningDigestWhatsapp}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors whitespace-nowrap cursor-pointer"
              title="إرسال ملخص جلسات اليوم والمدد الحرجة والمهام العاجلة عبر واتساب"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              ملخص الصباح (واتساب)
            </button>
          )}
          {user.role !== 'accountant' && (
            <button
              type="button"
              onClick={() => onNavigate('cases')}
              className="px-4 py-2 text-xs font-semibold clay-btn-primary rounded-xl whitespace-nowrap cursor-pointer"
            >
              إدارة القضايا
            </button>
          )}
          {user.role !== 'accountant' && user.canUseAi !== false && (
            <button
              type="button"
              onClick={() => onNavigate('ai_assistant')}
              className="px-4 py-2 text-xs font-semibold clay-btn-secondary rounded-xl whitespace-nowrap cursor-pointer"
            >
              المساعد القانوني الذكي
            </button>
          )}
        </div>
      </div>

      {/* Statutory Deadline Alerts Banner (Overdue / 3 Days / 7 Days) */}
      {metrics.statutoryDeadlineAlerts.length > 0 && user.role !== 'accountant' && (
        <section
          aria-label="تنبيهات المدد القانونية الحرجة"
          className="rounded-2xl border border-red-200/90 dark:border-red-900/70 bg-gradient-to-l from-red-50 via-amber-50/60 to-white dark:from-red-950/40 dark:via-amber-950/20 dark:to-[#241E1C] p-4 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-red-600 text-white flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </span>
              <div>
                <h2 className="text-sm font-bold text-red-900 dark:text-red-200">
                  تنبيهات المدد القانونية ومواعيد الطعن ({metrics.statutoryDeadlineAlerts.length})
                </h2>
                <p className="text-[11px] text-red-700/90 dark:text-red-300/80">
                  إجراءات قانونية ومواعيد استئناف متأخرة أو تستحق خلال 3 إلى 7 أيام
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onNavigate('procedures', { proceduresFilter: 'statutory', submenuKey: 'procedures:statutory' })
              }
              className="text-xs font-semibold text-red-800 dark:text-red-300 hover:underline flex items-center gap-1 cursor-pointer"
            >
              عرض جميع المدد <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {metrics.statutoryDeadlineAlerts.slice(0, 6).map((alert) => {
              const badgeClass =
                alert.tier === 'overdue'
                  ? 'bg-red-600 text-white'
                  : alert.tier === 'critical_3d'
                    ? 'bg-orange-600 text-white'
                    : 'bg-amber-500 text-white';
              const badgeLabel =
                alert.daysLeft < 0
                  ? `متأخر ${Math.abs(alert.daysLeft)} يوم`
                  : alert.daysLeft === 0
                    ? 'ينتهي اليوم!'
                    : alert.daysLeft === 1
                      ? 'ينتهي غداً'
                      : `متبقي ${alert.daysLeft} أيام`;
              return (
                <button
                  key={alert.id}
                  type="button"
                  onClick={() => onOpenCase(alert.caseId)}
                  className="text-right p-3 rounded-xl bg-white/90 dark:bg-[#1E1918]/90 border border-red-200/70 dark:border-red-900/50 hover:border-red-400 transition-colors cursor-pointer flex flex-col gap-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono font-semibold text-[#574843] dark:text-[#C7B8B0]">
                      قضية {alert.caseNumber}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap ${badgeClass}`}>
                      {badgeLabel}
                    </span>
                  </div>
                  <div className="text-xs font-semibold text-[#2C2422] dark:text-[#F5EDE4] line-clamp-1">
                    {alert.title}
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[#574843] dark:text-[#C7B8B0]">
                    <span>{alert.source === 'appeal' ? 'موعد طعن / استئناف' : 'مدة قانونية حتمية'}</span>
                    <span className="tabular-nums">{formatIsoDate(alert.dueDate, calendarMode)}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* POA 30-Day Expiry Alert Banner */}
      {metrics.expiringPoas.length > 0 && user.role !== 'accountant' && (
        <section
          aria-label="تنبيهات انتهاء الوكالات العدلية"
          className="rounded-2xl border border-amber-200/90 dark:border-amber-900/60 bg-gradient-to-l from-amber-50/90 via-orange-50/40 to-white dark:from-amber-950/35 dark:via-orange-950/15 dark:to-[#241E1C] p-4 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-amber-600 text-white flex items-center justify-center shrink-0">
                <FileSignature className="w-4 h-4" />
              </span>
              <div>
                <h2 className="text-sm font-bold text-amber-900 dark:text-amber-200">
                  تنبيهات انتهاء الوكالات العدلية ({metrics.expiringPoas.length})
                </h2>
                <p className="text-[11px] text-amber-800/85 dark:text-amber-300/80">
                  وكالات سارية تنتهي صلاحيتها خلال 30 يوماً أو انتهت بالفعل وتحتاج للتجديد
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('poa')}
              className="text-xs font-semibold text-amber-800 dark:text-amber-300 hover:underline flex items-center gap-1 cursor-pointer"
            >
              إدارة الوكالات <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {metrics.expiringPoas.slice(0, 6).map(({ poa, daysLeft }) => {
              const badgeClass =
                daysLeft < 0
                  ? 'bg-red-600 text-white'
                  : daysLeft <= 7
                    ? 'bg-orange-600 text-white'
                    : 'bg-amber-500 text-white';
              const badgeLabel =
                daysLeft < 0
                  ? `منتهية منذ ${Math.abs(daysLeft)} ${Math.abs(daysLeft) <= 10 ? 'أيام' : 'يوماً'}`
                  : daysLeft === 0
                    ? 'تنتهي اليوم!'
                    : daysLeft === 1
                      ? 'تنتهي غداً'
                      : daysLeft === 2
                        ? 'متبقي يومان'
                        : `متبقي ${daysLeft} ${daysLeft <= 10 ? 'أيام' : 'يوماً'}`;
              return (
                <button
                  key={poa.id}
                  type="button"
                  onClick={() => onNavigate('poa')}
                  className="text-right p-3 rounded-xl bg-white/90 dark:bg-[#1E1918]/90 border border-amber-200/70 dark:border-amber-900/50 hover:border-amber-400 transition-colors cursor-pointer flex flex-col gap-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono font-semibold text-[#574843] dark:text-[#C7B8B0]">
                      وكالة {poa.poaNumber}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap ${badgeClass}`}>
                      {badgeLabel}
                    </span>
                  </div>
                  <div className="text-xs font-semibold text-[#2C2422] dark:text-[#F5EDE4] line-clamp-1">
                    {poa.clientNameSnapshot || 'موكل غير محدد'}
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[#574843] dark:text-[#C7B8B0]">
                    <span>
                      {poa.poaType === 'general'
                        ? 'وكالة عامة'
                        : poa.poaType === 'special_case'
                          ? 'وكالة خاصة بقضية'
                          : 'وكالة معاملة خاصة'}
                    </span>
                    <span className="tabular-nums">{formatIsoDate(poa.expiryDate, calendarMode)}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Quick Shortcuts Strip with Sculpted Clay Icons & Hover Tooltips */}
      {quickShortcuts.length > 0 && (
        <section aria-label="الاختصارات السريعة" className="clay-card p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 mb-3.5">
            <h2 className="text-xs font-bold text-[#5E4E4A] dark:text-[#D5C3B8]">
              الاختصارات السريعة
            </h2>
            <span className="text-[11px] text-[#574843] dark:text-[#C7B8B0] hidden sm:inline">
              مرّر المؤشر لمعرفة تفاصيل الاختصار واضغط للانتقال الفوري
            </span>
          </div>

          <div className={`grid ${shortcutsGridCols} gap-3`}>
            {quickShortcuts.map((shortcut) => (
              <div key={shortcut.id} className="relative group">
                <button
                  type="button"
                  onClick={shortcut.onClick}
                  aria-label={`${shortcut.label}: ${shortcut.tooltipDesc}`}
                  className="clay-shortcut-tile w-full min-h-[104px] px-2.5 py-3.5 flex flex-col items-center justify-center gap-2 text-center cursor-pointer focus:outline-none"
                >
                  <div className="transition-transform duration-150 group-hover:scale-105">
                    {shortcut.icon}
                  </div>
                  <span className="text-xs font-semibold text-[#2C2422] dark:text-[#F5EDE4] leading-tight whitespace-nowrap">
                    {shortcut.label}
                  </span>
                </button>

                {/* Floating Dark Espresso Hover Tooltip */}
                <div
                  role="tooltip"
                  className="pointer-events-none hidden sm:block opacity-0 translate-y-1.5 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0 transition-all duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] absolute bottom-[calc(100%+10px)] left-1/2 -translate-x-1/2 z-30 w-52 px-3.5 py-2.5 rounded-xl bg-[#2A2429] text-[#FFF9F2] shadow-xl border border-[#D2A35A]/30 text-center"
                >
                  <div className="text-xs font-bold text-[#F3D7A4]">{shortcut.tooltipTitle}</div>
                  <div className="text-[11px] text-[#E7D8CE] mt-0.5 leading-snug">
                    {shortcut.tooltipDesc}
                  </div>
                  <span
                    aria-hidden="true"
                    className="absolute top-full left-1/2 -translate-x-1/2 -mt-px w-2.5 h-2.5 rotate-45 bg-[#2A2429] border-r border-b border-[#D2A35A]/30"
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Backup Reminder for Owner */}
      {backupOverdue && (
        <div className="clay-card-sm px-4 py-3.5 border border-amber-400/50 dark:border-amber-700/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-900 dark:text-amber-300">
            <HardDriveDownload className="w-4 h-4 shrink-0 text-[#B6833A]" />
            <span>
              تذكير أمني: لم يتم أخذ نسخة احتياطية مشفّرة لبيانات المكتب خلال الأيام السبعة الماضية.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('settings', { settingsTab: 'backup' })}
            className="text-xs font-bold text-[#9E4735] dark:text-[#DF8671] hover:underline whitespace-nowrap cursor-pointer"
          >
            أخذ نسخة احتياطية الآن
          </button>
        </div>
      )}

      {/* 4-Column Sculpted Marble Clay KPI Strip */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 ${user.role === 'accountant' ? 'lg:grid-cols-2' : 'lg:grid-cols-4'} gap-4`}>
        <div className="clay-card p-5 flex flex-col items-center text-center">
          <div className="w-11 h-11 rounded-full clay-seal-badge flex items-center justify-center mb-3">
            <Briefcase className="w-5 h-5" />
          </div>
          <div className="text-xs font-semibold text-[#574843] dark:text-[#C7B8B0]">القضايا النشطة</div>
          <div className="mt-1.5 text-3xl font-bold font-mono tabular-nums text-[#2C2422] dark:text-[#F5EDE4]">
            {metrics.activeCasesCount}
          </div>
          <div className="mt-1.5 text-[11px] text-[#574843] dark:text-[#C7B8B0]">
            موكلون نشطون: <span className="font-mono tabular-nums font-semibold">{metrics.activeClientsCount}</span>
          </div>
        </div>

        {user.role !== 'accountant' && (
          <div className="clay-card p-5 flex flex-col items-center text-center">
            <div className="w-11 h-11 rounded-full clay-bronze-badge flex items-center justify-center mb-3">
              <Calendar className="w-5 h-5" />
            </div>
            <div className="text-xs font-semibold text-[#574843] dark:text-[#C7B8B0]">جلسات الأسبوع القادم</div>
            <div className="mt-1.5 text-3xl font-bold font-mono tabular-nums text-[#2C2422] dark:text-[#F5EDE4]">
              {metrics.weekHearingsCount}
            </div>
            <div className="mt-1.5 text-[11px] text-[#574843] dark:text-[#C7B8B0]">
              إجمالي المجدولة: <span className="font-mono tabular-nums font-semibold">{metrics.totalScheduledHearingsCount}</span>
            </div>
          </div>
        )}

        {user.role !== 'accountant' && (
          <div className="clay-card p-5 flex flex-col items-center text-center">
            <div className="w-11 h-11 rounded-full clay-seal-badge flex items-center justify-center mb-3">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="text-xs font-semibold text-[#574843] dark:text-[#C7B8B0]">إجراءات ومواعيد حرجة</div>
            <div className="mt-1.5 text-3xl font-bold font-mono tabular-nums text-[#9E4735] dark:text-[#E5937F]">
              {metrics.criticalProceduresCount}
            </div>
            <div className="mt-1.5 text-[11px] text-[#574843] dark:text-[#C7B8B0]">
              مدد طعن أو مواعيد متأخرة
            </div>
          </div>
        )}

        <div className="clay-card p-5 flex flex-col items-center text-center">
          <div className="w-11 h-11 rounded-full clay-bronze-badge flex items-center justify-center mb-3">
            {showFinancialKpi ? <Banknote className="w-5 h-5" /> : <CheckSquare className="w-5 h-5" />}
          </div>
          <div className="text-xs font-semibold text-[#574843] dark:text-[#C7B8B0]">
            {showFinancialKpi ? 'الأتعاب المستحقة (JOD)' : 'المهام المفتوحة'}
          </div>
          <div className="mt-1.5 text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[#2C2422] dark:text-[#F5EDE4]">
            {showFinancialKpi ? formatJod(metrics.outstandingFees) : metrics.totalOpenTasksCount}
          </div>
          <div className="mt-1.5 text-[11px] text-[#574843] dark:text-[#C7B8B0]">
            {showFinancialKpi ? (
              <>
                المحصّل: <span className="font-mono tabular-nums font-semibold">{formatJod(metrics.totalPaid)}</span>
              </>
            ) : (
              'مهام قيد المتابعة والتنفيذ'
            )}
          </div>
        </div>
      </div>

      {/* Main Grid: Upcoming Hearings + Sculpted Clay Activity Bar Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Upcoming Hearings */}
        {user.role !== 'accountant' && (
          <section className="clay-card overflow-hidden">
            <div className="px-5 py-4 border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Scale className="w-4 h-4 text-[#9E4735] dark:text-[#DF8671]" />
                <h2 className="text-sm font-bold text-[#2C2422] dark:text-[#F5EDE4]">جدول الجلسات القادمة</h2>
              </div>
              <div className="flex items-center gap-2.5">
                {metrics.todayHearings.length > 0 && (
                  <button
                    type="button"
                    onClick={triggerIsolatedPrint}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-[#8E5C4A]/25 dark:border-[#EBD0C0]/20 text-[#2C2422] dark:text-[#F5EDE4] hover:bg-[#EFE4D8] dark:hover:bg-[#2F2731] cursor-pointer"
                    title="طباعة برنامج جلسات اليوم فقط"
                  >
                    <Printer className="w-3 h-3" />
                    طباعة جلسات اليوم ({metrics.todayHearings.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onNavigate('hearings')}
                  className="text-xs font-semibold text-[#9E4735] dark:text-[#DF8671] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  عرض التقويم <ArrowLeft className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
              {metrics.upcomingHearings.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#574843] dark:text-[#C7B8B0]">
                  لا توجد جلسات مجدولة قادمة حالياً.
                </div>
              ) : (
                metrics.upcomingHearings.map((h) => (
                  <div
                    key={h.id}
                    onClick={() => onOpenCase(h.caseId)}
                    className="px-5 py-3.5 hover:bg-[#EFE4D8]/55 dark:hover:bg-[#2F2731]/55 transition-colors cursor-pointer flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#2C2422] dark:text-[#F5EDE4] truncate">
                        {h.caseTitleSnapshot || h.purpose}
                      </div>
                      <div className="text-xs text-[#574843] dark:text-[#C7B8B0] mt-0.5 flex flex-wrap items-center gap-x-2">
                        <span className="font-mono">{h.caseNumberSnapshot || '—'}</span>
                        <span>·</span>
                        <span>{h.courtNameSnapshot || 'المحكمة'}</span>
                        <span>·</span>
                        <span>{h.purpose}</span>
                      </div>
                    </div>
                    <div className="text-left shrink-0">
                      <div className="text-xs tabular-nums font-semibold text-[#9E4735] dark:text-[#DF8671]">
                        {formatIsoDate(h.hearingDate, calendarMode)}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-[#574843] dark:text-[#C7B8B0]">
                        {h.hearingTime}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        )}

        {/* Sculpted Clay Monthly Cases & Hearings Overview */}
        <section className="clay-card p-5 flex flex-col justify-between space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#2C2422] dark:text-[#F5EDE4]">
                نظرة على النشاط الشهري (آخر 6 أشهر)
              </h2>
              <p className="text-[11px] text-[#574843] dark:text-[#C7B8B0] mt-0.5">
                توزيع القضايا المفتوحة والجلسات المجدولة فعلياً من سجلات المكتب
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-[#5E4E4A] dark:text-[#D9C7BE]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#9E4735]" />
                قضايا مفتوحة
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#C9984D]" />
                جلسات
              </span>
            </div>
          </div>

          <div className="clay-recessed rounded-2xl p-4 sm:p-5">
            <div className="h-44 flex items-end justify-between gap-3 sm:gap-5">
              {metrics.monthlyActivity.map((m) => {
                const caseH = m.casesCount > 0 ? Math.max(14, Math.round((m.casesCount / metrics.maxMonthlyCount) * 100)) : 6;
                const hearingH =
                  m.hearingsCount > 0 ? Math.max(14, Math.round((m.hearingsCount / metrics.maxMonthlyCount) * 100)) : 6;
                return (
                  <div key={m.ym} className="flex-1 h-full flex flex-col items-center justify-end gap-2 min-w-0">
                    <div className="w-full flex-1 flex items-end justify-center gap-1.5">
                      <div
                        title={`قضايا ${m.label}: ${m.casesCount}`}
                        style={{ height: `${caseH}%` }}
                        className="w-3 sm:w-4 rounded-t-full rounded-b-md bg-gradient-to-b from-[#B55B46] to-[#8E3B2B] shadow-sm transition-all"
                      />
                      <div
                        title={`جلسات ${m.label}: ${m.hearingsCount}`}
                        style={{ height: `${hearingH}%` }}
                        className="w-3 sm:w-4 rounded-t-full rounded-b-md bg-gradient-to-b from-[#D5A763] to-[#B6833A] shadow-sm transition-all"
                      />
                    </div>
                    <div className="text-[10px] sm:text-[11px] font-medium text-[#5E4E4A] dark:text-[#C5B3AA] truncate max-w-full">
                      {m.label}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Critical Statutory Procedures */}
        {user.role !== 'accountant' && (
          <section className="clay-card overflow-hidden">
            <div className="px-5 py-4 border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#2C2422] dark:text-[#F5EDE4]">الإجراءات والمدد القانونية</h2>
              <button
                type="button"
                onClick={() => onNavigate('procedures')}
                className="text-xs font-semibold text-[#9E4735] dark:text-[#DF8671] hover:underline flex items-center gap-1 cursor-pointer"
              >
                عرض الكل <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
              {metrics.urgentProcedures.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#574843] dark:text-[#C7B8B0]">
                  لا توجد إجراءات قانونية مفتوحة حالياً.
                </div>
              ) : (
                metrics.urgentProcedures.map((p) => {
                  const overdue = p.dueDate < today;
                  return (
                    <div
                      key={p.id}
                      onClick={() => onOpenCase(p.caseId)}
                      className="px-5 py-3.5 hover:bg-[#EFE4D8]/55 dark:hover:bg-[#2F2731]/55 transition-colors cursor-pointer flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#2C2422] dark:text-[#F5EDE4] truncate">
                          {p.title}
                        </div>
                        <div className="text-xs text-[#574843] dark:text-[#C7B8B0] mt-0.5 flex items-center gap-2">
                          <span>{PROCEDURE_TYPE_LABELS[p.procedureType]}</span>
                          <span>·</span>
                          <span className="font-mono">{p.caseNumberSnapshot || '—'}</span>
                        </div>
                      </div>
                      <div className="text-left shrink-0 space-y-0.5">
                        <div className="text-xs tabular-nums text-[#2C2422] dark:text-[#F5EDE4]">
                          {formatIsoDate(p.dueDate, calendarMode)}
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
        <section className="clay-card overflow-hidden">
          <div className="px-5 py-4 border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#2C2422] dark:text-[#F5EDE4]">المهام المفتوحة</h2>
            <button
              type="button"
              onClick={() => onNavigate('tasks')}
              className="text-xs font-semibold text-[#9E4735] dark:text-[#DF8671] hover:underline flex items-center gap-1 cursor-pointer"
            >
              إدارة المهام <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
            {metrics.openTasks.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#574843] dark:text-[#C7B8B0]">
                لا توجد مهام معلقة حالياً.
              </div>
            ) : (
              metrics.openTasks.map((t) => (
                <div key={t.id} className="px-5 py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[#2C2422] dark:text-[#F5EDE4] truncate">{t.title}</div>
                    <div className="text-xs text-[#574843] dark:text-[#C7B8B0] mt-0.5">
                      {t.assignedToName || 'عضو المكتب'} · أولوية: {TASK_PRIORITY_LABELS[t.priority]}
                    </div>
                  </div>
                  <div className="text-xs tabular-nums text-[#5E4E4A] dark:text-[#D9C7BE] shrink-0">
                    {formatIsoDate(t.dueDate, calendarMode)}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Recent Cases / Timeline */}
        <section className="clay-card overflow-hidden lg:col-span-2">
          <div className="px-5 py-4 border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#2C2422] dark:text-[#F5EDE4]">أحدث نشاطات القضايا</h2>
            <Clock className="w-4 h-4 text-[#9E4735] dark:text-[#DF8671]" />
          </div>
          <div className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
            {data.timeline.length === 0 ? (
              data.cases
                .filter((c) => !c.isDeleted)
                .slice(0, 5)
                .map((c) => (
                  <div
                    key={c.id}
                    onClick={() => onOpenCase(c.id)}
                    className="px-5 py-3 hover:bg-[#EFE4D8]/55 dark:hover:bg-[#2F2731]/55 cursor-pointer flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#2C2422] dark:text-[#F5EDE4] truncate">{c.title}</div>
                      <div className="text-xs text-[#574843] dark:text-[#C7B8B0] mt-0.5">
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
                    className="px-5 py-3 hover:bg-[#EFE4D8]/55 dark:hover:bg-[#2F2731]/55 cursor-pointer flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#2C2422] dark:text-[#F5EDE4] truncate">
                        {ev.summaryAr}
                      </div>
                      <div className="text-[11px] text-[#574843] dark:text-[#C7B8B0] mt-0.5">
                        {ev.actorName} · {formatTimestamp(ev.occurredAt, calendarMode)}
                      </div>
                    </div>
                  </div>
                ))
            )}
            {data.timeline.length === 0 && data.cases.filter((c) => !c.isDeleted).length === 0 && (
              <div className="p-6 text-center text-xs text-[#574843] dark:text-[#C7B8B0]">
                ابدأ بإضافة أول موكل وقضية لتظهر التحديثات هنا تلقائياً.
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Isolated Printable Today's Court Roll Sheet */}
      {user.role !== 'accountant' && metrics.todayHearings.length > 0 && (
        <div className="hidden print:block print-sheet-target p-6 bg-white text-slate-900 text-right" dir="rtl">
          <div className="border-b-2 border-slate-900 pb-3 mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold">برنامج جلسات المحاكم ليوم {formatIsoDate(today, calendarMode)}</h2>
              <p className="text-xs text-slate-600">
                {data.settings?.officeName || 'مكتب المحاماة'} · إجمالي جلسات اليوم: {metrics.todayHearings.length}
              </p>
            </div>
            <div className="text-xs tabular-nums text-slate-600">{formatIsoDate(today, calendarMode)}</div>
          </div>
          <table className="w-full text-right border-collapse text-xs">
            <thead>
              <tr className="border-b-2 border-slate-400 bg-slate-100">
                <th className="py-2 px-2">الساعة</th>
                <th className="py-2 px-2">رقم القضية</th>
                <th className="py-2 px-2">الموكل</th>
                <th className="py-2 px-2">المحكمة / القاعة</th>
                <th className="py-2 px-2">الغرض من الجلسة</th>
                <th className="py-2 px-2">ملاحظات المحكمة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-300">
              {metrics.todayHearings.map((h) => (
                <tr key={h.id}>
                  <td className="py-2 px-2 font-mono font-bold whitespace-nowrap">{h.hearingTime}</td>
                  <td className="py-2 px-2 font-mono font-semibold whitespace-nowrap">{h.caseNumberSnapshot || '—'}</td>
                  <td className="py-2 px-2">{h.clientNameSnapshot || '—'}</td>
                  <td className="py-2 px-2">
                    {h.courtNameSnapshot || '—'}
                    {h.hallOrJudge ? ` (${h.hallOrJudge})` : ''}
                  </td>
                  <td className="py-2 px-2">{h.purpose}</td>
                  <td className="py-2 px-2 text-slate-400">__________________</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
