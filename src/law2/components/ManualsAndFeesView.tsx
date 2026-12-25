import { useMemo, useState } from 'react';
import { Calculator, CalendarPlus, CheckCircle2, ExternalLink, Search } from 'lucide-react';
import {
  JORDAN_STATUTORY_DEADLINES,
  calculateJordanDeadline,
  formatJod,
  normalizeArabic,
  todayIso,
} from '../../lib/jordanCatalog';
import {
  addTimelineEvent,
  cleanText,
  formatUserFriendlyError,
  makeSafeId,
  saveEntity,
} from '../../lib/firestoreService';
import { inputClass, labelClass } from '../../components/UiPrimitives';
import type { OfficeDataBundle, UserProfile } from '../../types/legal';
import {
  APPEAL_TRACK_LABELS,
  MOJ_OFFICIAL_SOURCES,
  MOJ_SERVICE_TRACK_META,
  estimateMojCourtFee,
} from '../mojCatalog';
import type { AppealTrackType, MojServiceTrack } from '../types';

interface ManualsAndFeesViewProps {
  onStartFiling: (track: MojServiceTrack) => void;
  officeUser?: UserProfile | null;
  officeData?: OfficeDataBundle | null;
  onOfficeDataMutated?: () => Promise<void>;
}

export function ManualsAndFeesView({
  onStartFiling,
  officeUser,
  officeData,
  onOfficeDataMutated,
}: ManualsAndFeesViewProps) {
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(MOJ_OFFICIAL_SOURCES[0].id);

  // Interactive fee estimator state
  const [calcTrack, setCalcTrack] = useState<MojServiceTrack>('civil_lawsuit');
  const [calcAmount, setCalcAmount] = useState('15000');
  const [calcAppealTrack, setCalcAppealTrack] = useState<AppealTrackType>('civil_appeal');

  // Interactive deadline estimator state
  const [deadlinePresetId, setDeadlinePresetId] = useState(JORDAN_STATUTORY_DEADLINES[0].id);
  const [deadlineStart, setDeadlineStart] = useState(todayIso());
  const [targetCaseId, setTargetCaseId] = useState('');
  const [savingDeadline, setSavingDeadline] = useState(false);
  const [saveDeadlineMsg, setSaveDeadlineMsg] = useState<string | null>(null);
  const [saveDeadlineErr, setSaveDeadlineErr] = useState<string | null>(null);

  const activeCases = useMemo(
    () => (officeData?.cases ?? []).filter((c) => !c.isDeleted),
    [officeData?.cases]
  );

  const canSaveDeadline = Boolean(
    officeUser &&
      officeUser.role !== 'accountant' &&
      !(officeUser.role === 'secretary' && officeUser.scope !== 'all_office') &&
      activeCases.length > 0
  );

  const filteredSources = MOJ_OFFICIAL_SOURCES.filter((src) => {
    const q = normalizeArabic(query);
    if (!q) return true;
    return (
      normalizeArabic(src.title).includes(q) ||
      normalizeArabic(src.summary).includes(q) ||
      src.keywords.some((kw) => normalizeArabic(kw).includes(q))
    );
  });

  const feeResult = estimateMojCourtFee(calcTrack, Number(calcAmount) || 0, calcAppealTrack);
  const activePreset =
    JORDAN_STATUTORY_DEADLINES.find((p) => p.id === deadlinePresetId) ??
    JORDAN_STATUTORY_DEADLINES[0];
  const calculatedDeadline = calculateJordanDeadline(deadlineStart, activePreset.days);

  const handleSaveDeadlineToCase = async () => {
    if (!officeUser || !calculatedDeadline) return;
    const selectedCase = activeCases.find((c) => c.id === targetCaseId);
    if (!selectedCase) {
      setSaveDeadlineErr('يُرجى اختيار القضية أولاً لحفظ الموعد الحتمي عليها.');
      return;
    }
    setSavingDeadline(true);
    setSaveDeadlineErr(null);
    setSaveDeadlineMsg(null);
    try {
      const id = makeSafeId('prc');
      const title = cleanText(activePreset.labelAr, 200);
      await saveEntity(
        officeUser,
        'procedures',
        id,
        {
          caseId: selectedCase.id,
          caseNumberSnapshot: selectedCase.caseNumber,
          caseTitleSnapshot: selectedCase.title,
          assignedLawyerId: selectedCase.assignedLawyerId,
          procedureType: 'appeal_submission',
          title,
          description: cleanText(
            `${activePreset.basisAr} (تاريخ البدء/التبليغ: ${deadlineStart} — المدة: ${activePreset.days} يوماً)`,
            2000
          ),
          dueDate: calculatedDeadline.dueDateIso,
          isStatutoryDeadline: true,
          status: 'pending',
          isDeleted: false,
          createdBy: officeUser.uid,
        },
        true,
        `حفظ موعد قانوني حتمي (${title}) بتاريخ ${calculatedDeadline.dueDateIso} للقضية ${selectedCase.caseNumber}`
      );
      await addTimelineEvent(
        officeUser,
        selectedCase.id,
        selectedCase.assignedLawyerId,
        'procedure_added',
        `إضافة موعد قانوني حتمي: ${title} (ينتهي بتاريخ ${calculatedDeadline.dueDateIso})`,
        id
      );
      setSaveDeadlineMsg(
        `تم حفظ الموعد الحتمي (${calculatedDeadline.dueDateIso}) على القضية ${selectedCase.caseNumber} بنجاح، وسيتم تنبيهك تلقائياً قبل 7 و3 أيام.`
      );
      if (onOfficeDataMutated) {
        await onOfficeDataMutated();
      }
    } catch (err) {
      setSaveDeadlineErr(formatUserFriendlyError(err, 'تعذّر حفظ الموعد القانوني على القضية.'));
    } finally {
      setSavingDeadline(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Section Header */}
      <div className="pb-4 border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
        <h2 className="text-lg font-bold text-[#2C2422] dark:text-[#F5EDE4]">
          حاسبة الرسوم والمدد والأدلة الإرشادية الرسمية (10 مراجع)
        </h2>
        <p className="text-xs text-[#6E5F5A] dark:text-[#B6A69E] mt-1">
          مرجع متكامل لجميع المراجع العشرة الرسمية لوزارة العدل الأردنية، شروط تقديم الخدمات، الوثائق المطلوبة، الإجراءات، الرسوم، والمدد الزمنية.
        </p>
      </div>

      {/* Interactive Calculators Strip (Fees + Statutory Deadlines) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Fee Estimator */}
        <div className="clay-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#2C2422] dark:text-[#F5EDE4]">
              حاسبة الرسوم الاسترشادية لمحاكم الأردن
            </h3>
            <Calculator className="w-4 h-4 text-[#9E4735] dark:text-[#D2A35A]" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>نوع الخدمة القضائية</label>
              <select
                value={calcTrack}
                onChange={(e) => setCalcTrack(e.target.value as MojServiceTrack)}
                className={`${inputClass} text-xs`}
              >
                {(Object.keys(MOJ_SERVICE_TRACK_META) as MojServiceTrack[]).map((k) => (
                  <option key={k} value={k}>
                    {MOJ_SERVICE_TRACK_META[k].title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>قيمة الدعوى / السند (د.أ)</label>
              <input
                type="number"
                min="0"
                step="0.001"
                value={calcAmount}
                onChange={(e) => setCalcAmount(e.target.value)}
                className={`${inputClass} text-xs font-mono tabular-nums`}
              />
            </div>
            {calcTrack === 'appeal_filing' && (
              <div className="sm:col-span-2">
                <label className={labelClass}>مسار الاستئناف</label>
                <select
                  value={calcAppealTrack}
                  onChange={(e) => setCalcAppealTrack(e.target.value as AppealTrackType)}
                  className={`${inputClass} text-xs`}
                >
                  {(Object.keys(APPEAL_TRACK_LABELS) as AppealTrackType[]).map((k) => (
                    <option key={k} value={k}>
                      {APPEAL_TRACK_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-3 gap-3 pt-3 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
            <div>
              <p className="text-[11px] text-[#6E5F5A] dark:text-[#B6A69E]">الرسم الأساسي</p>
              <p className="text-sm font-mono font-bold tabular-nums text-[#2C2422] dark:text-[#F5EDE4] mt-0.5">
                {formatJod(feeResult.baseFeeJod)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#6E5F5A] dark:text-[#B6A69E]">تباليغ وطوابع</p>
              <p className="text-sm font-mono font-bold tabular-nums text-[#2C2422] dark:text-[#F5EDE4] mt-0.5">
                {formatJod(feeResult.notificationAndStampsJod)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#6E5F5A] dark:text-[#B6A69E]">الإجمالي التقديري</p>
              <p className="text-sm font-mono font-bold tabular-nums text-[#9E4735] dark:text-[#E2B976] mt-0.5">
                {formatJod(feeResult.totalEstimatedJod)}
              </p>
            </div>
          </div>
          <p className="text-[11px] text-[#6E5F5A] dark:text-[#B6A69E] leading-relaxed">
            {feeResult.formulaNote} الرسم النهائي الملزم يصدر حصراً عن قلم المحكمة عبر نظام eFAWATEERcom.
          </p>
        </div>

        {/* Statutory Deadline Calculator */}
        <div className="clay-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#2C2422] dark:text-[#F5EDE4]">
              حاسبة المدد والمواعيد الحتمية (القانون الأردني)
            </h3>
            <span className="text-[11px] font-medium text-[#B6833A] dark:text-[#E2B976]">
              ترحيل الجمعة والسبت تلقائياً
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>نوع المهلة الإجرائية</label>
              <select
                value={deadlinePresetId}
                onChange={(e) => setDeadlinePresetId(e.target.value)}
                className={`${inputClass} text-xs`}
              >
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
                value={deadlineStart}
                onChange={(e) => setDeadlineStart(e.target.value)}
                className={`${inputClass} text-xs font-mono tabular-nums`}
              />
            </div>
          </div>

          {calculatedDeadline && (
            <div className="pt-3 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 space-y-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-xs text-[#6E5F5A] dark:text-[#B6A69E]">
                  آخر موعد لتقديم الإجراء:
                </span>
                <span className="text-base font-mono font-bold tabular-nums text-[#9E4735] dark:text-[#E2B976]">
                  {calculatedDeadline.dueDateIso} ({calculatedDeadline.weekdayAr})
                </span>
              </div>
              <p className="text-[11px] text-[#6E5F5A] dark:text-[#B6A69E] leading-relaxed">
                {activePreset.basisAr}.
                {calculatedDeadline.shiftedForWeekend
                  ? ' (تم ترحيل التاريخ ليوم الأحد لأن نهاية المدة صادفت عطلة نهاية الأسبوع).'
                  : ''}
              </p>
              <p className="text-[11px] text-amber-800 dark:text-amber-300 leading-relaxed">
                تنبيه قانوني: تُرحَّل عطلة الجمعة والسبت تلقائياً فقط، ولا تشمل الحاسبة العطل والأعياد الرسمية الأردنية؛ يُرجى التحقق من تقويم المحكمة دائماً.
              </p>

              {canSaveDeadline && (
                <div className="pt-2.5 mt-2 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 space-y-2">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <select
                      value={targetCaseId}
                      onChange={(e) => {
                        setTargetCaseId(e.target.value);
                        setSaveDeadlineErr(null);
                        setSaveDeadlineMsg(null);
                      }}
                      className={`${inputClass} text-xs flex-1`}
                    >
                      <option value="">اختر قضية لحفظ هذا الموعد الحتمي عليها...</option>
                      {activeCases.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.caseNumber} — {c.title}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!targetCaseId || savingDeadline}
                      onClick={() => void handleSaveDeadlineToCase()}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold clay-btn-primary rounded-xl cursor-pointer disabled:opacity-45 whitespace-nowrap"
                    >
                      <CalendarPlus className="w-3.5 h-3.5" />
                      {savingDeadline ? 'جارٍ الحفظ...' : 'حفظ كموعد حتمي في القضية'}
                    </button>
                  </div>
                  {saveDeadlineErr && (
                    <div className="text-[11px] text-red-700 dark:text-red-300">{saveDeadlineErr}</div>
                  )}
                  {saveDeadlineMsg && (
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>{saveDeadlineMsg}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* All 10 Official MOJ Sources & Court Services Matrix */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="text-base font-bold text-[#2C2422] dark:text-[#F5EDE4]">
            الدليل الكامل لمصادر وخدمات وزارة العدل الأردنية (10 مراجع رسمية)
          </h3>
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-[#8A7770] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث بالكلمات المفتاحية (كف الطلب، ترسيم، شيكات...)"
              className={`${inputClass} pr-10 text-xs`}
            />
          </div>
        </div>

        <div className="clay-card divide-y divide-[#8E5C4A]/12 dark:divide-[#EBD0C0]/10 overflow-hidden">
          {filteredSources.length === 0 && (
            <div className="p-8 text-center text-xs text-[#6E5F5A] dark:text-[#B6A69E]">
              لا توجد مراجع مطابقة لعبارة البحث «{query}». جرّب كلمات مفتاحية أخرى أو امسح البحث لعرض جميع المراجع العشرة.
            </div>
          )}
          {filteredSources.map((src) => {
            const isExpanded = expandedId === src.id;
            const canLaunchFiling =
              src.linkedTrack && src.linkedTrack !== 'inquiry' && src.linkedTrack !== 'matrix';

            return (
              <div key={src.id} className="p-5">
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : src.id)}
                      className="text-right text-sm font-bold text-[#2C2422] dark:text-[#F5EDE4] hover:text-[#9E4735] dark:hover:text-[#E2B976] transition-colors cursor-pointer"
                    >
                      {String(src.index).padStart(2, '0')}. {src.title}
                    </button>
                    <p className="text-xs text-[#5E4E4A] dark:text-[#C5B3AA] leading-relaxed">
                      {src.summary}
                    </p>
                    <p className="text-[11px] text-[#7D6B65] dark:text-[#A9958C]">
                      {src.keywords.join(' · ')}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {canLaunchFiling && (
                      <button
                        type="button"
                        onClick={() => onStartFiling(src.linkedTrack as MojServiceTrack)}
                        className="px-3.5 py-1.5 text-xs font-semibold clay-btn-primary rounded-xl whitespace-nowrap cursor-pointer"
                      >
                        تجهيز طلب
                      </button>
                    )}
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium clay-btn-secondary rounded-xl whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-[#9E4735] dark:text-[#D2A35A]" />
                      المصدر الرسمي
                    </a>
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : src.id)}
                      className="px-2.5 py-1.5 text-xs font-semibold text-[#9E4735] dark:text-[#E2B976] hover:underline whitespace-nowrap cursor-pointer"
                    >
                      {isExpanded ? 'إخفاء التفاصيل' : 'الشروط والرسوم'}
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="mt-4 pt-4 border-t border-[#8E5C4A]/12 dark:border-[#EBD0C0]/10 grid grid-cols-1 md:grid-cols-3 gap-5 text-xs">
                    <div className="space-y-1.5">
                      <h4 className="font-bold text-[#2C2422] dark:text-[#F5EDE4]">
                        شروط تقديم الخدمة والوثائق المطلوبة
                      </h4>
                      <ul className="space-y-1 text-[#5E4E4A] dark:text-[#C5B3AA] list-disc pr-4">
                        {src.conditions.map((c, idx) => (
                          <li key={idx}>{c}</li>
                        ))}
                      </ul>
                      <p className="text-[#6E5F5A] dark:text-[#B6A69E] pt-1">
                        <span className="font-semibold text-[#2C2422] dark:text-[#F5EDE4]">
                          الوثائق:{' '}
                        </span>
                        {src.requiredDocs.join(' — ')}
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <h4 className="font-bold text-[#2C2422] dark:text-[#F5EDE4]">
                        خطوات الإجراء الإلكتروني
                      </h4>
                      <ol className="space-y-1 text-[#5E4E4A] dark:text-[#C5B3AA] list-decimal pr-4">
                        {src.steps.map((s, idx) => (
                          <li key={idx}>{s}</li>
                        ))}
                      </ol>
                    </div>

                    <div className="space-y-2">
                      <div>
                        <h4 className="font-bold text-[#2C2422] dark:text-[#F5EDE4]">الرسوم</h4>
                        <p className="text-[#5E4E4A] dark:text-[#C5B3AA] mt-0.5 leading-relaxed">
                          {src.feesNote}
                        </p>
                      </div>
                      <div>
                        <h4 className="font-bold text-[#2C2422] dark:text-[#F5EDE4]">
                          المدة الزمنية المعيارية
                        </h4>
                        <p className="text-[#5E4E4A] dark:text-[#C5B3AA] mt-0.5 leading-relaxed">
                          {src.timeframeNote}
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
