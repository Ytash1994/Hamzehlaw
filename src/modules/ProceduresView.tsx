import React, { useMemo, useState } from 'react';
import { deleteField } from 'firebase/firestore';
import { Plus, CheckCircle2, Edit2, Trash2, Calculator, AlertCircle, MessageSquareText, CalendarPlus, MessageCircle } from 'lucide-react';
import type {
  LegalProcedure,
  ModuleNavigationOptions,
  OfficeDataBundle,
  ProcedureStatus,
  ProcedureType,
  UserProfile,
} from '../types/legal';
import {
  calculateJordanDeadline,
  formatIsoDate,
  JORDAN_STATUTORY_DEADLINES,
  PROCEDURE_STATUS_LABELS,
  PROCEDURE_TYPE_LABELS,
  todayIso,
} from '../lib/jordanCatalog';
import { useCalendarMode } from '../hooks/useCalendarMode';
import {
  buildProcedureReminderMessage,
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
} from '../lib/firestoreService';
import { canSoftDelete } from '../lib/permissions';
import { ConfirmActionModal, EmptyState, inputClass, labelClass, Modal, StatusLabel } from '../components/UiPrimitives';
import { FileAutofillPanel } from '../components/FileAutofillPanel';
import { parseProcedureAutofill } from '../lib/localDocParser';

interface ProceduresViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
  onRefresh: () => Promise<void>;
  onOpenCase: (caseId: string) => void;
  onOpenSmsParser?: () => void;
  navIntent?: ModuleNavigationOptions | null;
  navIntentNonce?: number;
}

