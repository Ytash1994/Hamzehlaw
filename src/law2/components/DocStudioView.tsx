import { useEffect, useMemo, useState } from 'react';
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
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { triggerIsolatedPrint } from '../../lib/exportUtils';
import { JORDAN_CITIES, JORDAN_COURTS, formatJod } from '../../lib/jordanCatalog';
import { redactPiiText } from '../../lib/piiRedactor';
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

interface DocStudioViewProps {
  officeUser: UserProfile | null;
  officeData: OfficeDataBundle | null;
  preloadedInput?: Partial<Law2DraftInput> | null;
  onClearPreload?: () => void;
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

export function DocStudioView({
  officeUser,
  officeData,
  preloadedInput,
  onClearPreload,
}: DocStudioViewProps) {
  const [input, setInput] = useState<Law2DraftInput>(() => createEmptyDraftInput('civil_lawsuit'));
  const [draftText, setDraftText] = useState<string>(() =>
    generateOfficialJordanianDraft(createEmptyDraftInput('civil_lawsuit'))
  );
  const [manualEdited, setManualEdited] = useState(false);
  const [selectedOfficeCaseId, setSelectedOfficeCaseId] = useState('');
  const [copied, setCopied] = useState(false);
  const [aiPolishing, setAiPolishing] = useState(false);
  const [aiAssisted, setAiAssisted] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // Apply preloaded fields (e.g., coming from SMS Parser)
  useEffect(() => {
    if (!preloadedInput) return;
    setInput((prev) => {
      const nextTrack = preloadedInput.track ?? prev.track;
      const merged: Law2DraftInput = {
        ...prev,
        ...preloadedInput,
        track: nextTrack,
        primaryPartyRole:
          preloadedInput.primaryPartyRole ?? MOJ_SERVICE_TRACK_META[nextTrack].defaultPartyRole,
      };
      setDraftText(generateOfficialJordanianDraft(merged));
      setManualEdited(false);
      setAiAssisted(false);
      return merged;
    });
    onClearPreload?.();
  }, [preloadedInput, onClearPreload]);

  // Keep draft synced automatically unless user started hand-editing the right-side document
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

  const handleImportOfficeCase = (caseId: string) => {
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
      : officeData.poas.find((p) => !p.isDeleted && p.clientId === foundCase.clientId && p.status === 'active');
    const latestJudgment = officeData.judgments
      .filter((j) => !j.isDeleted && j.caseId === foundCase.id)
      .sort((a, b) => (b.issueDate || '').localeCompare(a.issueDate || ''))[0];

    const caseParts = foundCase.caseNumber.split('/');
    const parsedNum = caseParts[0] || foundCase.caseNumber;
    const parsedYear =
      caseParts[1] || foundCase.registrationDate?.slice(0, 4) || String(new Date().getFullYear());

    setInput((prev) => ({
      ...prev,
      courtName: foundCase.courtName || prev.courtName,
      caseNumber: parsedNum,
      caseYear: parsedYear,
      claimAmountJod: foundCase.claimAmountJod ?? prev.claimAmountJod,
      primaryPartyName: client?.fullName || foundCase.clientNameSnapshot || prev.primaryPartyName,
      primaryPartyId: client?.nationalOrCommercialId || prev.primaryPartyId,
      primaryPartyAddress:
        [client?.address, client?.city].filter(Boolean).join(' — ') || prev.primaryPartyAddress,
      opposingPartyName:
        opponent?.fullName || foundCase.opponentNamesSnapshot?.[0] || prev.opposingPartyName,
      opposingPartyId: opponent?.nationalOrCommercialId || prev.opposingPartyId,
      opposingPartyAddress: opponent?.address || prev.opposingPartyAddress,
      lawyerName: foundCase.assignedLawyerName || officeUser?.fullName || prev.lawyerName,
      poaNumber: poa?.poaNumber || prev.poaNumber,
      subjectTitle: foundCase.title || prev.subjectTitle,
      factsText: foundCase.factsSummary || prev.factsText,
      judgmentDate: latestJudgment?.issueDate || prev.judgmentDate,
      appealDays: foundCase.courtLevel === 'first_instance' ? 30 : 10,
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

  const handleAiPolish = async () => {
    const fbUser = auth.currentUser;
    if (!fbUser || !officeUser) {
      setAiError('سجّل الدخول في النظام الرئيسي أولاً لتفعيل تحسين الصياغة بالذكاء الاصطناعي.');
      return;
    }
    setAiPolishing(true);
    setAiError(null);
    try {
      const idToken = await fbUser.getIdToken();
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
                createdBy: officeUser.uid,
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
                createdBy: officeUser.uid,
              },
            ]
          : []),
      ];

      const redacted = redactPiiText(draftText, extraClients, extraOpponents);

      const res = await fetch('/api/ai/assist', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          taskType: 'draft_memo',
          prompt:
            `قم بتحسين الصياغة القانونية الأردنية لمسودة "${activeMeta.title}" التالية لتكون محكمة الصياغة ومناسبة للرفع على بوابة وزارة العدل الأردنية، دون اختلاق أي أرقام مواد قانونية، واحتفظ بالرموز المستعارة كما هي.`,
          contextText: redacted.redactedText,
          explicitConsentConfirmed: true,
          piiRedacted: true,
        }),
      });
      const data = (await res.json()) as { text?: string; error?: string };
      if (!res.ok || !data.text) {
        setAiError(data.error || 'تعذّر تحسين الصياغة عبر المساعد الذكي حالياً.');
        return;
      }

