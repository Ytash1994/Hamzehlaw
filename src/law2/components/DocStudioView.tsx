import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Printer,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Undo2,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';
import { cleanText, logAudit, makeSafeId } from '../../lib/firestoreService';
import { canUseAiTask } from '../../lib/permissions';
import { triggerIsolatedPrint } from '../../lib/exportUtils';
import { JORDAN_CITIES, JORDAN_COURTS, formatJod } from '../../lib/jordanCatalog';
import { redactPiiText } from '../../lib/piiRedactor';
import { inputClass, labelClass, Modal } from '../../components/UiPrimitives';
import type { OfficeDataBundle, UserProfile } from '../../types/legal';
import {
  APPEAL_TRACK_LABELS,
  EXECUTION_INSTRUMENT_LABELS,
  MOJ_SERVICE_TRACK_META,
  NOTARY_SERVICE_LABELS,
  PLEADING_KIND_LABELS,
} from '../mojCatalog';
import {
  createEmptyDraftInput,
  exportMojFilingToWord,
  generateOfficialJordanianDraft,
  runMojPreflightAudit,
  type Law2DraftInput,
} from '../docGenerator';
import type {
  AppealTrackType,
  ExecutionInstrumentType,
  MojServiceTrack,
  MotionCategoryType,
  NotaryServiceKind,
  PleadingKind,
} from '../types';

const DOC_STUDIO_DRAFT_STORAGE_KEY = 'hamzehlaw_moj_doc_studio_draft_v1';

interface DocStudioViewProps {
  officeUser: UserProfile | null;
  officeData: OfficeDataBundle | null;
  preloadedInput?: Partial<Law2DraftInput> | null;
  onClearPreload?: () => void;
  preloadedCaseId?: string | null;
  onClearPreloadedCaseId?: () => void;
}

const TRACK_KEYS: MojServiceTrack[] = [
  'civil_lawsuit',
  'execution_case',
  'pleading_submission',
  'appeal_filing',
  'civil_motion',
  'judgment_tarseem',
  'notary_notifications',
];

function loadSavedDocStudioDraft(): {
  input: Law2DraftInput;
  draftText: string;
  manualEdited: boolean;
} | null {
  try {
    const raw = window.localStorage.getItem(DOC_STUDIO_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      input?: Law2DraftInput;
      draftText?: string;
      manualEdited?: boolean;
    };
    if (parsed && parsed.input && typeof parsed.draftText === 'string') {
      return {
        input: { ...createEmptyDraftInput(parsed.input.track || 'civil_lawsuit'), ...parsed.input },
        draftText: parsed.draftText,
        manualEdited: Boolean(parsed.manualEdited),
      };
    }
  } catch {
    // Ignore corrupted storage
  }
  return null;
}