export const ProceduresView: React.FC<ProceduresViewProps> = ({
  user,
  data,
  onRefresh,
  onOpenCase,
  onOpenSmsParser,
  navIntent,
  navIntentNonce = 0,
}) => {
  const [calendarMode] = useCalendarMode();
  const [filter, setFilter] = useState<'all' | 'open' | 'statutory' | 'completed'>('open');
  const lastHandledNonceRef = React.useRef(0);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProc, setEditingProc] = useState<LegalProcedure | null>(null);
  const [caseId, setCaseId] = useState('');
  const [procedureType, setProcedureType] = useState<ProcedureType>('memorandum');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [dueDate, setDueDate] = useState(todayIso());
  const [status, setStatus] = useState<ProcedureStatus>('pending');
  const [isStatutoryDeadline, setIsStatutoryDeadline] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<LegalProcedure | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Jordanian Statutory Deadlines Calculator state
  const [showCalc, setShowCalc] = useState(false);
  const [calcPresetId, setCalcPresetId] = useState(JORDAN_STATUTORY_DEADLINES[0].id);
  const [calcStartDate, setCalcStartDate] = useState(todayIso());

  React.useEffect(() => {
    if (!navIntentNonce || !navIntent || navIntentNonce === lastHandledNonceRef.current) return;
    lastHandledNonceRef.current = navIntentNonce;
    if (navIntent.proceduresFilter) {
      setFilter(navIntent.proceduresFilter);
    }
    if (navIntent.openCalculator) {
      setFormError(null);
      setActionError(null);
      setEditingProc(null);
      setCaseId(data.cases.find((c) => !c.isDeleted)?.id ?? '');
      setProcedureType('appeal_deadline');
      setTitle('');
      setDescription('');
      setDueDate(todayIso());
      setStatus('pending');
      setIsStatutoryDeadline(true);
      setCalcStartDate(todayIso());
      setShowCalc(true);
      setModalOpen(true);
    }
  }, [navIntentNonce, navIntent]);

  const activeCases = useMemo(() => data.cases.filter((c) => !c.isDeleted), [data.cases]);
  const today = todayIso();

  const selectedPreset = useMemo(
    () => JORDAN_STATUTORY_DEADLINES.find((p) => p.id === calcPresetId) ?? JORDAN_STATUTORY_DEADLINES[0],
    [calcPresetId]
  );

  const calcResult = useMemo(
    () => calculateJordanDeadline(calcStartDate, selectedPreset.days),
    [calcStartDate, selectedPreset]
  );

  const items = useMemo(
    () =>
      data.procedures
        .filter((p) => !p.isDeleted)
        .filter((p) => {
          if (filter === 'open') return !['completed', 'cancelled'].includes(p.status);
          if (filter === 'statutory') return p.isStatutoryDeadline && !['completed', 'cancelled'].includes(p.status);
          if (filter === 'completed') return p.status === 'completed';
          return true;
        })
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [data.procedures, filter]
  );

  const openNew = () => {
    setFormError(null);
    setActionError(null);
    setEditingProc(null);
    setCaseId(activeCases[0]?.id ?? '');
    setProcedureType('memorandum');
    setTitle('');
    setDescription('');
    setDueDate(todayIso());
    setStatus('pending');
    setIsStatutoryDeadline(false);
    setShowCalc(false);
    setCalcStartDate(todayIso());
    setModalOpen(true);
  };

  const openEdit = (p: LegalProcedure) => {
    setFormError(null);
    setActionError(null);
    setEditingProc(p);
    setCaseId(p.caseId);
    setProcedureType(p.procedureType);
    setTitle(p.title);
    setDescription(p.description ?? '');
    setDueDate(p.dueDate);
    setStatus(p.status);
    setIsStatutoryDeadline(p.isStatutoryDeadline);
    setShowCalc(false);
    setModalOpen(true);
  };

  const applyCalculatedDeadline = () => {
    if (!calcResult) return;
    setDueDate(calcResult.dueDateIso);
    setIsStatutoryDeadline(true);
    if (!title.trim()) {
      setTitle(selectedPreset.defaultTitleAr);
    }
    if (
      selectedPreset.id.includes('appeal') ||
      selectedPreset.id.includes('cassation') ||
      selectedPreset.id.includes('admin') ||
      selectedPreset.id.includes('objection')
    ) {
      setProcedureType('appeal_deadline');
    } else if (selectedPreset.id.includes('execution')) {
      setProcedureType('execution_action');
    } else {
      setProcedureType('memorandum');
    }
    if (!description.trim()) {
      setDescription(
        `${selectedPreset.basisAr}. تاريخ البدء (التفهيم/التبليغ): ${calcStartDate}${
          calcResult.shiftedForWeekend ? ` — تم ترحيل نهاية المدة تلقائياً من عطلة نهاية الأسبوع (${calcResult.rawDateIso}) إلى يوم ${calcResult.weekdayAr}.` : '.'
        }`
      );
    }
    setShowCalc(false);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const legalCase = activeCases.find((c) => c.id === caseId);
    if (!legalCase || !title.trim() || !dueDate) {
      setFormError('يُرجى اختيار القضية وإدخال عنوان الإجراء والموعد النهائي.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const isNew = !editingProc;
      const id = editingProc?.id ?? makeSafeId('prc');
      const finalStatus: ProcedureStatus = isNew ? 'pending' : status;
      await saveEntity(
        user,
        'procedures',
        id,
        {
          caseId: legalCase.id,
          caseNumberSnapshot: legalCase.caseNumber,
          assignedLawyerId: legalCase.assignedLawyerId,
          procedureType,
          title: cleanText(title, 200),
          description: cleanText(description, 2000),
          dueDate,
          isStatutoryDeadline,
          status: finalStatus,
          completedAt:
            finalStatus === 'completed'
              ? editingProc?.completedAt || new Date().toISOString()
              : editingProc
                ? deleteField()
                : undefined,
          isDeleted: editingProc?.isDeleted ?? false,
          createdBy: editingProc?.createdBy ?? user.uid,
        },
        isNew,
        isNew
          ? `إضافة إجراء قانوني للقضية ${legalCase.caseNumber}: ${title}`
          : `تعديل إجراء قانوني في القضية ${legalCase.caseNumber}: ${title}`
      );
      if (isNew) {
        await addTimelineEvent(
          user,
          legalCase.id,
          legalCase.assignedLawyerId,
          'procedure_added',
          `إضافة إجراء: ${title} — الموعد النهائي: ${dueDate}`,
          id
        );
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFormError(formatUserFriendlyError(err, 'تعذّر حفظ الإجراء القانوني. يُرجى المحاولة مجدداً.'));
    } finally {
      setSaving(false);
    }
  };

  const markCompleted = async (proc: LegalProcedure) => {
    setSaving(true);
    setActionError(null);
    try {
      await saveEntity(
        user,
        'procedures',
        proc.id,
        {
          status: 'completed',
          completedAt: new Date().toISOString(),
        },
        false,
        `إنجاز الإجراء القانوني: ${proc.title}`
      );
      await addTimelineEvent(
        user,
        proc.caseId,
        proc.assignedLawyerId,
        'procedure_completed',
        `تم إنجاز الإجراء: ${proc.title}`,
        proc.id
      );
      await onRefresh();
    } catch (err) {
      setActionError(formatUserFriendlyError(err, 'تعذّر تعليم الإجراء كمكتمل. يُرجى المحاولة مجدداً.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    setActionError(null);
    try {
      await softDeleteEntity(user, 'procedures', deleteTarget.id, deleteTarget.title);
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      setDeleteTarget(null);
      setActionError(formatUserFriendlyError(err, 'تعذّر نقل الإجراء إلى سلة المحذوفات.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {actionError && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {actionError}
          </span>
          <button type="button" onClick={() => setActionError(null)} className="underline cursor-pointer shrink-0">
            إغلاق
          </button>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex p-1 bg-slate-200/70 dark:bg-slate-900 rounded-lg border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 w-fit">
          {([
            ['open', 'قيد المتابعة'],
            ['statutory', 'المواعيد الحتمية'],
            ['completed', 'المكتملة'],
            ['all', 'الكل'],
          ] as const).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setFilter(k)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${filter === k ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'}`}
            >
              {label}
            </button>
          ))}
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
          <button
            type="button"
            onClick={openNew}
            disabled={activeCases.length === 0}
            title={activeCases.length === 0 ? 'يُرجى إضافة قضية أولاً لتسجيل إجراء قانوني مرتبط بها' : undefined}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium clay-btn-primary rounded-xl cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            إضافة إجراء قانوني
          </button>
        </div>
      </div>

      {items.length === 0 ? (
        <EmptyState
          title="لا توجد إجراءات قانونية ضمن هذا التصنيف"
          description="تابع التبليغات، اللوائح، تقديم البينات، ومدد الطعن الحتمية أمام المحاكم الأردنية."
        />
      ) : (
        <div className="clay-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 bg-[#EFE4D8]/65 dark:bg-[#1A161C]/75 text-xs text-[#574843] dark:text-[#C7B8B0]">
                  <th className="py-3 px-4 font-medium">الإجراء</th>
                  <th className="py-3 px-4 font-medium">النوع</th>
                  <th className="py-3 px-4 font-medium">القضية</th>
                  <th className="py-3 px-4 font-medium">الموعد النهائي</th>
                  <th className="py-3 px-4 font-medium">الحالة</th>
                  <th className="py-3 px-4 font-medium">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10 text-sm">
                {items.map((p) => {
                  const overdue = p.dueDate < today && p.status !== 'completed' && p.status !== 'cancelled';
                  return (
                    <tr key={p.id} className="hover:bg-[#EFE4D8]/50 dark:hover:bg-[#2F2731]/50">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">{p.title}</div>
                        {p.isStatutoryDeadline && <div className="text-[11px] font-semibold text-red-600">موعد قانوني حتمي</div>}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">{PROCEDURE_TYPE_LABELS[p.procedureType]}</td>
                      <td className="py-3 px-4">
                        <button type="button" onClick={() => onOpenCase(p.caseId)} className="font-mono text-xs text-[#9E4735] dark:text-[#DF8671] hover:underline cursor-pointer">
                          {p.caseNumberSnapshot || p.caseId}
                        </button>
                      </td>
                      <td className="py-3 px-4 text-xs tabular-nums">{formatIsoDate(p.dueDate, calendarMode)}</td>
                      <td className="py-3 px-4">
                        <StatusLabel
                          tone={p.status === 'completed' ? 'success' : overdue ? 'danger' : 'warning'}
                          text={overdue ? 'متأخر عن الموعد' : PROCEDURE_STATUS_LABELS[p.status]}
                        />
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5">
                          {p.status !== 'completed' && (
                            <button
                              type="button"
                              onClick={() => void markCompleted(p)}
                              disabled={saving}
                              className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer whitespace-nowrap"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              تم الإنجاز
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              downloadEventIcs({
                                title: `${p.isStatutoryDeadline ? 'مهلة حتمية: ' : 'إجراء: '}${p.title}`,
                                description: `${p.description || ''}${p.caseNumberSnapshot ? `\nقضية: ${p.caseNumberSnapshot}` : ''}`.trim(),
                                dateIso: p.dueDate,
                                timeHm: '09:00',
                                filenamePrefix: `إجراء-${p.caseNumberSnapshot || 'موعد'}`.replace(/[^\u0600-\u06FFa-zA-Z0-9_-]+/g, '-'),
                              })
                            }
                            className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-[#EFE4D8] dark:hover:bg-slate-800 cursor-pointer"
                            title="إضافة الموعد للتقويم (.ics)"
                            aria-label={`إضافة الإجراء ${p.title} للتقويم`}
                          >
                            <CalendarPlus className="w-3.5 h-3.5" />
                          </button>
                          <a
                            href={buildWhatsappReminderUrl({
                              message: buildProcedureReminderMessage({
                                officeName: data.settings?.officeName,
                                title: p.title,
                                caseNumber: p.caseNumberSnapshot,
                                dueDate: p.dueDate,
                                isStatutory: p.isStatutoryDeadline,
                              }),
                            })}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1.5 rounded-md text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                            title="مشاركة تذكير واتساب جاهز (مجاني)"
                            aria-label={`تذكير واتساب للإجراء ${p.title}`}
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </a>
                          <button
                            type="button"
                            onClick={() => openEdit(p)}
                            className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            title="تعديل الإجراء"
                            aria-label={`تعديل الإجراء ${p.title}`}
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          {canSoftDelete(user) && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(p)}
                              className="p-1.5 rounded-md text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                              title="نقل إلى سلة المحذوفات"
                              aria-label={`نقل الإجراء ${p.title} إلى سلة المحذوفات`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        closeDisabled={saving}
        title={editingProc ? 'تعديل الإجراء القانوني' : 'إضافة إجراء قانوني أو موعد حتمي'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {formError}
            </div>
          )}
          <FileAutofillPanel
            hint="اقرأ مذكرة تبليغ أو قرار حكم أو إجراء (PDF أو صور) لتعبئة القضية والعنوان والنوع والموعد تلقائياً."
            parseText={(text, primaryFileName) =>
              parseProcedureAutofill({ text, fileName: primaryFileName, cases: activeCases })
            }
            onApply={(approved) => {
              if (!editingProc && typeof approved.caseId === 'string') setCaseId(approved.caseId);
              if (typeof approved.title === 'string') setTitle(approved.title);
              if (typeof approved.procedureType === 'string') {
                setProcedureType(approved.procedureType as ProcedureType);
              }
              if (typeof approved.isStatutoryDeadline === 'boolean') {
                setIsStatutoryDeadline(approved.isStatutoryDeadline);
              }
              if (typeof approved.dueDate === 'string') setDueDate(approved.dueDate);
              if (typeof approved.description === 'string') {
                const incoming = approved.description;
                setDescription((prev) => (prev.trim() ? `${prev.trim()}\n\n${incoming}` : incoming).slice(0, 2000));
              }
            }}
          />
          {/* Jordanian Statutory Deadlines Calculator */}
          <div className="rounded-lg border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 bg-[#EFE4D8]/65 dark:bg-[#1A161C]/75 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[#9E4735] dark:text-[#DF8671]">
                <Calculator className="w-4 h-4" />
                حاسبة المدد القانونية الأردنية (مع ترحيل عطلة الجمعة والسبت)
              </div>
              <button
                type="button"
                onClick={() => setShowCalc((v) => !v)}
                className="text-xs font-medium text-[#9E4735] dark:text-[#DF8671] hover:underline cursor-pointer"
              >
                {showCalc ? 'إخفاء الحاسبة' : 'فتح الحاسبة'}
              </button>
            </div>
            {showCalc && (
              <div className="space-y-3 pt-2 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={labelClass}>نوع المدة القانونية</label>
                    <select value={calcPresetId} onChange={(e) => setCalcPresetId(e.target.value)} className={inputClass}>
                      {JORDAN_STATUTORY_DEADLINES.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.labelAr}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelClass}>تاريخ التفهيم أو التبليغ</label>
                    <input
                      type="date"
                      value={calcStartDate}
                      onChange={(e) => setCalcStartDate(e.target.value)}
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-400">{selectedPreset.basisAr}</div>
                {calcResult && (
                  <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                    <div className="text-xs space-y-0.5">
                      <div>
                        آخر يوم للمدة:{' '}
                        <strong className="tabular-nums text-[#9E4735] dark:text-[#DF8671]">
                          {formatIsoDate(calcResult.dueDateIso, calendarMode)}
                          {calendarMode === 'hijri' ? ` (${calcResult.dueDateIso})` : ''} ({calcResult.weekdayAr})
                        </strong>
                      </div>
                      {calcResult.shiftedForWeekend && (
                        <div className="text-[11px] text-amber-700 dark:text-amber-400">
                          تم ترحيل الموعد من عطلة نهاية الأسبوع ({formatIsoDate(calcResult.rawDateIso, calendarMode)}) إلى أول يوم عمل (الأحد).
                        </div>
                      )}
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        تذكير قانوني: الحساب يرحّل عطلة الجمعة والسبت فقط؛ يُرجى التحقق يدوياً من العطل الرسمية وأي تمديد أو تبليغ قضائي.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={applyCalculatedDeadline}
                      className="px-3 py-1.5 text-xs font-medium clay-btn-primary rounded-xl cursor-pointer"
                    >
                      تطبيق الموعد
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className={labelClass}>القضية *</label>
              <select
                required
                value={caseId}
                disabled={Boolean(editingProc)}
                onChange={(e) => setCaseId(e.target.value)}
                className={inputClass}
              >
                <option value="">اختر القضية...</option>
                {activeCases.map((c) => <option key={c.id} value={c.id}>{c.caseNumber} — {c.title}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>نوع الإجراء</label>
              <select value={procedureType} onChange={(e) => setProcedureType(e.target.value as ProcedureType)} className={inputClass}>
                {Object.entries(PROCEDURE_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div><label className={labelClass}>الموعد النهائي *</label><input type="date" required value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={`${inputClass} font-mono`} /></div>
            {editingProc && (
              <div className="sm:col-span-2">
                <label className={labelClass}>حالة الإجراء</label>
                <select value={status} onChange={(e) => setStatus(e.target.value as ProcedureStatus)} className={inputClass}>
                  {Object.entries(PROCEDURE_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
            )}
            <div className="sm:col-span-2"><label className={labelClass}>عنوان الإجراء *</label><input type="text" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} /></div>
            <div className="sm:col-span-2"><label className={labelClass}>تفاصيل إضافية</label><textarea rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} /></div>
            <label className="sm:col-span-2 flex items-center gap-2 text-xs cursor-pointer">
              <input type="checkbox" checked={isStatutoryDeadline} onChange={(e) => setIsStatutoryDeadline(e.target.checked)} />
              تحديد كموعد قانوني حتمي (يظهر في تنبيهات لوحة التحكم وجرس التنبيهات الحرجة)
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer">إلغاء</button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium clay-btn-primary rounded-lg cursor-pointer">
              {saving ? 'جارٍ الحفظ...' : editingProc ? 'حفظ التعديلات' : 'حفظ الإجراء'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmActionModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="نقل الإجراء إلى سلة المحذوفات"
        description={`سيتم نقل الإجراء «${deleteTarget?.title}» إلى سلة المحذوفات بصلاحية قابلة للاستعادة.`}
        confirmLabel="نقل إلى سلة المحذوفات"
        danger
        busy={saving}
      />
    </div>
  );
};
