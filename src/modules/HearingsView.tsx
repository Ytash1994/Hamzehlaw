import React, { useMemo, useState } from 'react';
import { Plus, ChevronRight, ChevronLeft, CheckCircle2, Trash2, MessageSquareText, CalendarPlus, MessageCircle, Printer, Zap } from 'lucide-react';
import type {
  Hearing,
  HearingStatus,
  ModuleNavigationOptions,
  OfficeDataBundle,
  UserProfile,
} from '../types/legal';
import {
  formatHijriDayShort,
  formatIsoDate,
  formatMonthHeading,
  HEARING_STATUS_LABELS,
  todayIso,
} from '../lib/jordanCatalog';
import { useCalendarMode } from '../hooks/useCalendarMode';
import { triggerIsolatedPrint } from '../lib/exportUtils';
import {
  buildHearingReminderMessage,
  buildWhatsappReminderUrl,
  downloadEventIcs,
} from '../lib/calendarAndWhatsapp';
import {
  addTimelineEvent,
  cleanText,
  formatUserFriendlyError,
  makeSafeId,
  saveEntity,
  softDeleteEntity,
  syncCaseNextHearingDate,
} from '../lib/firestoreService';
import { canSoftDelete } from '../lib/permissions';
import { ConfirmActionModal, EmptyState, inputClass, labelClass, Modal, StatusLabel } from '../components/UiPrimitives';
import { FileAutofillPanel } from '../components/FileAutofillPanel';
import { parseHearingAutofill } from '../lib/localDocParser';

interface HearingsViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
  onRefresh: () => Promise<void>;
  onOpenCase: (caseId: string) => void;
  onOpenSmsParser?: () => void;
  navIntent?: ModuleNavigationOptions | null;
  navIntentNonce?: number;
}

const WEEKDAYS_AR = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