export function DocStudioView({
  officeUser,
  officeData,
  preloadedInput,
  onClearPreload,
  preloadedCaseId,
  onClearPreloadedCaseId,
}: DocStudioViewProps) {
  const initialSaved = useMemo(() => loadSavedDocStudioDraft(), []);
  const [input, setInput] = useState<Law2DraftInput>(
    () => initialSaved?.input ?? createEmptyDraftInput('civil_lawsuit')
  );
  const [draftText, setDraftText] = useState<string>(
    () => initialSaved?.draftText ?? generateOfficialJordanianDraft(createEmptyDraftInput('civil_lawsuit'))
  );
  const [manualEdited, setManualEdited] = useState<boolean>(() => initialSaved?.manualEdited ?? false);
  const [previousDraftText, setPreviousDraftText] = useState<string | null>(null);
  const [aiConsentOpen, setAiConsentOpen] = useState(false);
  const [aiConsentPreview, setAiConsentPreview] = useState<{ redactedText: string; redactionCount: number } | null>(null);
  const [selectedOfficeCaseId, setSelectedOfficeCaseId] = useState('');

  useEffect(() => {
    try {
      window.localStorage.setItem(
        DOC_STUDIO_DRAFT_STORAGE_KEY,
        JSON.stringify({ input, draftText, manualEdited })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [input, draftText, manualEdited]);
  const [copied, setCopied] = useState(false);
  const [aiPolishing, setAiPolishing] = useState(false);
  const [aiAssisted, setAiAssisted] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const handleImportOfficeCase = useCallback(
    (caseId: string) => {
      setSelectedOfficeCaseId(caseId);
      if (!caseId || !officeData) return;
      const foundCase = officeData.cases.find((c) => c.id === caseId);
      if (!foundCase) return;

      const client = officeData.clients.find((cl) => cl.id === foundCase.clientId);
      const firstOpponentId = foundCase.opponentIds?.[0];
      const opponent = firstOpponentId
        ? officeData.opponents.find((op) => op.id === firstOpponentId)
        : undefined;
      const poa = foundCase.poaId
        ? officeData.poas.find((p) => p.id === foundCase.poaId)
        : officeData.poas.find(
            (p) => !p.isDeleted && p.clientId === foundCase.clientId && p.status === 'active'
          );
      const latestJudgment = officeData.judgments
        .filter((j) => !j.isDeleted && j.caseId === foundCase.id)
        .sort((a, b) => (b.issueDate || '').localeCompare(a.issueDate || ''))[0];

      const caseParts = foundCase.caseNumber.split('/');
      const parsedNum = caseParts[0] || foundCase.caseNumber;
      const parsedYear =
        caseParts[1] || foundCase.registrationDate?.slice(0, 4) || String(new Date().getFullYear());

      setInput((prev) => {
        const fresh = createEmptyDraftInput(prev.track);
        return {
          ...fresh,
          courtName: foundCase.courtName || fresh.courtName,
          caseNumber: parsedNum,
          caseYear: parsedYear,
          claimAmountJod: foundCase.claimAmountJod ?? fresh.claimAmountJod,
          primaryPartyName: client?.fullName || foundCase.clientNameSnapshot || '',
          primaryPartyId: client?.nationalOrCommercialId || '',
          primaryPartyAddress: [client?.address, client?.city].filter(Boolean).join(' — '),
          opposingPartyName: opponent?.fullName || foundCase.opponentNamesSnapshot?.[0] || '',
          opposingPartyId: opponent?.nationalOrCommercialId || '',
          opposingPartyAddress: opponent?.address || '',
          lawyerName: foundCase.assignedLawyerName || officeUser?.fullName || '',
          poaNumber: poa?.poaNumber || '',
          subjectTitle: foundCase.title || '',
          factsText: foundCase.factsSummary || '',
          judgmentDate: latestJudgment?.issueDate || '',
          appealDays: foundCase.courtLevel === 'first_instance' ? 30 : 10,
        };
      });
      setPreviousDraftText(null);
      setManualEdited(false);
      setAiAssisted(false);
    },
    [officeData, officeUser]
  );

  // Apply preloaded office case when launched from CasesView or Overview Hub
  useEffect(() => {
    if (!preloadedCaseId) return;
    handleImportOfficeCase(preloadedCaseId);
    onClearPreloadedCaseId?.();
  }, [preloadedCaseId, handleImportOfficeCase, onClearPreloadedCaseId]);

  // Apply preloaded fields (e.g., coming from SMS Parser or Manuals)
  useEffect(() => {
    if (!preloadedInput) return;
    setInput((prev) => {
      const nextTrack = preloadedInput.track ?? prev.track;
      const fresh = createEmptyDraftInput(nextTrack);
      return {
        ...fresh,
        ...preloadedInput,
        track: nextTrack,
        primaryPartyRole:
          preloadedInput.primaryPartyRole ?? MOJ_SERVICE_TRACK_META[nextTrack].defaultPartyRole,
      };
    });
    setPreviousDraftText(null);
    setManualEdited(false);
    setAiAssisted(false);
    onClearPreload?.();
  }, [preloadedInput, onClearPreload]);

  const handleResetDraft = () => {
    const fresh = createEmptyDraftInput(input.track);
    setInput(fresh);
    setDraftText(generateOfficialJordanianDraft(fresh));
    setSelectedOfficeCaseId('');
    setPreviousDraftText(null);
    setManualEdited(false);
    setAiAssisted(false);
    try {
      window.localStorage.removeItem(DOC_STUDIO_DRAFT_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  };

  // Keep draft synced automatically unless user started hand-editing the left-side document
  useEffect(() => {
    if (!manualEdited) {
      setDraftText(generateOfficialJordanianDraft(input));
    }
  }, [input, manualEdited]);

  const audit = useMemo(() => runMojPreflightAudit(input), [input]);
  const activeMeta = MOJ_SERVICE_TRACK_META[input.track];
  const officeName = officeData?.settings?.officeName || 'مكتب المحامي حمزه الشرعة';

  const activeCases = useMemo(
    () => (officeData?.cases ?? []).filter((c) => !c.isDeleted),
    [officeData]
  );

  const handleTrackChange = (nextTrack: MojServiceTrack) => {
    setInput((prev) => ({
      ...prev,
      track: nextTrack,
      primaryPartyRole: MOJ_SERVICE_TRACK_META[nextTrack].defaultPartyRole,
      courtName:
        nextTrack === 'execution_case'
          ? prev.courtName.includes('تنفيذ')
            ? prev.courtName
            : 'دائرة تنفيذ عمان'
          : nextTrack === 'appeal_filing'
          ? prev.courtName.includes('استئناف')
            ? prev.courtName
            : 'محكمة استئناف عمان'
          : prev.courtName,
    }));
    setManualEdited(false);
    setAiAssisted(false);
  };

  const handleLoadQuickExample = () => {
    const sample: Law2DraftInput = {
      ...createEmptyDraftInput('civil_lawsuit'),
      courtName: 'محكمة صلح حقوق عمان',
      claimAmountJod: 7800,
      primaryPartyName: 'شركة المدار للتوريدات الفنية ذ.م.م',
      primaryPartyId: '200419821',
      primaryPartyAddress: 'عمّان — الشميساني — شارع عبد الحميد شرف',
      opposingPartyName: 'مؤسسة الرؤية الحديثة للمقاولات',
      opposingPartyAddress: 'عمّان — تلاع العلي',
      lawyerName: 'المحامي حمزه الشرعة',
      poaNumber: 'ك-2026/518',
      subjectTitle: 'مطالبة مالية بقيمة توريد مواد بموجب فواتير معتمدة',
      factsText:
        '1. بموجب اتفاقية توريد مؤرخة 2025/08/10، قام المدّعي بتوريد مواد ومعدات فنية لصالح المدّعى عليه بقيمة إجمالية قدرها (7,800) دينار أردني.\n2. استلم المدّعى عليه كامل البضاعة ووقّع على أذونات التسليم والفواتير النهائية دون أي تحفظ.\n3. رغم انقضاء الأجل المتفق عليه وتوجيه إنذار عدلي للمدّعى عليه، امتنع عن السداد دون مبرر قانوني.',
      attachmentsList:
        '- وكالة قضائية مصدّقة رقم (ك-2026/518).\n- صورة السجل التجاري وشهادة تسجيل شركة المدّعي.\n- نسخة عن اتفاقية التوريد وأذونات التسليم الموقّعة.\n- الإنذار العدلي وعلم وخبر التبليغ.',
    };
    setInput(sample);
    setManualEdited(false);
    setAiAssisted(false);
  };

  const handleCopyDraft = async () => {
    try {
      await navigator.clipboard.writeText(draftText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDownloadWord = () => {
    exportMojFilingToWord({
      title: input.subjectTitle || activeMeta.title,
      officeName,
      draftText,
      aiAssisted,
    });
  };

  const buildRedactedDraftForAi = () => {
    const extraClients = [
      ...(officeData?.clients ?? []),
      ...(input.primaryPartyName.trim()
        ? [
            {
              id: 'tmp-c',
              clientCode: 'TMP',
              clientType: 'individual' as const,
              fullName: input.primaryPartyName.trim(),
              nationalOrCommercialId: input.primaryPartyId.trim() || undefined,
              phone: '',
              status: 'active' as const,
              isDeleted: false,
              createdBy: officeUser?.uid || 'local',
            },
          ]
        : []),
    ];
    const extraOpponents = [
      ...(officeData?.opponents ?? []),
      ...(input.opposingPartyName.trim()
        ? [
            {
              id: 'tmp-o',
              opponentType: 'individual' as const,
              fullName: input.opposingPartyName.trim(),
              nationalOrCommercialId: input.opposingPartyId.trim() || undefined,
              isDeleted: false,
              createdBy: officeUser?.uid || 'local',
            },
          ]
        : []),
    ];
    return redactPiiText(draftText, extraClients, extraOpponents);
  };

  const openAiPolishConsent = () => {
    const fbUser = auth.currentUser;
    if (!fbUser || !officeUser) {
      setAiError('سجّل الدخول في النظام الرئيسي أولاً لتفعيل تحسين الصياغة بالذكاء الاصطناعي.');
      return;
    }
    if (!canUseAiTask(officeUser, 'draft_memo') || officeData?.settings?.aiEnabled === false) {
      setAiError('ميزة تحسين الصياغة بالذكاء الاصطناعي غير متاحة لصلاحياتك أو تم إيقافها من إعدادات المكتب.');
      return;
    }
    setAiError(null);
    const redacted = buildRedactedDraftForAi();
    setAiConsentPreview({
      redactedText: redacted.redactedText,
      redactionCount: redacted.redactionCount,
    });
    setAiConsentOpen(true);
  };

  const handleConfirmAiPolish = async () => {
    const fbUser = auth.currentUser;
    if (!fbUser || !officeUser || !aiConsentPreview) return;
    setAiConsentOpen(false);
    setAiPolishing(true);
    setAiError(null);
    try {
      const idToken = await fbUser.getIdToken();
      const res = await fetch('/api/ai/assist', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          taskType: 'draft_memo',
          prompt: `قم بتحسين الصياغة القانونية الأردنية لمسودة "${activeMeta.title}" التالية لتكون محكمة الصياغة ومناسبة للرفع على بوابة وزارة العدل الأردنية، دون اختلاق أي أرقام مواد قانونية، واحتفظ بالرموز المستعارة كما هي.`,
          contextText: aiConsentPreview.redactedText,
          explicitConsentConfirmed: true,
          piiRedacted: true,
        }),
      });
      const data = (await res.json()) as { text?: string; error?: string; piiRedacted?: boolean };
      if (!res.ok || !data.text) {
        setAiError(data.error || 'تعذّر تحسين الصياغة عبر المساعد الذكي حالياً.');
        return;
      }

      setPreviousDraftText(draftText);
      setDraftText(data.text);
      setManualEdited(true);
      setAiAssisted(true);

      const interactionId = makeSafeId('ai');
      try {
        await setDoc(doc(db, 'ai_interactions', interactionId), {
          userId: officeUser.uid,
          userName: cleanText(officeUser.fullName, 120),
          userRole: officeUser.role,
          taskType: 'draft_memo',
          piiRedacted: Boolean(data.piiRedacted ?? true),
          explicitConsentConfirmed: true,
          promptSummary: cleanText(`تحسين صياغة لائحة (${activeMeta.title})`, 500),
          responseDraftMarkdown: cleanText(data.text, 16000),
          isUnverifiedDraft: true,
          ...(selectedOfficeCaseId ? { caseId: cleanText(selectedOfficeCaseId, 128) } : {}),
          createdAt: serverTimestamp(),
        });
        await logAudit(
          officeUser,
          'ai_send',
          'ai_interactions',
          interactionId,
          `تحسين صياغة لائحة عبر بوابة العدل (${activeMeta.title}) — إخفاء الهوية: مفعّل`
        );
      } catch {
        // Non-blocking audit write
      }
    } catch {
      setAiError('تعذّر الاتصال بخادم المساعد الذكي. تحقق من الاتصال وحاول مجدداً.');
    } finally {
      setAiPolishing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Action Bar: Office Import + Template Selector */}
      <div className="clay-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#2C2422] dark:text-[#F5EDE4]">
              مولّد اللوائح والمدقق قبل الرفع على بوابة وزارة العدل
            </h2>
            <p className="text-xs text-[#6E5F5A] dark:text-[#B6A69E] mt-0.5">
              استورد بيانات القضية من مكتبك بضغطة واحدة، افحص أسباب رفض قلم المحكمة قبل الرفع، وحمّل ملف Word جاهزاً للتوقيع والتحويل إلى PDF.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {activeCases.length > 0 ? (
              <select
                value={selectedOfficeCaseId}
                onChange={(e) => handleImportOfficeCase(e.target.value)}
                className={`${inputClass} text-xs font-medium max-w-[260px]`}
                aria-label="استيراد تلقائي من قضايا مكتبك"
              >
                <option value="">استيراد تلقائي من قضايا مكتبك ({activeCases.length})...</option>
                {activeCases.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.caseNumber} — {c.clientNameSnapshot} ({c.title})
                  </option>
                ))}
              </select>
            ) : (
              <button
                type="button"
                onClick={handleLoadQuickExample}
                className="px-3.5 py-2 text-xs font-medium clay-btn-secondary rounded-xl whitespace-nowrap cursor-pointer"
              >
                تعبئة مثال واقعي للتجربة
              </button>
            )}

            <a
              href={activeMeta.officialUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold clay-btn-secondary rounded-xl whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#9E4735] dark:text-[#D2A35A]" />
              بوابة خدمات المحامين
            </a>
          </div>
        </div>

        {/* 7-Template Segmented Selector */}
        <div className="flex flex-wrap gap-1.5 pt-3 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
          {TRACK_KEYS.map((key) => {
            const active = input.track === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => handleTrackChange(key)}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-xl transition-all whitespace-nowrap cursor-pointer ${
                  active
                    ? 'clay-btn-primary'
                    : 'clay-recessed text-[#5E4E4A] dark:text-[#D5C3B8] hover:brightness-95'
                }`}
              >
                {MOJ_SERVICE_TRACK_META[key].shortTitle}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main 2-Column Split: Form + Rejection Audit | Live Official Document */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Right Column (RTL first): Inputs + Instant Rejection Audit */}
        <div className="xl:col-span-5 space-y-5">
          {/* Live Pre-Flight Rejection Audit Panel */}
          <div className="clay-card p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {audit.blockerCount > 0 ? (
                  <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                ) : audit.warningCount > 0 ? (
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                )}
                <h3 className="text-sm font-bold text-[#2C2422] dark:text-[#F5EDE4]">
                  مدقق «قبل الرفع» لمنع رفض قلم المحكمة
                </h3>
              </div>
              <span className="text-xs font-mono font-bold tabular-nums text-[#9E4735] dark:text-[#E2B976]">
                {audit.blockerCount > 0
                  ? `${audit.blockerCount} سبب رفض محتمل`
                  : audit.warningCount > 0
                  ? `${audit.warningCount} تنبيه`
                  : 'جاهز للرفع'}
              </span>
            </div>

            <div className="divide-y divide-[#8E5C4A]/12 dark:divide-[#EBD0C0]/10 text-xs">
              {audit.findings.map((f) => (
                <div key={f.id} className="py-2 first:pt-0 last:pb-0">
                  <div
                    className={`font-semibold ${
                      f.severity === 'blocker'
                        ? 'text-red-700 dark:text-red-400'
                        : f.severity === 'warning'
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {f.severity === 'blocker' ? 'سبب رفض: ' : f.severity === 'warning' ? 'تنبيه: ' : 'سليم: '}
                    {f.title}
                  </div>
                  <p className="text-[#5E4E4A] dark:text-[#B6A69E] mt-0.5 leading-relaxed">
                    {f.detail}
                  </p>
                </div>
              ))}
            </div>

            <div className="pt-3 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 flex items-center justify-between gap-2 text-xs">
              <span className="text-[#6E5F5A] dark:text-[#B6A69E]">
                التقدير الاسترشادي للرسوم (eFAWATEERcom):
              </span>
              <span className="font-mono font-bold tabular-nums text-[#9E4735] dark:text-[#E2B976]">
                {formatJod(audit.estimatedFeesJod)}
              </span>
            </div>
          </div>

          {/* Structured Inputs */}
          <div className="clay-card p-5 space-y-4">
            <h3 className="text-sm font-bold text-[#2C2422] dark:text-[#F5EDE4]">
              بيانات {activeMeta.title}
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className={labelClass}>المحكمة / الدائرة المختصة</label>
                <input
                  list="studio-jordan-courts"
                  value={input.courtName}
                  onChange={(e) => setInput({ ...input, courtName: e.target.value })}
                  className={`${inputClass} text-xs`}
                />
                <datalist id="studio-jordan-courts">
                  {JORDAN_COURTS.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className={labelClass}>المحافظة</label>
                <select
                  value={input.courtGovernorate}
                  onChange={(e) => setInput({ ...input, courtGovernorate: e.target.value })}
                  className={`${inputClass} text-xs`}
                >
                  {JORDAN_CITIES.map((city) => (
                    <option key={city} value={city}>
                      {city}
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
                  value={input.claimAmountJod || ''}
                  onChange={(e) =>
                    setInput({ ...input, claimAmountJod: Number(e.target.value) || 0 })
                  }
                  placeholder="0.000"
                  className={`${inputClass} text-xs font-mono tabular-nums`}
                />
              </div>

              <div>
                <label className={labelClass}>رقم الدعوى (للقضايا القائمة)</label>
                <input
                  value={input.caseNumber}
                  onChange={(e) => setInput({ ...input, caseNumber: e.target.value })}
                  placeholder="4821"
                  className={`${inputClass} text-xs font-mono tabular-nums`}
                />
              </div>

              <div>
                <label className={labelClass}>السنة</label>
                <input
                  value={input.caseYear}
                  onChange={(e) => setInput({ ...input, caseYear: e.target.value })}
                  placeholder="2026"
                  className={`${inputClass} text-xs font-mono tabular-nums`}
                />
              </div>

              {/* Track-Specific Quick Controls */}
              {input.track === 'execution_case' && (
                <>
                  <div>
                    <label className={labelClass}>نوع السند التنفيذي</label>
                    <select
                      value={input.executionInstrumentType}
                      onChange={(e) =>
                        setInput({
                          ...input,
                          executionInstrumentType: e.target.value as ExecutionInstrumentType,
                        })
                      }
                      className={`${inputClass} text-xs`}
                    >
                      {(Object.keys(EXECUTION_INSTRUMENT_LABELS) as ExecutionInstrumentType[]).map(
                        (k) => (
                          <option key={k} value={k}>
                            {EXECUTION_INSTRUMENT_LABELS[k]}
                          </option>
                        )
                      )}
                    </select>
                  </div>
                  <div>
                    <label className={labelClass}>رقم السند / الشيك / الحكم</label>
                    <input
                      value={input.instrumentReference}
                      onChange={(e) => setInput({ ...input, instrumentReference: e.target.value })}
                      placeholder="شيك رقم 004192..."
                      className={`${inputClass} text-xs`}
                    />
                  </div>
                  {input.executionInstrumentType === 'court_judgment' && (
                    <label className="sm:col-span-2 inline-flex items-center gap-2 text-xs text-[#4E3F3B] dark:text-[#DFD1C8] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={input.tarseemCompleted}
                        onChange={(e) => setInput({ ...input, tarseemCompleted: e.target.checked })}
                        className="w-4 h-4 rounded accent-[#9E4735]"
                      />
                      تم إتمام «ترسيم الحكم» مسبقاً عبر بوابة وزارة العدل
                    </label>
                  )}
                  {input.executionInstrumentType === 'cheque' && (
                    <label className="sm:col-span-2 inline-flex items-center gap-2 text-xs text-[#4E3F3B] dark:text-[#DFD1C8] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={input.hasBankReturnSlip}
                        onChange={(e) =>
                          setInput({ ...input, hasBankReturnSlip: e.target.checked })
                        }
                        className="w-4 h-4 rounded accent-[#9E4735]"
                      />
                      ورقة الإرجاع البنكي للشيك جاهزة للإرفاق (PDF)
                    </label>
                  )}
                </>
              )}

              {input.track === 'pleading_submission' && (
                <div className="sm:col-span-2">
                  <label className={labelClass}>نوع اللائحة</label>
                  <select
                    value={input.pleadingKind}
                    onChange={(e) =>
                      setInput({ ...input, pleadingKind: e.target.value as PleadingKind })
                    }
                    className={`${inputClass} text-xs`}
                  >
                    {(Object.keys(PLEADING_KIND_LABELS) as PleadingKind[]).map((k) => (
                      <option key={k} value={k}>
                        {PLEADING_KIND_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {input.track === 'appeal_filing' && (
                <>
                  <div>
                    <label className={labelClass}>نوع الاستئناف</label>
                    <select
                      value={input.appealTrack}
                      onChange={(e) =>
                        setInput({ ...input, appealTrack: e.target.value as AppealTrackType })
                      }
                      className={`${inputClass} text-xs`}
                    >
                      {(Object.keys(APPEAL_TRACK_LABELS) as AppealTrackType[]).map((k) => (
                        <option key={k} value={k}>
                          {APPEAL_TRACK_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelClass}>تاريخ التفهيم / التبليغ</label>
                    <input
                      type="date"
                      value={input.judgmentDate}
                      onChange={(e) => setInput({ ...input, judgmentDate: e.target.value })}
                      className={`${inputClass} text-xs font-mono tabular-nums`}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className={labelClass}>مدة الطعن القانونية</label>
                    <select
                      value={input.appealDays}
                      onChange={(e) =>
                        setInput({ ...input, appealDays: Number(e.target.value) as 10 | 15 | 30 })
                      }
                      className={`${inputClass} text-xs`}
                    >
                      <option value={10}>10 أيام (صلح / تنفيذي / جزائي صلح)</option>
                      <option value={15}>15 يوماً (جزائي بداية)</option>
                      <option value={30}>30 يوماً (بداية حقوق)</option>
                    </select>
                  </div>
                </>
              )}

              {input.track === 'civil_motion' && (
                <div className="sm:col-span-2">
                  <label className={labelClass}>تصنيف الطلب الحقوقي</label>
                  <select
                    value={input.motionCategory}
                    onChange={(e) =>
                      setInput({ ...input, motionCategory: e.target.value as MotionCategoryType })
                    }
                    className={`${inputClass} text-xs`}
                  >
                    <option value="linked_to_case">طلب مرتبط بدعوى قائمة</option>
                    <option value="independent_motion">طلب مستقل (حجز تحفظي / منع سفر / كشف مستعجل)</option>
                  </select>
                </div>
              )}

              {input.track === 'notary_notifications' && (
                <>
                  <div className="sm:col-span-2">
                    <label className={labelClass}>نوع المعاملة</label>
                    <select
                      value={input.notaryServiceKind}
                      onChange={(e) =>
                        setInput({
                          ...input,
                          notaryServiceKind: e.target.value as NotaryServiceKind,
                        })
                      }
                      className={`${inputClass} text-xs`}
                    >
                      {(Object.keys(NOTARY_SERVICE_LABELS) as NotaryServiceKind[]).map((k) => (
                        <option key={k} value={k}>
                          {NOTARY_SERVICE_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                  {input.notaryServiceKind === 'lift_warrant_kaf_talab' && (
                    <label className="sm:col-span-2 inline-flex items-center gap-2 text-xs text-[#4E3F3B] dark:text-[#DFD1C8] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={input.hasSettlementReceipt}
                        onChange={(e) =>
                          setInput({ ...input, hasSettlementReceipt: e.target.checked })
                        }
                        className="w-4 h-4 rounded accent-[#9E4735]"
                      />
                      وصل السداد أو كتاب المصالحة جاهز للإرفاق
                    </label>
                  )}
                </>
              )}

              {/* Parties */}
              <div>
                <label className={labelClass}>اسم الموكل ({input.primaryPartyRole})</label>
                <input
                  value={input.primaryPartyName}
                  onChange={(e) => setInput({ ...input, primaryPartyName: e.target.value })}
                  placeholder="الاسم الرباعي أو اسم الشركة"
                  className={`${inputClass} text-xs`}
                />
              </div>
              <div>
                <label className={labelClass}>الرقم الوطني / المنشأة</label>
                <input
                  value={input.primaryPartyId}
                  onChange={(e) => setInput({ ...input, primaryPartyId: e.target.value })}
                  placeholder="9901012345"
                  className={`${inputClass} text-xs font-mono tabular-nums`}
                />
              </div>

              <div>
                <label className={labelClass}>اسم الخصم</label>
                <input
                  value={input.opposingPartyName}
                  onChange={(e) => setInput({ ...input, opposingPartyName: e.target.value })}
                  placeholder="اسم الخصم الكامل"
                  className={`${inputClass} text-xs`}
                />
              </div>
              <div>
                <label className={labelClass}>رقم الوكالة القضائية</label>
                <input
                  value={input.poaNumber}
                  onChange={(e) => setInput({ ...input, poaNumber: e.target.value })}
                  placeholder="ك-2026/..."
                  className={`${inputClass} text-xs font-mono tabular-nums`}
                />
              </div>

              <div className="sm:col-span-2">
                <label className={labelClass}>موضوع الدعوى / الطلب</label>
                <input
                  value={input.subjectTitle}
                  onChange={(e) => setInput({ ...input, subjectTitle: e.target.value })}
                  placeholder="مطالبة مالية / إخلاء مأجور / استئناف حكم..."
                  className={`${inputClass} text-xs`}
                />
              </div>

              <div className="sm:col-span-2">
                <label className={labelClass}>الوقائع / أسباب الطعن / مبررات الطلب</label>
                <textarea
                  rows={4}
                  value={input.factsText}
                  onChange={(e) => setInput({ ...input, factsText: e.target.value })}
                  placeholder="اكتب نقاط الوقائع الأساسية ليتم إدراجها فوراً في المسودة الجاهزة..."
                  className={`${inputClass} text-xs leading-relaxed`}
                />
              </div>

              <div className="sm:col-span-2">
                <label className={labelClass}>المرفقات والبينات (اختياري — يوجد افتراضي جاهز)</label>
                <textarea
                  rows={2}
                  value={input.attachmentsList}
                  onChange={(e) => setInput({ ...input, attachmentsList: e.target.value })}
                  placeholder="مثال: عقد الإيجار، كشف الحساب، الإنذار العدلي..."
                  className={`${inputClass} text-xs`}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Left Column (RTL second): Live Official Court Pleading Preview + Export */}
        <div className="xl:col-span-7 clay-card overflow-hidden flex flex-col">
          {/* Document Action Bar */}
          <div className="px-5 py-3.5 border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 flex flex-wrap items-center justify-between gap-2.5 bg-[#EFE4D8]/45 dark:bg-[#1B171D]/60">
            <div className="flex items-center gap-2 min-w-0">
              <FileText className="w-4 h-4 text-[#9E4735] dark:text-[#D2A35A] shrink-0" />
              <span className="text-xs font-bold text-[#2C2422] dark:text-[#F5EDE4] truncate">
                المسودة الرسمية الجاهزة للتوقيع والرفع ({activeMeta.shortTitle})
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {previousDraftText !== null && (
                <button
                  type="button"
                  onClick={() => {
                    setDraftText(previousDraftText);
                    setPreviousDraftText(null);
                    setAiAssisted(false);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 rounded-xl cursor-pointer"
                  title="استعادة النص السابق قبل التحسين بالذكاء الاصطناعي"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  تراجع عن التحسين
                </button>
              )}

              <button
                type="button"
                onClick={handleResetDraft}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs clay-btn-secondary rounded-xl cursor-pointer"
                title="مسح المسودة الحالية والبدء من جديد"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                بدء جديد
              </button>

              {manualEdited && (
                <button
                  type="button"
                  onClick={() => {
                    setPreviousDraftText(draftText);
                    setManualEdited(false);
                    setAiAssisted(false);
                    setDraftText(generateOfficialJordanianDraft(input));
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs clay-btn-secondary rounded-xl cursor-pointer"
                  title="إعادة توليد النص من الحقول"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  تحديث
                </button>
              )}

              {officeUser &&
                canUseAiTask(officeUser, 'draft_memo') &&
                officeData?.settings?.aiEnabled !== false && (
                  <button
                    type="button"
                    disabled={aiPolishing}
                    onClick={openAiPolishConsent}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#8A5D21] dark:text-[#E2B976] border border-[#B6833A]/40 bg-[#B6833A]/12 hover:bg-[#B6833A]/20 rounded-xl transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {aiPolishing ? 'جارٍ التحسين...' : 'تحسين الصياغة بالذكاء الاصطناعي'}
                  </button>
                )}

              <button
                type="button"
                onClick={() => void handleCopyDraft()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium clay-btn-secondary rounded-xl cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                {copied ? 'تم النسخ' : 'نسخ'}
              </button>

              <button
                type="button"
                onClick={triggerIsolatedPrint}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium clay-btn-secondary rounded-xl cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                طباعة / PDF
              </button>

              <button
                type="button"
                onClick={handleDownloadWord}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold clay-btn-primary rounded-xl cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                تحميل Word (.doc)
              </button>
            </div>
          </div>

          {aiError && (
            <div className="px-5 py-2.5 bg-red-50 dark:bg-red-950/40 border-b border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {aiError}
            </div>
          )}

          {aiAssisted && (
            <div className="px-5 py-2 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-300 flex flex-wrap items-center justify-between gap-2">
              <span>
                تم تحسين الصياغة مع إخفاء الهويات تلقائياً قبل الإرسال — يُرجى مراجعة المسودة واعتمادها قانونياً قبل الرفع.
              </span>
              {previousDraftText !== null && (
                <button
                  type="button"
                  onClick={() => {
                    setDraftText(previousDraftText);
                    setPreviousDraftText(null);
                    setAiAssisted(false);
                  }}
                  className="underline font-bold cursor-pointer"
                >
                  استعادة النص الأصلي
                </button>
              )}
            </div>
          )}

          {/* Editable A4 Legal Sheet */}
          <div className="p-4 sm:p-5 bg-[#EFE4D8]/35 dark:bg-[#1A161C]/50">
            <textarea
              value={draftText}
              onChange={(e) => {
                setDraftText(e.target.value);
                setManualEdited(true);
              }}
              rows={24}
              className="w-full p-6 bg-[#FFFDF9] dark:bg-[#221D24] border border-[#8E5C4A]/18 dark:border-[#EBD0C0]/12 rounded-2xl text-sm leading-8 text-[#2C2422] dark:text-[#F5EDE4] focus:outline-none focus:ring-2 focus:ring-[#9E4735]/35 font-normal shadow-inner"
              aria-label="نص اللائحة القانونية القابل للتعديل"
            />
          </div>
        </div>
      </div>

      {/* Isolated Printable Legal Sheet */}
      <div className="hidden print:block print-sheet-target p-10 bg-white text-slate-900 text-right" dir="rtl">
        <div className="border-b-2 border-slate-900 pb-3 mb-6 text-xs text-slate-600 flex justify-between">
          <strong className="text-slate-900">{officeName}</strong>
          <span>المملكة الأردنية الهاشمية</span>
        </div>
        <div className="whitespace-pre-wrap text-[14pt] leading-9">{draftText}</div>
      </div>

      {/* Explicit PDPL Consent Modal before AI Polish */}
      <Modal
        open={aiConsentOpen}
        onClose={() => setAiConsentOpen(false)}
        title="الموافقة الصريحة قبل تحسين الصياغة بالذكاء الاصطناعي"
        subtitle="التزاماً بقانون حماية البيانات الشخصية الأردني رقم 24 لسنة 2023"
      >
        <div className="space-y-4">
          <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
            سيُرسل النص التالي بعد إخفاء الأسماء والأرقام الشخصية تلقائياً إلى مزود الذكاء الاصطناعي لتحسين الصياغة القانونية. يمكنك التراجع عن النتيجة في أي وقت بضغطة واحدة.
          </div>
          {aiConsentPreview && (
            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  معاينة النص بعد إخفاء الهوية:
                </span>
                <span className="text-emerald-700 dark:text-emerald-400">
                  تم حجب {aiConsentPreview.redactionCount} عنصر شخصي
                </span>
              </div>
              <div className="p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 text-xs text-slate-700 dark:text-slate-300 max-h-48 overflow-y-auto whitespace-pre-wrap">
                {aiConsentPreview.redactedText}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setAiConsentOpen(false)}
              className="px-4 py-2 text-xs rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmAiPolish()}
              className="px-4 py-2 text-xs font-semibold clay-btn-primary rounded-lg cursor-pointer"
            >
              موافق، تحسين الصياغة الآن
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
