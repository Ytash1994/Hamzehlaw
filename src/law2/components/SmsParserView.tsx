import { useMemo, useState } from 'react';
import {
  CalendarPlus,
  CheckCircle2,
  ExternalLink,
  FilePenLine,
  Save,
  Sparkles,
} from 'lucide-react';
import { formatJod, todayIso } from '../../lib/jordanCatalog';
import {
  addTimelineEvent,
  makeSafeId,
  saveEntity,
  syncCaseNextHearingDate,
} from '../../lib/firestoreService';
import { inputClass, labelClass } from '../../components/UiPrimitives';
import type { Hearing, LegalProcedure, OfficeDataBundle, UserProfile } from '../../types/legal';
import type { Law2DraftInput } from '../docGenerator';
import {
  MOJ_SMS_EXAMPLES,
  downloadCalendarIcs,
  parseMojMessageText,
} from '../smsParser';

interface SmsParserViewProps {
  officeUser: UserProfile | null;
  officeData: OfficeDataBundle | null;
  onOfficeDataMutated?: () => Promise<void>;
  onSendToStudio: (preload: Partial<Law2DraftInput>) => void;
}

export function SmsParserView({
  officeUser,
  officeData,
  onOfficeDataMutated,
  onSendToStudio,
}: SmsParserViewProps) {
  const [rawText, setRawText] = useState(MOJ_SMS_EXAMPLES[0].text);
  const [selectedCaseId, setSelectedCaseId] = useState('');
  const [savingToOffice, setSavingToOffice] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const parsed = useMemo(() => parseMojMessageText(rawText), [rawText]);
  const activeCases = useMemo(
    () => (officeData?.cases ?? []).filter((c) => !c.isDeleted),
    [officeData]
  );

  // Auto-match case in user's office by case number if found
  const matchedOfficeCase = useMemo(() => {
    if (selectedCaseId) {
      return activeCases.find((c) => c.id === selectedCaseId) ?? null;
    }
    if (!parsed.caseNumber) return null;
    const targetNum = parsed.caseNumber.trim();
    const targetYear = parsed.caseYear?.trim();
    return (
      activeCases.find((c) => {
        const normalized = c.caseNumber.trim();
        if (targetYear && (normalized === `${targetNum}/${targetYear}` || normalized === `${targetYear}/${targetNum}`)) {
          return true;
        }
        const parts = normalized.split(/[/\\-]/).map((p) => p.trim());
        if (parts.length >= 2) {
          const matchesNum = parts[0] === targetNum || parts[1] === targetNum;
          const matchesYear = !targetYear || parts.includes(targetYear);
          return matchesNum && matchesYear;
        }
        return normalized === targetNum;
      }) ?? null
    );
  }, [activeCases, parsed.caseNumber, parsed.caseYear, selectedCaseId]);

  const effectiveTargetDate =
    parsed.eventKind === 'hearing'
      ? parsed.extractedDate || todayIso()
      : parsed.calculatedDeadlineDate || parsed.extractedDate || todayIso();

  const handleDownloadIcs = () => {
    downloadCalendarIcs({
      title: parsed.summaryTitle,
      dateIso: effectiveTargetDate,
      timeHm: parsed.extractedTime || '09:30',
      location: parsed.courtName || 'المحاكم الأردنية',
      description: `${parsed.rawText}${
        parsed.efawateercomRef ? `\nمرجع eFAWATEERcom: ${parsed.efawateercomRef}` : ''
      }`,
    });
  };

  const handleSaveToOfficeFirestore = async () => {
    if (!officeUser || !matchedOfficeCase) {
      setSaveError('اختر قضية من مكتبك (وتأكد من تسجيل دخولك) لحفظ الموعد في قاعدة البيانات.');
      return;
    }
    setSavingToOffice(true);
    setSaveMessage(null);
    setSaveError(null);

    try {
      if (parsed.eventKind === 'hearing') {
        const id = makeSafeId('hrg');
        const payload: Omit<Hearing, 'id'> = {
          caseId: matchedOfficeCase.id,
          caseNumberSnapshot: matchedOfficeCase.caseNumber,
          caseTitleSnapshot: matchedOfficeCase.title,
          clientNameSnapshot: matchedOfficeCase.clientNameSnapshot,
          courtNameSnapshot: parsed.courtName || matchedOfficeCase.courtName,
          assignedLawyerId: matchedOfficeCase.assignedLawyerId,
          hearingDate: effectiveTargetDate,
          hearingTime: parsed.extractedTime || '09:30',
          purpose: 'جلسة محكمة (مستخرجة من إشعار وزارة العدل)',
          status: 'scheduled',
          minutesSummary: parsed.rawText.slice(0, 1200),
          isDeleted: false,
          createdBy: officeUser.uid,
        };
        await saveEntity(
          officeUser,
          'hearings',
          id,
          payload as unknown as Record<string, unknown>,
          true,
          `جدولة جلسة (${effectiveTargetDate}) للقضية ${matchedOfficeCase.caseNumber} من محوّل رسائل المحاكم`
        );
        await syncCaseNextHearingDate(matchedOfficeCase.id, effectiveTargetDate);
        await addTimelineEvent(
          officeUser,
          matchedOfficeCase.id,
          matchedOfficeCase.assignedLawyerId,
          'hearing_added',
          `إضافة جلسة بتاريخ ${effectiveTargetDate} عبر محوّل إشعارات وزارة العدل`,
          id
        );
        setSaveMessage(
          `تم حفظ الجلسة بنجاح في سجل مكتبك للقضية (${matchedOfficeCase.caseNumber}) بتاريخ ${effectiveTargetDate}.`
        );
      } else {
        const id = makeSafeId('prc');
        const procedureType =
          parsed.eventKind === 'judgment_appeal'
            ? 'appeal_deadline'
            : parsed.eventKind === 'execution_notice'
            ? 'execution_action'
            : parsed.eventKind === 'notification'
            ? 'notification'
            : 'other';

        const payload: Omit<LegalProcedure, 'id'> = {
          caseId: matchedOfficeCase.id,
          caseNumberSnapshot: matchedOfficeCase.caseNumber,
          assignedLawyerId: matchedOfficeCase.assignedLawyerId,
          procedureType,
          title: parsed.suggestedDeadlineLabel || parsed.eventKindLabel,
          description: parsed.rawText.slice(0, 1200),
          dueDate: effectiveTargetDate,
          isStatutoryDeadline: Boolean(parsed.suggestedDeadlineDays),
          status: 'pending',
          isDeleted: false,
          createdBy: officeUser.uid,
        };
        await saveEntity(
          officeUser,
          'procedures',
          id,
          payload as unknown as Record<string, unknown>,
          true,
          `إضافة مهلة (${effectiveTargetDate}) للقضية ${matchedOfficeCase.caseNumber} من محوّل رسائل المحاكم`
        );
        await addTimelineEvent(
          officeUser,
          matchedOfficeCase.id,
          matchedOfficeCase.assignedLawyerId,
          'procedure_added',
          `إضافة إجراء/مهلة (${payload.title}) بتاريخ استحقاق ${effectiveTargetDate} عبر محوّل إشعارات وزارة العدل`,
          id
        );
        setSaveMessage(
          `تم حفظ الإجراء والمهلة القانونية بنجاح في سجل مكتبك للقضية (${matchedOfficeCase.caseNumber}) بتاريخ استحقاق ${effectiveTargetDate}.`
        );
      }
      await onOfficeDataMutated?.();
    } catch {
      setSaveError('تعذّر الحفظ في قاعدة بيانات المكتب. تحقق من صلاحيات حسابك على هذه القضية.');
    } finally {
      setSavingToOffice(false);
    }
  };

  const handleOpenInStudio = () => {
    const targetTrack =
      parsed.eventKind === 'judgment_appeal'
        ? 'appeal_filing'
        : parsed.eventKind === 'execution_notice'
        ? 'execution_case'
        : parsed.eventKind === 'notification'
        ? 'pleading_submission'
        : 'civil_lawsuit';

    onSendToStudio({
      track: targetTrack,
      courtName: parsed.courtName,
      caseNumber: parsed.caseNumber,
      caseYear: parsed.caseYear,
      judgmentDate: parsed.eventKind === 'judgment_appeal' ? parsed.extractedDate : undefined,
      appealDays:
        parsed.suggestedDeadlineDays === 30
          ? 30
          : parsed.suggestedDeadlineDays === 15
          ? 15
          : 10,
      factsText: parsed.rawText,
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
        <div>
          <h2 className="text-lg font-bold text-[#2C2422] dark:text-[#F5EDE4]">
            محوّل رسائل المحاكم ونص الاستعلام إلى مواعيد ومهل قانونية
          </h2>
          <p className="text-xs text-[#6E5F5A] dark:text-[#B6A69E] mt-1">
            ألصق أي رسالة نصية من المحكمة أو نصاً منسوخاً من صفحة الاستعلام، فيستخرج النظام تلقائياً رقم الدعوى، الموعد، فاتورة eFAWATEERcom، وآخر يوم قانوني للطعن ويحفظها في جلسات أو إجراءات مكتبك بضغطة زر.
          </p>
        </div>
        <a
          href="https://old-services.moj.gov.jo/Search"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold clay-btn-secondary rounded-xl whitespace-nowrap shrink-0"
        >
          <ExternalLink className="w-3.5 h-3.5 text-[#9E4735] dark:text-[#D2A35A]" />
          فتح بوابة الاستعلام الرسمية
        </a>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Input Box */}
        <div className="lg:col-span-6 clay-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-sm font-bold text-[#2C2422] dark:text-[#F5EDE4]">
              ألصق نص الرسالة أو نتيجة الاستعلام هنا
            </label>
            <button
              type="button"
              onClick={() => setRawText('')}
              className="text-xs text-[#6E5F5A] dark:text-[#B6A69E] hover:text-[#9E4735] dark:hover:text-[#F5EDE4] cursor-pointer"
            >
              مسح النص
            </button>
          </div>

          <textarea
            rows={7}
            value={rawText}
            onChange={(e) => {
              setRawText(e.target.value);
              setSaveMessage(null);
              setSaveError(null);
            }}
            placeholder="مثال: تم تحديد موعد الجلسة القادمة في القضية رقم 4821/2025 لدى محكمة صلح حقوق عمان بتاريخ 2026-04-22 الساعة 09:30..."
            className={`${inputClass} leading-relaxed`}
          />

          <div className="space-y-2">
            <p className="text-[11px] font-semibold text-[#6E5F5A] dark:text-[#B6A69E]">
              جرّب أمثلة واقعية بضغطة واحدة:
            </p>
            <div className="flex flex-wrap gap-2">
              {MOJ_SMS_EXAMPLES.map((ex) => (
                <button
                  key={ex.label}
                  type="button"
                  onClick={() => {
                    setRawText(ex.text);
                    setSaveMessage(null);
                    setSaveError(null);
                  }}
                  className="px-3 py-1.5 text-xs font-medium clay-recessed text-[#4E3F3B] dark:text-[#DFD1C8] hover:brightness-95 rounded-xl transition-all cursor-pointer"
                >
                  {ex.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Extracted Result & 1-Click Actions */}
        <div className="lg:col-span-6 clay-card p-5 space-y-5">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#9E4735] dark:text-[#D2A35A]" />
              <h3 className="text-sm font-bold text-[#2C2422] dark:text-[#F5EDE4]">
                البيانات المستخرجة تلقائياً
              </h3>
            </div>
            <span className="text-xs font-semibold text-[#9E4735] dark:text-[#E2B976]">
              {parsed.eventKindLabel}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-4 text-xs">
            <div>
              <span className="text-[#6E5F5A] dark:text-[#B6A69E] block">رقم الدعوى والسنة</span>
              <span className="text-sm font-mono font-bold tabular-nums text-[#2C2422] dark:text-[#F5EDE4] mt-0.5 block">
                {parsed.caseNumber ? `${parsed.caseNumber}/${parsed.caseYear ?? ''}` : 'غير مذكور'}
              </span>
            </div>
            <div>
              <span className="text-[#6E5F5A] dark:text-[#B6A69E] block">المحكمة / الدائرة</span>
              <span className="text-sm font-semibold text-[#2C2422] dark:text-[#F5EDE4] mt-0.5 block">
                {parsed.courtName || 'غير محددة في النص'}
              </span>
            </div>
            <div>
              <span className="text-[#6E5F5A] dark:text-[#B6A69E] block">التاريخ والوقت المستخرج</span>
              <span className="text-sm font-mono font-bold tabular-nums text-[#2C2422] dark:text-[#F5EDE4] mt-0.5 block">
                {parsed.extractedDate || '—'}
                {parsed.extractedTime ? ` · ${parsed.extractedTime}` : ''}
              </span>
            </div>
            <div>
              <span className="text-[#6E5F5A] dark:text-[#B6A69E] block">فاتورة eFAWATEERcom</span>
              <span className="text-sm font-mono font-bold tabular-nums text-[#2C2422] dark:text-[#F5EDE4] mt-0.5 block">
                {parsed.efawateercomRef || '—'}
                {typeof parsed.feeAmountJod === 'number'
                  ? ` (${formatJod(parsed.feeAmountJod)})`
                  : ''}
              </span>
            </div>
          </div>

          {parsed.calculatedDeadlineDate && (
            <div className="p-3.5 rounded-xl bg-amber-50/90 dark:bg-amber-950/35 border border-amber-300/70 dark:border-amber-700/50 space-y-1">
              <div className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                {parsed.suggestedDeadlineLabel}
              </div>
              <div className="text-base font-mono font-bold tabular-nums text-[#9E4735] dark:text-[#E2B976]">
                آخر موعد قانوني: {parsed.calculatedDeadlineDate} ({parsed.calculatedDeadlineWeekday})
              </div>
              {parsed.shiftedForWeekend && (
                <div className="text-[11px] text-amber-800 dark:text-amber-400">
                  تم ترحيل التاريخ تلقائياً ليوم الأحد لتجنب عطلة الجمعة والسبت.
                </div>
              )}
            </div>
          )}

          {/* Save directly to Office Firestore when logged in */}
          {officeUser && activeCases.length > 0 && (
            <div className="pt-4 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 space-y-3">
              <label className={labelClass}>
                ربط وحفظ مباشر في تقويم وإجراءات المكتب:
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  value={matchedOfficeCase?.id ?? ''}
                  onChange={(e) => setSelectedCaseId(e.target.value)}
                  className={`${inputClass} flex-1 text-xs`}
                >
                  <option value="">اختر القضية في مكتبك...</option>
                  {activeCases.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.caseNumber} — {c.clientNameSnapshot}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={savingToOffice || !matchedOfficeCase}
                  onClick={() => void handleSaveToOfficeFirestore()}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold clay-btn-primary rounded-xl whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingToOffice
                    ? 'جارٍ الحفظ...'
                    : parsed.eventKind === 'hearing'
                    ? 'حفظ كجلسة في المكتب'
                    : 'حفظ كمهلة في المكتب'}
                </button>
              </div>
            </div>
          )}

          {saveMessage && (
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{saveMessage}</span>
            </div>
          )}
          {saveError && <div className="text-xs font-medium text-red-700 dark:text-red-400">{saveError}</div>}

          {/* Always-Available Instant Actions */}
          <div className="pt-4 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={handleDownloadIcs}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold clay-btn-primary rounded-xl cursor-pointer"
            >
              <CalendarPlus className="w-3.5 h-3.5" />
              تنزيل تذكير للتقويم (.ics)
            </button>

            <button
              type="button"
              onClick={handleOpenInStudio}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold clay-btn-secondary rounded-xl cursor-pointer"
            >
              <FilePenLine className="w-3.5 h-3.5 text-[#9E4735] dark:text-[#D2A35A]" />
              تجهيز لائحة أو طعن لهذه القضية
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