      setDraftText(data.text);
      setManualEdited(true);
      setAiAssisted(true);
    } catch {
      setAiError('تعذّر الاتصال بخادم المساعد الذكي. تحقق من الاتصال وحاول مجدداً.');
    } finally {
      setAiPolishing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Action Bar: Office Import + Template Selector */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              استوديو إعداد اللوائح والطلبات الجاهزة للرفع على بوابة وزارة العدل
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              استورد بيانات القضية من مكتبك بضغطة واحدة، افحص أسباب رفض قلم المحكمة قبل الرفع، وحمّل ملف Word جاهزاً للتوقيع والتحويل إلى PDF.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {activeCases.length > 0 ? (
              <select
                value={selectedOfficeCaseId}
                onChange={(e) => handleImportOfficeCase(e.target.value)}
                className="px-3 py-2 text-xs font-medium bg-slate-50 dark:bg-slate-950 border border-[#143354]/40 dark:border-amber-500/40 rounded-lg text-slate-900 dark:text-slate-100 max-w-[260px]"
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
                className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
              >
                تعبئة مثال واقعي للتجربة
              </button>
            )}

            <a
              href={activeMeta.officialUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              بوابة خدمات المحامين
            </a>
          </div>
        </div>

        {/* 7-Template Segmented Selector */}
        <div className="flex flex-wrap gap-1.5 pt-3 border-t border-slate-100 dark:border-slate-800">
          {TRACK_KEYS.map((key) => {
            const active = input.track === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => handleTrackChange(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#143354] text-white'
                    : 'bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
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
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {audit.blockerCount > 0 ? (
                  <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                ) : audit.warningCount > 0 ? (
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                )}
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  مدقق «قبل الرفع» لمنع رفض قلم المحكمة
                </h2>
              </div>
              <span className="text-xs font-mono font-bold tabular-nums text-slate-700 dark:text-slate-300">
                {audit.blockerCount > 0
                  ? `${audit.blockerCount} سبب رفض محتمل`
                  : audit.warningCount > 0
                  ? `${audit.warningCount} تنبيه`
                  : 'جاهز للرفع'}
              </span>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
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
                  <p className="text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                    {f.detail}
                  </p>
                </div>
              ))}
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400">
                التقدير الاسترشادي للرسوم (eFAWATEERcom):
              </span>
              <span className="font-mono font-bold tabular-nums text-[#143354] dark:text-amber-400">
                {formatJod(audit.estimatedFeesJod)}
              </span>
            </div>
          </div>

          {/* Structured Inputs */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              بيانات {activeMeta.title}
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                  المحكمة / الدائرة المختصة
                </label>
                <input
                  list="studio-jordan-courts"
                  value={input.courtName}
                  onChange={(e) => setInput({ ...input, courtName: e.target.value })}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
                <datalist id="studio-jordan-courts">
                  {JORDAN_COURTS.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                  المحافظة
                </label>
                <select
                  value={input.courtGovernorate}
                  onChange={(e) => setInput({ ...input, courtGovernorate: e.target.value })}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  {JORDAN_CITIES.map((city) => (
                    <option key={city} value={city}>
                      {city}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                  قيمة الدعوى / السند (د.أ)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.001"
                  value={input.claimAmountJod || ''}
                  onChange={(e) =>
                    setInput({ ...input, claimAmountJod: Number(e.target.value) || 0 })
                  }
                  placeholder="0.000"
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                  رقم الدعوى (للقضايا القائمة)
                </label>
                <input
                  value={input.caseNumber}
                  onChange={(e) => setInput({ ...input, caseNumber: e.target.value })}
                  placeholder="4821"
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">السنة</label>
                <input
                  value={input.caseYear}
                  onChange={(e) => setInput({ ...input, caseYear: e.target.value })}
                  placeholder="2026"
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>

              {/* Track-Specific Quick Controls */}
              {input.track === 'execution_case' && (
                <>
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                      نوع السند التنفيذي
                    </label>
                    <select
                      value={input.executionInstrumentType}
                      onChange={(e) =>
                        setInput({
                          ...input,
                          executionInstrumentType: e.target.value as ExecutionInstrumentType,
                        })
                      }
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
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
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                      رقم السند / الشيك / الحكم
                    </label>
                    <input
                      value={input.instrumentReference}
                      onChange={(e) => setInput({ ...input, instrumentReference: e.target.value })}
                      placeholder="شيك رقم 004192..."
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  {input.executionInstrumentType === 'court_judgment' && (
                    <label className="sm:col-span-2 inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={input.tarseemCompleted}
                        onChange={(e) => setInput({ ...input, tarseemCompleted: e.target.checked })}
                        className="w-4 h-4 rounded"
                      />
                      تم إتمام «ترسيم الحكم» مسبقاً عبر بوابة وزارة العدل
                    </label>
                  )}
                  {input.executionInstrumentType === 'cheque' && (
                    <label className="sm:col-span-2 inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={input.hasBankReturnSlip}
                        onChange={(e) =>
                          setInput({ ...input, hasBankReturnSlip: e.target.checked })
                        }
                        className="w-4 h-4 rounded"
                      />
                      ورقة الإرجاع البنكي للشيك جاهزة للإرفاق (PDF)
                    </label>
                  )}
                </>
              )}

              {input.track === 'pleading_submission' && (
                <div className="sm:col-span-2">
                  <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                    نوع اللائحة
                  </label>
                  <select
                    value={input.pleadingKind}
                    onChange={(e) =>
                      setInput({ ...input, pleadingKind: e.target.value as PleadingKind })
                    }
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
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
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                      نوع الاستئناف
                    </label>
                    <select
                      value={input.appealTrack}
                      onChange={(e) =>
                        setInput({ ...input, appealTrack: e.target.value as AppealTrackType })
                      }
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    >
                      {(Object.keys(APPEAL_TRACK_LABELS) as AppealTrackType[]).map((k) => (
                        <option key={k} value={k}>
                          {APPEAL_TRACK_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                      تاريخ التفهيم / التبليغ
                    </label>
                    <input
                      type="date"
                      value={input.judgmentDate}
                      onChange={(e) => setInput({ ...input, judgmentDate: e.target.value })}
                      className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                      مدة الطعن القانونية
                    </label>
                    <select
                      value={input.appealDays}
                      onChange={(e) =>
                        setInput({ ...input, appealDays: Number(e.target.value) as 10 | 15 | 30 })
                      }
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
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
                  <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                    تصنيف الطلب الحقوقي
                  </label>
                  <select
                    value={input.motionCategory}
                    onChange={(e) =>
                      setInput({ ...input, motionCategory: e.target.value as MotionCategoryType })
                    }
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    <option value="linked_to_case">طلب مرتبط بدعوى قائمة</option>
                    <option value="independent_motion">طلب مستقل (حجز تحفظي / منع سفر / كشف مستعجل)</option>
                  </select>
                </div>
              )}

              {input.track === 'notary_notifications' && (
                <>
                  <div className="sm:col-span-2">
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                      نوع المعاملة
                    </label>
                    <select
                      value={input.notaryServiceKind}
                      onChange={(e) =>
                        setInput({
                          ...input,
                          notaryServiceKind: e.target.value as NotaryServiceKind,
                        })
                      }
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    >
                      {(Object.keys(NOTARY_SERVICE_LABELS) as NotaryServiceKind[]).map((k) => (
                        <option key={k} value={k}>
                          {NOTARY_SERVICE_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                  {input.notaryServiceKind === 'lift_warrant_kaf_talab' && (
                    <label className="sm:col-span-2 inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={input.hasSettlementReceipt}
                        onChange={(e) =>
                          setInput({ ...input, hasSettlementReceipt: e.target.checked })
                        }
                        className="w-4 h-4 rounded"
                      />
                      وصل السداد أو كتاب المصالحة جاهز للإرفاق
                    </label>
                  )}
                </>
              )}

              {/* Parties */}
              <div>
                <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                  اسم الموكل ({input.primaryPartyRole})
                </label>
                <input
                  value={input.primaryPartyName}
                  onChange={(e) => setInput({ ...input, primaryPartyName: e.target.value })}
                  placeholder="الاسم الرباعي أو اسم الشركة"
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                  الرقم الوطني / المنشأة
                </label>
                <input
                  value={input.primaryPartyId}
                  onChange={(e) => setInput({ ...input, primaryPartyId: e.target.value })}
                  placeholder="9901012345"
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                  اسم الخصم
                </label>
                <input
                  value={input.opposingPartyName}
                  onChange={(e) => setInput({ ...input, opposingPartyName: e.target.value })}
                  placeholder="اسم الخصم الكامل"
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                  رقم الوكالة القضائية
                </label>
                <input
                  value={input.poaNumber}
                  onChange={(e) => setInput({ ...input, poaNumber: e.target.value })}
                  placeholder="ك-2026/..."
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                  موضوع الدعوى / الطلب
                </label>
                <input
                  value={input.subjectTitle}
                  onChange={(e) => setInput({ ...input, subjectTitle: e.target.value })}
                  placeholder="مطالبة مالية / إخلاء مأجور / استئناف حكم..."
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                  الوقائع / أسباب الطعن / مبررات الطلب
                </label>
                <textarea
                  rows={4}
                  value={input.factsText}
                  onChange={(e) => setInput({ ...input, factsText: e.target.value })}
                  placeholder="اكتب نقاط الوقائع الأساسية ليتم إدراجها فوراً في المسودة الجاهزة..."
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 leading-relaxed"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                  المرفقات والبينات (اختياري — يوجد افتراضي جاهز)
                </label>
                <textarea
                  rows={2}
                  value={input.attachmentsList}
                  onChange={(e) => setInput({ ...input, attachmentsList: e.target.value })}
                  placeholder="مثال: عقد الإيجار، كشف الحساب، الإنذار العدلي..."
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Left Column (RTL second): Live Official Court Pleading Preview + Export */}
        <div className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
          {/* Document Action Bar */}
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5 bg-slate-50/70 dark:bg-slate-950/40">
            <div className="flex items-center gap-2 min-w-0">
              <FileText className="w-4 h-4 text-[#143354] dark:text-amber-400 shrink-0" />
              <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                المسودة الرسمية الجاهزة للتوقيع والرفع ({activeMeta.shortTitle})
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {manualEdited && (
                <button
                  type="button"
                  onClick={() => {
                    setManualEdited(false);
                    setAiAssisted(false);
                    setDraftText(generateOfficialJordanianDraft(input));
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  title="إعادة توليد النص من الحقول"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  تحديث
                </button>
              )}

              {officeUser && (
                <button
                  type="button"
                  disabled={aiPolishing}
                  onClick={() => void handleAiPolish()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700/70 bg-amber-50/70 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-950/60 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {aiPolishing ? 'جارٍ التحسين...' : 'تحسين الصياغة بالذكاء الاصطناعي'}
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleCopyDraft()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                {copied ? 'تم النسخ' : 'نسخ'}
              </button>

              <button
                type="button"
                onClick={triggerIsolatedPrint}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                طباعة / PDF
              </button>

              <button
                type="button"
                onClick={handleDownloadWord}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#143354] hover:bg-[#0F2740] rounded-lg transition-colors cursor-pointer"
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
            <div className="px-5 py-2 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-300">
              تم تحسين الصياغة مع إخفاء الهويات تلقائياً قبل الإرسال — يُرجى مراجعة المسودة واعتمادها قانونياً قبل الرفع.
            </div>
          )}

          {/* Editable A4 Legal Sheet */}
          <div className="p-5 sm:p-6 bg-slate-50/50 dark:bg-slate-950/30">
            <textarea
              value={draftText}
              onChange={(e) => {
                setDraftText(e.target.value);
                setManualEdited(true);
              }}
              rows={24}
              className="w-full p-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-sm leading-8 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#143354] font-normal"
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
    </div>
  );
}