export const HearingsView: React.FC<HearingsViewProps> = ({
  user,
  data,
  onRefresh,
  onOpenCase,
  onOpenSmsParser,
  navIntent,
  navIntentNonce = 0,
}) => {
  const [calendarMode] = useCalendarMode();
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [dateScope, setDateScope] = useState<'all' | 'today' | 'week'>('all');
  const [monthCursor, setMonthCursor] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });

  // Add / Minutes Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingHearing, setEditingHearing] = useState<Hearing | null>(null);
  const [caseId, setCaseId] = useState('');
  const [hearingDate, setHearingDate] = useState(todayIso());
  const [hearingTime, setHearingTime] = useState('09:30');
  const [hallOrJudge, setHallOrJudge] = useState('');
  const [purpose, setPurpose] = useState('');
  const [status, setStatus] = useState<HearingStatus>('scheduled');
  const [minutesSummary, setMinutesSummary] = useState('');
  const [scheduleNextDate, setScheduleNextDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Hearing | null>(null);

  // Quick Courtroom Update Modal (3 fields for fast mobile updates inside court)
  const [quickCourtHearing, setQuickCourtHearing] = useState<Hearing | null>(null);
  const [qcMinutes, setQcMinutes] = useState('');
  const [qcNextDate, setQcNextDate] = useState('');
  const [qcNextPurpose, setQcNextPurpose] = useState('متابعة الدعوى');
  const [qcSaving, setQcSaving] = useState(false);
  const [qcError, setQcError] = useState<string | null>(null);
  const [calendarDayModalDate, setCalendarDayModalDate] = useState<string | null>(null);

  const canManageHearings =
    user.role !== 'accountant' && !(user.role === 'secretary' && user.scope !== 'all_office');

  const activeCases = useMemo(() => data.cases.filter((c) => !c.isDeleted), [data.cases]);

  const statusFilteredHearings = useMemo(
    () =>
      data.hearings
        .filter((h) => !h.isDeleted)
        .filter((h) => (statusFilter === 'all' ? true : h.status === statusFilter))
        .sort((a, b) => `${a.hearingDate} ${a.hearingTime}`.localeCompare(`${b.hearingDate} ${b.hearingTime}`)),
    [data.hearings, statusFilter]
  );

  const hearings = useMemo(() => {
    if (dateScope === 'all') return statusFilteredHearings;
    const today = todayIso();
    const [ty, tm, td] = today.split('-').map(Number);
    const weekEnd = new Date(Date.UTC(ty || new Date().getUTCFullYear(), (tm || 1) - 1, (td || 1) + 7))
      .toISOString()
      .slice(0, 10);
    return statusFilteredHearings.filter((h) =>
      dateScope === 'today' ? h.hearingDate === today : h.hearingDate >= today && h.hearingDate <= weekEnd
    );
  }, [statusFilteredHearings, dateScope]);

  const openNew = () => {
    setEditingHearing(null);
    setCaseId(activeCases[0]?.id ?? '');
    setHearingDate(todayIso());
    setHearingTime('09:30');
    setHallOrJudge('');
    setPurpose('');
    setStatus('scheduled');
    setMinutesSummary('');
    setScheduleNextDate('');
    setFormError(null);
    setModalOpen(true);
  };

  const openNewRef = React.useRef(openNew);
  openNewRef.current = openNew;
  const lastHandledNonceRef = React.useRef(0);

  React.useEffect(() => {
    if (!navIntentNonce || !navIntent || navIntentNonce === lastHandledNonceRef.current) return;
    lastHandledNonceRef.current = navIntentNonce;
    if (navIntent.hearingsView) {
      setViewMode(navIntent.hearingsView);
    }
    if (navIntent.openCreate && user.role !== 'accountant') {
      openNewRef.current();
    }
  }, [navIntentNonce, navIntent, user.role]);

  const openEdit = (h: Hearing) => {
    setEditingHearing(h);
    setCaseId(h.caseId);
    setHearingDate(h.hearingDate);
    setHearingTime(h.hearingTime);
    setHallOrJudge(h.hallOrJudge ?? '');
    setPurpose(h.purpose);
    setStatus(h.status);
    setMinutesSummary(h.minutesSummary ?? '');
    setScheduleNextDate(h.nextHearingDate ?? '');
    setFormError(null);
    setModalOpen(true);
  };

  const openQuickCourtUpdate = (h: Hearing) => {
    setQuickCourtHearing(h);
    setQcMinutes(h.minutesSummary ?? '');
    setQcNextDate(h.nextHearingDate ?? '');
    setQcNextPurpose('متابعة الدعوى');
    setQcError(null);
  };

  const handleQuickCourtSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickCourtHearing) return;
    if (!qcMinutes.trim()) {
      setQcError('يُرجى كتابة ملخص سريع لما حصل في الجلسة.');
      return;
    }
    if (qcNextDate && qcNextDate <= quickCourtHearing.hearingDate) {
      setQcError('تاريخ الجلسة القادمة يجب أن يكون بعد تاريخ الجلسة الحالية.');
      return;
    }

    const linkedCase = activeCases.find((c) => c.id === quickCourtHearing.caseId);
    const nextStatus: HearingStatus = qcNextDate ? 'postponed' : 'attended';

    setQcSaving(true);
    setQcError(null);
    try {
      await saveEntity(
        user,
        'hearings',
        quickCourtHearing.id,
        {
          caseId: quickCourtHearing.caseId,
          caseNumberSnapshot: linkedCase?.caseNumber ?? quickCourtHearing.caseNumberSnapshot,
          caseTitleSnapshot: linkedCase?.title ?? quickCourtHearing.caseTitleSnapshot,
          clientNameSnapshot: linkedCase?.clientNameSnapshot ?? quickCourtHearing.clientNameSnapshot,
          courtNameSnapshot: linkedCase?.courtName ?? quickCourtHearing.courtNameSnapshot,
          assignedLawyerId: linkedCase?.assignedLawyerId ?? quickCourtHearing.assignedLawyerId,
          hearingDate: quickCourtHearing.hearingDate,
          hearingTime: quickCourtHearing.hearingTime,
          hallOrJudge: cleanText(quickCourtHearing.hallOrJudge ?? '', 120),
          purpose: cleanText(quickCourtHearing.purpose, 300),
          status: nextStatus,
          minutesSummary: cleanText(qcMinutes, 4000),
          nextHearingDate: cleanText(qcNextDate, 32),
          isDeleted: false,
          createdBy: quickCourtHearing.createdBy ?? user.uid,
        },
        false,
        `تحديث سريع من المحكمة لجلسة ${quickCourtHearing.hearingDate} (${linkedCase?.caseNumber || quickCourtHearing.caseNumberSnapshot || ''})`
      );

      await addTimelineEvent(
        user,
        quickCourtHearing.caseId,
        linkedCase?.assignedLawyerId ?? quickCourtHearing.assignedLawyerId,
        nextStatus === 'attended' ? 'hearing_completed' : 'hearing_added',
        `تحديث محضر جلسة ${quickCourtHearing.hearingDate}: ${cleanText(qcMinutes, 200)}`,
        quickCourtHearing.id
      );

      const alreadyHasNextHearing =
        Boolean(qcNextDate) &&
        data.hearings.some(
          (h) =>
            !h.isDeleted &&
            h.caseId === quickCourtHearing.caseId &&
            h.hearingDate === qcNextDate &&
            h.status === 'scheduled'
        );

      if (qcNextDate && qcNextDate > quickCourtHearing.hearingDate && !alreadyHasNextHearing) {
        const nextId = makeSafeId('hrg');
        const nextPurposeClean = cleanText(qcNextPurpose, 300) || 'متابعة الدعوى';
        await saveEntity(
          user,
          'hearings',
          nextId,
          {
            caseId: quickCourtHearing.caseId,
            caseNumberSnapshot: linkedCase?.caseNumber ?? quickCourtHearing.caseNumberSnapshot,
            caseTitleSnapshot: linkedCase?.title ?? quickCourtHearing.caseTitleSnapshot,
            clientNameSnapshot: linkedCase?.clientNameSnapshot ?? quickCourtHearing.clientNameSnapshot,
            courtNameSnapshot: linkedCase?.courtName ?? quickCourtHearing.courtNameSnapshot,
            assignedLawyerId: linkedCase?.assignedLawyerId ?? quickCourtHearing.assignedLawyerId,
            hearingDate: qcNextDate,
            hearingTime: quickCourtHearing.hearingTime,
            hallOrJudge: cleanText(quickCourtHearing.hallOrJudge ?? '', 120),
            purpose: nextPurposeClean,
            status: 'scheduled',
            minutesSummary: '',
            isDeleted: false,
            createdBy: user.uid,
          },
          true,
          `ترحيل تلقائي لجلسة قادمة بتاريخ ${qcNextDate}`
        );
        await syncCaseNextHearingDate(
          quickCourtHearing.caseId,
          qcNextDate,
          data.hearings.filter((h) => h.id !== quickCourtHearing.id)
        );
      } else {
        await syncCaseNextHearingDate(
          quickCourtHearing.caseId,
          qcNextDate && qcNextDate > quickCourtHearing.hearingDate ? qcNextDate : '',
          data.hearings.filter((h) => h.id !== quickCourtHearing.id)
        );
      }

      setQuickCourtHearing(null);
      await onRefresh();
    } catch (err) {
      setQcError(formatUserFriendlyError(err));
    } finally {
      setQcSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const legalCase = activeCases.find((c) => c.id === caseId);
    if (!legalCase || !purpose.trim() || !hearingDate || !hearingTime) {
      setFormError('يُرجى اختيار القضية وإدخال تاريخ الجلسة والساعة والغرض من الجلسة.');
      return;
    }
    if (status !== 'scheduled' && scheduleNextDate && scheduleNextDate <= hearingDate) {
      setFormError('تاريخ الجلسة القادمة المرحّلة يجب أن يكون بعد تاريخ الجلسة الحالية.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const isNew = !editingHearing;
      const id = editingHearing?.id ?? makeSafeId('hrg');
      await saveEntity(
        user,
        'hearings',
        id,
        {
          caseId: legalCase.id,
          caseNumberSnapshot: legalCase.caseNumber,
          caseTitleSnapshot: legalCase.title,
          clientNameSnapshot: legalCase.clientNameSnapshot,
          courtNameSnapshot: legalCase.courtName,
          assignedLawyerId: legalCase.assignedLawyerId,
          hearingDate,
          hearingTime,
          hallOrJudge: cleanText(hallOrJudge, 120),
          purpose: cleanText(purpose, 300),
          status,
          minutesSummary: cleanText(minutesSummary, 4000),
          nextHearingDate: cleanText(scheduleNextDate, 32),
          isDeleted: false,
          createdBy: editingHearing?.createdBy ?? user.uid,
        },
        isNew,
        isNew ? `جدولة جلسة بتاريخ ${hearingDate} للقضية ${legalCase.caseNumber}` : `تحديث محضر جلسة ${hearingDate} للقضية ${legalCase.caseNumber}`
      );

      await addTimelineEvent(
        user,
        legalCase.id,
        legalCase.assignedLawyerId,
        status === 'attended' ? 'hearing_completed' : 'hearing_added',
        `${status === 'attended' ? 'محضر جلسة' : 'جدولة جلسة'} بتاريخ ${hearingDate} — ${purpose}`,
        id
      );

      // Auto-create postponed follow-up hearing ONLY if date changed and no scheduled hearing already exists on that date
      const previousNextDate = editingHearing?.nextHearingDate ?? '';
      const alreadyHasNextHearing =
        Boolean(scheduleNextDate) &&
        data.hearings.some(
          (h) =>
            !h.isDeleted &&
            h.caseId === legalCase.id &&
            h.hearingDate === scheduleNextDate &&
            h.status === 'scheduled'
        );

      if (
        scheduleNextDate &&
        scheduleNextDate > hearingDate &&
        status !== 'scheduled' &&
        scheduleNextDate !== previousNextDate &&
        !alreadyHasNextHearing
      ) {
        const nextId = makeSafeId('hrg');
        await saveEntity(
          user,
          'hearings',
          nextId,
          {
            caseId: legalCase.id,
            caseNumberSnapshot: legalCase.caseNumber,
            caseTitleSnapshot: legalCase.title,
            clientNameSnapshot: legalCase.clientNameSnapshot,
            courtNameSnapshot: legalCase.courtName,
            assignedLawyerId: legalCase.assignedLawyerId,
            hearingDate: scheduleNextDate,
            hearingTime,
            hallOrJudge: cleanText(hallOrJudge, 120),
            purpose: `جلسة مؤجلة متابعةً لجلسة ${hearingDate}`,
            status: 'scheduled',
            minutesSummary: '',
            isDeleted: false,
            createdBy: user.uid,
          },
          true,
          `ترحيل تلقائي لجلسة قادمة بتاريخ ${scheduleNextDate} للقضية ${legalCase.caseNumber}`
        );
        await syncCaseNextHearingDate(
          legalCase.id,
          scheduleNextDate,
          data.hearings.filter((h) => h.id !== editingHearing?.id)
        );
      } else if (status === 'scheduled' && hearingDate >= todayIso()) {
        await syncCaseNextHearingDate(
          legalCase.id,
          hearingDate,
          data.hearings.filter((h) => h.id !== editingHearing?.id)
        );
      } else {
        await syncCaseNextHearingDate(
          legalCase.id,
          '',
          data.hearings.filter((h) => h.id !== editingHearing?.id)
        );
      }

      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFormError(formatUserFriendlyError(err, 'تعذّر حفظ بيانات الجلسة. يرجى المحاولة مجدداً.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteHearing = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    setActionError(null);
    try {
      await softDeleteEntity(
        user,
        'hearings',
        deleteTarget.id,
        `جلسة ${deleteTarget.hearingDate} (${deleteTarget.caseNumberSnapshot || ''})`
      );
      await syncCaseNextHearingDate(
        deleteTarget.caseId,
        '',
        data.hearings.filter((h) => h.id !== deleteTarget.id)
      );
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      setDeleteTarget(null);
      setActionError(formatUserFriendlyError(err, 'تعذّر نقل الجلسة إلى سلة المحذوفات.'));
    } finally {
      setSaving(false);
    }
  };

  // Calendar grid math
  const calendarDays = useMemo(() => {
    const first = new Date(monthCursor.year, monthCursor.month, 1);
    const startWeekday = first.getDay();
    const daysInMonth = new Date(monthCursor.year, monthCursor.month + 1, 0).getDate();
    const cells: Array<{ dateIso: string | null; dayNum?: number }> = [];
    for (let i = 0; i < startWeekday; i++) cells.push({ dateIso: null });
    for (let d = 1; d <= daysInMonth; d++) {
      const mStr = String(monthCursor.month + 1).padStart(2, '0');
      const dStr = String(d).padStart(2, '0');
      cells.push({ dateIso: `${monthCursor.year}-${mStr}-${dStr}`, dayNum: d });
    }
    return cells;
  }, [monthCursor]);

  const [printRollScope, setPrintRollScope] = useState<'today' | 'week'>('today');

  const todayDate = todayIso();
  const weekEndDate = useMemo(() => {
    const [ty, tm, td] = todayDate.split('-').map(Number);
    const dt = new Date(Date.UTC(ty || new Date().getUTCFullYear(), (tm || 1) - 1, (td || 1) + 7));
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
  }, [todayDate]);

  const scheduledRollHearings = useMemo(
    () =>
      data.hearings
        .filter((h) => !h.isDeleted && h.status === 'scheduled')
        .sort((a, b) => `${a.hearingDate} ${a.hearingTime}`.localeCompare(`${b.hearingDate} ${b.hearingTime}`)),
    [data.hearings]
  );

  const todayRollHearings = useMemo(
    () => scheduledRollHearings.filter((h) => h.hearingDate === todayDate),
    [scheduledRollHearings, todayDate]
  );

  const weekRollHearings = useMemo(
    () => scheduledRollHearings.filter((h) => h.hearingDate >= todayDate && h.hearingDate <= weekEndDate),
    [scheduledRollHearings, todayDate, weekEndDate]
  );

  const activePrintHearings = printRollScope === 'today' ? todayRollHearings : weekRollHearings;

  const handlePrintRoll = (scope: 'today' | 'week') => {
    setPrintRollScope(scope);
    window.setTimeout(() => {
      triggerIsolatedPrint();
    }, 60);
  };

  const handleShareRollWhatsapp = (scope: 'today' | 'week') => {
    const list = scope === 'today' ? todayRollHearings : weekRollHearings;
    const officeName = data.settings?.officeName || 'مكتب المحامي حمزه الشرعة';
    const header =
      scope === 'today'
        ? `📅 جدول جلسات اليوم (${formatIsoDate(todayDate, calendarMode)}) — ${officeName}`
        : `📅 جدول جلسات الأسبوع (${formatIsoDate(todayDate, calendarMode)} إلى ${formatIsoDate(weekEndDate, calendarMode)}) — ${officeName}`;
    if (list.length === 0) {
      setActionError(scope === 'today' ? 'لا توجد جلسات مجدولة لليوم لمشاركتها.' : 'لا توجد جلسات مجدولة خلال الأسبوع القادم.');
      return;
    }
    const lines = list.map(
      (h, idx) =>
        `${idx + 1}. ${formatIsoDate(h.hearingDate, calendarMode)} الساعة ${h.hearingTime} | ${h.courtNameSnapshot || 'المحكمة'}${h.hallOrJudge ? ` (${h.hallOrJudge})` : ''}\n   قضية: ${h.caseNumberSnapshot || '—'} — الموكل: ${h.clientNameSnapshot || '—'}\n   الغرض: ${h.purpose}`
    );
    const message = `${header}\n\n${lines.join('\n\n')}`;
    const url = buildWhatsappReminderUrl({ message });
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const monthTitle = formatMonthHeading(monthCursor.year, monthCursor.month, calendarMode);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="inline-flex p-1 bg-slate-200/70 dark:bg-slate-900 rounded-lg border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${viewMode === 'list' ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'}`}
            >
              عرض القائمة
            </button>
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${viewMode === 'calendar' ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'}`}
            >
              التقويم الشهري
            </button>
          </div>

          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`${inputClass} w-auto text-xs`}>
            <option value="all">جميع الحالات</option>
            {Object.entries(HEARING_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>

          {viewMode === 'list' && (
            <div className="inline-flex rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 bg-[#EFE4D8]/65 dark:bg-[#1A161C] p-0.5 text-xs">
              {(
                [
                  { id: 'all', label: 'الكل' },
                  { id: 'today', label: 'اليوم' },
                  { id: 'week', label: 'هذا الأسبوع' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDateScope(opt.id)}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                    dateScope === opt.id
                      ? 'bg-white dark:bg-slate-800 text-[#9E4735] dark:text-[#DF8671] shadow-sm font-semibold'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {user.role !== 'accountant' && onOpenSmsParser && (
            <button
              type="button"
              onClick={onOpenSmsParser}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold clay-btn-secondary rounded-xl cursor-pointer whitespace-nowrap"
            >
              <MessageSquareText className="w-3.5 h-3.5 text-[#9E4735] dark:text-[#D2A35A]" />
              استيراد من رسالة محكمة
            </button>
          )}
          {canManageHearings && (
            <button
              type="button"
              onClick={openNew}
              disabled={activeCases.length === 0}
              title={activeCases.length === 0 ? 'يُرجى إضافة قضية أولاً لجدولة جلسة' : undefined}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium clay-btn-primary rounded-xl cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              جدولة جلسة
            </button>
          )}
        </div>
      </div>

      {/* Daily / Weekly Court Roll Quick Print & WhatsApp Bar */}
      <div className="clay-card p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs font-semibold text-[#4A3B36] dark:text-[#E7D8CE]">
          جدول الجلسات السريع (للمحكمة / الفريق):
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100/80 dark:bg-slate-900/70 border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
            <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 ml-1">
              اليوم ({todayRollHearings.length})
            </span>
            <button
              type="button"
              onClick={() => handlePrintRoll('today')}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-lg bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 cursor-pointer"
              title="طباعة جدول جلسات اليوم"
            >
              <Printer className="w-3 h-3" /> طباعة
            </button>
            <button
              type="button"
              onClick={() => handleShareRollWhatsapp('today')}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
              title="مشاركة جدول اليوم عبر واتساب"
            >
              <MessageCircle className="w-3 h-3" /> واتساب
            </button>
          </div>

          <div className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100/80 dark:bg-slate-900/70 border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
            <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 ml-1">
              الأسبوع ({weekRollHearings.length})
            </span>
            <button
              type="button"
              onClick={() => handlePrintRoll('week')}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-lg bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 cursor-pointer"
              title="طباعة جدول جلسات الأسبوع"
            >
              <Printer className="w-3 h-3" /> طباعة
            </button>
            <button
              type="button"
              onClick={() => handleShareRollWhatsapp('week')}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
              title="مشاركة جدول الأسبوع عبر واتساب"
            >
              <MessageCircle className="w-3 h-3" /> واتساب
            </button>
          </div>
        </div>
      </div>

      {/* Isolated Printable Court Roll (visible only during print) */}
      <div className="hidden print:block print-sheet-target p-6 bg-white text-black" dir="rtl">
        <div className="border-b-2 border-slate-800 pb-3 mb-4 flex items-center justify-between">
          <div>
            <h1 className="text-lg font-bold">{data.settings?.officeName || 'مكتب المحامي حمزه الشرعة'}</h1>
            <p className="text-xs text-slate-600">
              {printRollScope === 'today'
                ? `جدول جلسات اليوم — ${formatIsoDate(todayDate, calendarMode)}`
                : `جدول جلسات الأسبوع — من ${formatIsoDate(todayDate, calendarMode)} إلى ${formatIsoDate(weekEndDate, calendarMode)}`}
            </p>
          </div>
          <div className="text-xs text-slate-600 text-left">
            <div>عدد الجلسات: {activePrintHearings.length}</div>
            <div>تاريخ الطباعة: {formatIsoDate(todayDate, calendarMode)}</div>
          </div>
        </div>
        {activePrintHearings.length === 0 ? (
          <p className="text-sm text-slate-600 py-8 text-center">لا توجد جلسات مجدولة ضمن هذه الفترة.</p>
        ) : (
          <table className="w-full text-xs border-collapse border border-slate-400">
            <thead>
              <tr className="bg-slate-100">
                <th className="border border-slate-400 p-2 text-right">#</th>
                <th className="border border-slate-400 p-2 text-right">التاريخ والوقت</th>
                <th className="border border-slate-400 p-2 text-right">المحكمة / القاعة</th>
                <th className="border border-slate-400 p-2 text-right">رقم القضية والموكل</th>
                <th className="border border-slate-400 p-2 text-right">الغرض من الجلسة</th>
              </tr>
            </thead>
            <tbody>
              {activePrintHearings.map((h, idx) => (
                <tr key={h.id}>
                  <td className="border border-slate-400 p-2">{idx + 1}</td>
                  <td className="border border-slate-400 p-2 tabular-nums whitespace-nowrap">
                    {formatIsoDate(h.hearingDate, calendarMode)} · {h.hearingTime}
                  </td>
                  <td className="border border-slate-400 p-2">
                    <div className="font-semibold">{h.courtNameSnapshot || '—'}</div>
                    {h.hallOrJudge && <div className="text-[11px] text-slate-600">{h.hallOrJudge}</div>}
                  </td>
                  <td className="border border-slate-400 p-2">
                    <div className="font-mono font-semibold">{h.caseNumberSnapshot || '—'}</div>
                    <div className="text-[11px]">{h.clientNameSnapshot || '—'}</div>
                  </td>
                  <td className="border border-slate-400 p-2">{h.purpose}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {actionError && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="underline cursor-pointer shrink-0"
          >
            إغلاق
          </button>
        </div>
      )}

      {viewMode === 'list' ? (
        hearings.length === 0 ? (
          <EmptyState
            title="لا توجد جلسات مسجّلة"
            description="جدول جلسات المحاكم مع المحضر والترحيل التلقائي للجلسة المؤجلة."
            actionLabel={canManageHearings && activeCases.length > 0 ? 'جدولة أول جلسة' : undefined}
            onAction={canManageHearings && activeCases.length > 0 ? openNew : undefined}
          />
        ) : (
          <div className="clay-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 bg-[#EFE4D8]/65 dark:bg-[#1A161C]/75 text-xs text-[#574843] dark:text-[#C7B8B0]">
                    <th className="py-3 px-4 font-medium">التاريخ والوقت</th>
                    <th className="py-3 px-4 font-medium">القضية</th>
                    <th className="py-3 px-4 font-medium">المحكمة</th>
                    <th className="py-3 px-4 font-medium">الغرض</th>
                    <th className="py-3 px-4 font-medium">الحالة</th>
                    <th className="py-3 px-4 font-medium">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10 text-sm">
                  {hearings.map((h) => (
                    <tr key={h.id} className="hover:bg-[#EFE4D8]/50 dark:hover:bg-[#2F2731]/50">
                      <td className="py-3 px-4 text-xs tabular-nums">
                        <div className="font-semibold text-slate-900 dark:text-white">{formatIsoDate(h.hearingDate, calendarMode)}</div>
                        <div className="text-[#574843] dark:text-[#C7B8B0] font-mono">{h.hearingTime}</div>
                      </td>
                      <td className="py-3 px-4">
                        <button type="button" onClick={() => onOpenCase(h.caseId)} className="text-right hover:underline cursor-pointer">
                          <div className="font-semibold text-slate-900 dark:text-white text-xs">{h.caseTitleSnapshot || 'ملف القضية'}</div>
                          <div className="text-[11px] font-mono text-[#574843] dark:text-[#C7B8B0]">{h.caseNumberSnapshot} · {h.clientNameSnapshot}</div>
                        </button>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">{h.courtNameSnapshot || '—'}</td>
                      <td className="py-3 px-4 text-xs">{h.purpose}</td>
                      <td className="py-3 px-4">
                        <StatusLabel
                          tone={h.status === 'attended' ? 'success' : h.status === 'postponed' ? 'warning' : h.status === 'cancelled' ? 'neutral' : 'info'}
                          text={HEARING_STATUS_LABELS[h.status]}
                        />
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {canManageHearings && h.status === 'scheduled' && (
                            <button
                              type="button"
                              onClick={() => openQuickCourtUpdate(h)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70 hover:bg-amber-100 dark:hover:bg-amber-900/50 cursor-pointer whitespace-nowrap"
                              title="تحديث سريع من داخل المحكمة (3 حقول)"
                            >
                              <Zap className="w-3 h-3" />
                              تحديث بالمحكمة
                            </button>
                          )}
                          {canManageHearings && (
                            <button
                              type="button"
                              onClick={() => openEdit(h)}
                              className="inline-flex items-center gap-1 text-xs text-[#9E4735] dark:text-[#DF8671] hover:underline cursor-pointer whitespace-nowrap"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              المحضر / التحديث
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              downloadEventIcs({
                                title: `جلسة: ${h.caseNumberSnapshot || ''} ${h.caseTitleSnapshot || ''}`.trim(),
                                description: `${h.purpose || ''}${h.hallOrJudge ? `\nالقاعة/القاضي: ${h.hallOrJudge}` : ''}`.trim(),
                                location: h.courtNameSnapshot || '',
                                dateIso: h.hearingDate,
                                timeHm: h.hearingTime,
                                filenamePrefix: `جلسة-${h.caseNumberSnapshot || 'قضية'}`.replace(/[^\u0600-\u06FFa-zA-Z0-9_-]+/g, '-'),
                              })
                            }
                            className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-[#EFE4D8] dark:hover:bg-slate-800 cursor-pointer"
                            title="إضافة للتقويم (.ics)"
                            aria-label="إضافة الجلسة للتقويم"
                          >
                            <CalendarPlus className="w-3.5 h-3.5" />
                          </button>
                          <a
                            href={(() => {
                              const linkedCase = data.cases.find((c) => c.id === h.caseId);
                              const client = linkedCase
                                ? data.clients.find((cl) => cl.id === linkedCase.clientId)
                                : undefined;
                              return buildWhatsappReminderUrl({
                                phone: client?.phone,
                                message: buildHearingReminderMessage({
                                  officeName: data.settings?.officeName,
                                  clientName: client?.fullName || h.clientNameSnapshot,
                                  caseNumber: h.caseNumberSnapshot,
                                  courtName: h.courtNameSnapshot,
                                  dateIso: h.hearingDate,
                                  time: h.hearingTime,
                                  purpose: h.purpose,
                                }),
                              });
                            })()}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1.5 rounded-md text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                            title="إرسال تذكير واتساب جاهز (مجاني)"
                            aria-label="إرسال تذكير الجلسة عبر واتساب"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </a>
                          {canSoftDelete(user) && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(h)}
                              className="p-1.5 rounded-md text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                              title="نقل إلى سلة المحذوفات"
                              aria-label="نقل الجلسة إلى سلة المحذوفات"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : (
        <div className="clay-card p-4 space-y-4">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() =>
                setMonthCursor((m) => (m.month === 0 ? { year: m.year - 1, month: 11 } : { ...m, month: m.month - 1 }))
              }
              className="p-2 rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 hover:bg-[#EFE4D8]/65 dark:hover:bg-[#2F2731]/75 cursor-pointer"
              aria-label="الشهر السابق"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <h3 className="text-sm font-bold">{monthTitle}</h3>
            <button
              type="button"
              onClick={() =>
                setMonthCursor((m) => (m.month === 11 ? { year: m.year + 1, month: 0 } : { ...m, month: m.month + 1 }))
              }
              className="p-2 rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 hover:bg-[#EFE4D8]/65 dark:hover:bg-[#2F2731]/75 cursor-pointer"
              aria-label="الشهر التالي"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-xs font-medium text-[#574843] dark:text-[#C7B8B0]">
            {WEEKDAYS_AR.map((d) => <div key={d} className="py-2">{d}</div>)}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {calendarDays.map((cell, idx) => {
              const dayHearings = cell.dateIso
                ? statusFilteredHearings.filter((h) => h.hearingDate === cell.dateIso)
                : [];
              const isToday = cell.dateIso === todayIso();
              return (
                <div
                  key={idx}
                  className={`min-h-[88px] p-1.5 rounded-lg border text-right ${
                    cell.dateIso
                      ? isToday
                        ? 'border-[#9E4735] bg-[#9E4735]/5 dark:bg-[#2E1E1D]/20'
                        : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30'
                      : 'border-transparent'
                  }`}
                >
                  {cell.dayNum && cell.dateIso && (
                    <div className="flex items-baseline justify-between gap-1 mb-1">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                        {calendarMode === 'hijri' ? formatHijriDayShort(cell.dateIso) : cell.dayNum}
                      </span>
                      {calendarMode === 'hijri' && (
                        <span className="text-[10px] font-mono text-[#574843] dark:text-[#C7B8B0] tabular-nums">
                          {cell.dayNum}
                        </span>
                      )}
                    </div>
                  )}
                  <div className="space-y-1">
                    {dayHearings.slice(0, 2).map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => (canManageHearings ? openEdit(h) : onOpenCase(h.caseId))}
                        className="w-full text-right text-[11px] px-1.5 py-0.5 rounded clay-btn-primary truncate block cursor-pointer"
                      >
                        {h.hearingTime} {h.caseNumberSnapshot}
                      </button>
                    ))}
                    {dayHearings.length > 2 && cell.dateIso && (
                      <button
                        type="button"
                        onClick={() => setCalendarDayModalDate(cell.dateIso)}
                        className="w-full text-right text-[10px] font-semibold text-[#9E4735] dark:text-[#DF8671] hover:underline cursor-pointer"
                      >
                        +{dayHearings.length - 2} أخرى (عرض الكل)
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <Modal
        open={Boolean(calendarDayModalDate)}
        onClose={() => setCalendarDayModalDate(null)}
        title={`جميع جلسات يوم ${calendarDayModalDate ? formatIsoDate(calendarDayModalDate, calendarMode) : ''}`}
        maxWidthClass="max-w-lg"
      >
        {calendarDayModalDate && (
          <div className="space-y-2.5">
            {statusFilteredHearings
              .filter((h) => h.hearingDate === calendarDayModalDate)
              .map((h) => (
                <div
                  key={h.id}
                  className="p-3 rounded-xl border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/12 bg-[#FAF5EF] dark:bg-[#1E1918] flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#2C2422] dark:text-[#F5EDE4]">
                      {h.hearingTime} — قضية {h.caseNumberSnapshot} ({h.clientNameSnapshot})
                    </div>
                    <div className="text-[11px] text-[#574843] dark:text-[#C7B8B0] truncate">
                      {h.courtNameSnapshot || '—'} · {h.purpose}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {canManageHearings && h.status === 'scheduled' && (
                      <button
                        type="button"
                        onClick={() => {
                          setCalendarDayModalDate(null);
                          openQuickCourtUpdate(h);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 cursor-pointer"
                      >
                        <Zap className="w-3 h-3" /> تحديث بالمحكمة
                      </button>
                    )}
                    {canManageHearings && (
                      <button
                        type="button"
                        onClick={() => {
                          setCalendarDayModalDate(null);
                          openEdit(h);
                        }}
                        className="px-2.5 py-1 text-[11px] font-semibold clay-btn-primary rounded-md cursor-pointer"
                      >
                        المحضر / التعديل
                      </button>
                    )}
                  </div>
                </div>
              ))}
          </div>
        )}
      </Modal>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        closeDisabled={saving}
        title={editingHearing ? 'تحديث الجلسة وتسجيل المحضر' : 'جدولة جلسة قضائية جديدة'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {formError}
            </div>
          )}
          {(() => {
            const selectedCase = activeCases.find((c) => c.id === caseId);
            if (!selectedCase || !hearingDate || status !== 'scheduled') return null;
            const conflicts = data.hearings.filter(
              (h) =>
                !h.isDeleted &&
                h.status === 'scheduled' &&
                h.id !== editingHearing?.id &&
                h.hearingDate === hearingDate &&
                h.assignedLawyerId === selectedCase.assignedLawyerId
            );
            if (conflicts.length === 0) return null;
            return (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                <div className="font-bold">
                  تنبيه تعارض مواعيد ({conflicts.length}) للمحامي المسؤول في نفس اليوم ({formatIsoDate(hearingDate, calendarMode)}):
                </div>
                {conflicts.slice(0, 3).map((c) => (
                  <div key={c.id} className="text-[11px]">
                    • الساعة <strong className="font-mono">{c.hearingTime}</strong> — قضية {c.caseNumberSnapshot} ({c.courtNameSnapshot || 'محكمة أخرى'})
                    {c.hearingTime === hearingTime ? ' — ⚠️ نفس الساعة بالضبط!' : ''}
                  </div>
                ))}
              </div>
            );
          })()}
          <FileAutofillPanel
            hint="اقرأ محضر جلسة أو مذكرة تبليغ (PDF أو صور) لتعبئة القضية والتاريخ والوقت والغرض والملخص تلقائياً."
            parseText={(text) => parseHearingAutofill({ text, cases: activeCases })}
            onApply={(approved) => {
              if (!editingHearing && typeof approved.caseId === 'string') setCaseId(approved.caseId);
              if (typeof approved.hearingDate === 'string') setHearingDate(approved.hearingDate);
              if (typeof approved.hearingTime === 'string') setHearingTime(approved.hearingTime);
              if (typeof approved.hallOrJudge === 'string') setHallOrJudge(approved.hallOrJudge);
              if (typeof approved.purpose === 'string') setPurpose(approved.purpose);
              if (typeof approved.minutesSummary === 'string') {
                const incoming = approved.minutesSummary;
                setMinutesSummary((prev) => (prev.trim() ? `${prev.trim()}\n\n${incoming}` : incoming).slice(0, 4000));
              }
            }}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className={labelClass}>القضية *</label>
              <select required value={caseId} disabled={Boolean(editingHearing)} onChange={(e) => setCaseId(e.target.value)} className={inputClass}>
                <option value="">اختر القضية...</option>
                {activeCases.map((c) => <option key={c.id} value={c.id}>{c.caseNumber} — {c.title}</option>)}
              </select>
            </div>
            <div><label className={labelClass}>تاريخ الجلسة *</label><input type="date" required value={hearingDate} onChange={(e) => setHearingDate(e.target.value)} className={`${inputClass} font-mono`} /></div>
            <div><label className={labelClass}>الساعة *</label><input type="time" required value={hearingTime} onChange={(e) => setHearingTime(e.target.value)} className={`${inputClass} font-mono`} /></div>
            <div><label className={labelClass}>القاعة / القاضي</label><input type="text" maxLength={120} value={hallOrJudge} onChange={(e) => setHallOrJudge(e.target.value)} className={inputClass} /></div>
            <div>
              <label className={labelClass}>حالة الجلسة</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as HearingStatus)} className={inputClass}>
                {Object.entries(HEARING_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2"><label className={labelClass}>الغرض من الجلسة *</label><input type="text" required maxLength={300} value={purpose} onChange={(e) => setPurpose(e.target.value)} className={inputClass} /></div>
            <div className="sm:col-span-2"><label className={labelClass}>محضر الجلسة / قرار المحكمة</label><textarea rows={3} maxLength={4000} value={minutesSummary} onChange={(e) => setMinutesSummary(e.target.value)} className={inputClass} /></div>
            {status !== 'scheduled' && (
              <div className="sm:col-span-2">
                <label className={labelClass}>ترحيل تلقائي لجلسة قادمة بتاريخ (اختياري)</label>
                <input
                  type="date"
                  min={hearingDate || undefined}
                  value={scheduleNextDate}
                  onChange={(e) => setScheduleNextDate(e.target.value)}
                  className={`${inputClass} font-mono`}
                />
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer">إلغاء</button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium clay-btn-primary rounded-lg cursor-pointer disabled:opacity-50">
              {saving ? 'جارٍ الحفظ...' : 'حفظ الجلسة'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(quickCourtHearing)}
        onClose={() => {
          if (!qcSaving) setQuickCourtHearing(null);
        }}
        closeDisabled={qcSaving}
        title="تحديث سريع من داخل المحكمة"
        maxWidthClass="max-w-md"
      >
        {quickCourtHearing && (
          <form onSubmit={handleQuickCourtSave} className="space-y-4">
            <div className="p-3 rounded-xl bg-[#F5EDE4]/70 dark:bg-[#1E1918] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-xs space-y-0.5">
              <div className="font-bold text-[#2C2422] dark:text-[#F5EDE4]">
                قضية {quickCourtHearing.caseNumberSnapshot} — {quickCourtHearing.caseTitleSnapshot || 'ملف القضية'}
              </div>
              <div className="text-[11px] text-[#574843] dark:text-[#C7B8B0]">
                {quickCourtHearing.courtNameSnapshot || 'المحكمة'} · جلسة {formatIsoDate(quickCourtHearing.hearingDate, calendarMode)} ({quickCourtHearing.hearingTime})
              </div>
            </div>

            {qcError && (
              <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {qcError}
              </div>
            )}

            <div>
              <label className={labelClass}>1. ماذا حصل في الجلسة؟ *</label>
              <textarea
                rows={3}
                required
                maxLength={4000}
                value={qcMinutes}
                onChange={(e) => setQcMinutes(e.target.value)}
                placeholder="مثال: تم تقديم البينة الخطية وتأجلت الجلسة لسماع شهود الدفاع..."
                className={inputClass}
              />
            </div>

            <div>
              <label className={labelClass}>2. تاريخ الجلسة القادمة (اتركه فارغاً إن لم تؤجّل)</label>
              <input
                type="date"
                min={quickCourtHearing.hearingDate || undefined}
                value={qcNextDate}
                onChange={(e) => setQcNextDate(e.target.value)}
                className={`${inputClass} font-mono`}
              />
            </div>

            {qcNextDate && (
              <div>
                <label className={labelClass}>3. الغرض من الجلسة القادمة</label>
                <input
                  type="text"
                  maxLength={300}
                  value={qcNextPurpose}
                  onChange={(e) => setQcNextPurpose(e.target.value)}
                  placeholder="متابعة الدعوى"
                  className={inputClass}
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                disabled={qcSaving}
                onClick={() => setQuickCourtHearing(null)}
                className="px-4 py-2 text-xs rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={qcSaving}
                className="px-4 py-2 text-xs font-semibold clay-btn-primary rounded-lg cursor-pointer disabled:opacity-50"
              >
                {qcSaving ? 'جارٍ الحفظ...' : qcNextDate ? 'حفظ وترحيل الجلسة القادمة' : 'حفظ كجلسة منتهية'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmActionModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteHearing}
        title="نقل الجلسة إلى سلة المحذوفات"
        description={`هل تريد نقل جلسة تاريخ ${formatIsoDate(deleteTarget?.hearingDate, calendarMode)} (${deleteTarget?.purpose}) إلى سلة المحذوفات؟ يمكن للمالك استعادتها لاحقاً.`}
        confirmLabel="نقل إلى سلة المحذوفات"
        danger
        busy={saving}
      />
    </div>
  );
};
