import React, { useEffect, useMemo, useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  Sparkles,
  Upload,
  ShieldAlert,
  ShieldCheck,
  Copy,
  Check,
  Save,
  ExternalLink,
  AlertTriangle,
  History,
  FileText,
  FileDown,
  X,
  Paperclip,
} from 'lucide-react';
import type {
  AiInteraction,
  AiTaskType,
  LegalDocument,
  OfficeDataBundle,
  UserProfile,
} from '../types/legal';
import { auth, db } from '../lib/firebase';
import {
  AI_TASK_LABELS,
  CASE_STATUS_LABELS,
  formatTimestamp,
  timestampToMillis,
  todayIso,
} from '../lib/jordanCatalog';
import {
  addTimelineEvent,
  cleanText,
  formatUserFriendlyError,
  logAudit,
  makeSafeId,
  saveEntity,
} from '../lib/firestoreService';
import {
  blobToBase64,
  formatFileSize,
  getLocalAttachment,
  parseAttachmentsJson,
} from '../lib/localAttachmentsDb';
import { exportLegalDraftToWord, isSafeHttpUrl } from '../lib/exportUtils';
import { canUseAiTask } from '../lib/permissions';
import { redactPiiText } from '../lib/piiRedactor';
import { inputClass, labelClass, Modal, StatusLabel, TableSkeleton } from '../components/UiPrimitives';
import { useCalendarMode } from '../hooks/useCalendarMode';

interface AiAssistantViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
  loadingHistory?: boolean;
  preloadedCaseId?: string | null;
  preloadedDoc?: LegalDocument | null;
  onClearPreload: () => void;
  onRefresh: () => Promise<void>;
}

interface AiApiResult {
  text: string;
  sources: Array<{ title: string; uri: string }>;
  model: string;
  isUnverifiedDraft: boolean;
  piiRedacted: boolean;
}

interface AiAttachmentItem {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataBase64: string;
}

const ALL_TASKS: AiTaskType[] = [
  'summarize_pdf',
  'extract_info',
  'analyze_facts',
  'draft_memo',
  'summarize_judgment',
  'office_search',
  'jordan_legislation',
  'admin_report',
];

const AI_SUPPORTED_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
]);

const MAX_AI_FILES = 5;
const MAX_AI_TOTAL_BYTES = 12 * 1024 * 1024;

export const AiAssistantView: React.FC<AiAssistantViewProps> = ({
  user,
  data,
  loadingHistory = false,
  preloadedCaseId,
  preloadedDoc,
  onClearPreload,
  onRefresh,
}) => {
  const [calendarMode] = useCalendarMode();
  const allowedTasks = useMemo(
    () => ALL_TASKS.filter((t) => canUseAiTask(user, t)),
    [user]
  );

  const [activeTab, setActiveTab] = useState<'workspace' | 'history'>('workspace');
  const [taskType, setTaskType] = useState<AiTaskType>(allowedTasks[0] ?? 'admin_report');
  const [selectedCaseId, setSelectedCaseId] = useState<string>('');
  const [selectedDocId, setSelectedDocId] = useState<string>('');
  const [prompt, setPrompt] = useState('');
  const [manualSourceText, setManualSourceText] = useState('');

  // RAM-only Multi-Attachment state (never persisted to cloud storage)
  const [attachments, setAttachments] = useState<AiAttachmentItem[]>([]);

  // Privacy & Consent Gate
  const requireRedactionByPolicy = data.settings?.aiRequirePiiRedaction !== false;
  const [enablePiiRedaction, setEnablePiiRedaction] = useState<boolean>(true);
  const [consentModalOpen, setConsentModalOpen] = useState(false);
  const [consentChecked, setConsentChecked] = useState(false);
  const [crossBorderAck, setCrossBorderAck] = useState(false);

  // Execution & Result
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<AiApiResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [savedDraftNotice, setSavedDraftNotice] = useState<string | null>(null);
  const [viewingHistory, setViewingHistory] = useState<AiInteraction | null>(null);

  const aiGloballyDisabled = data.settings?.aiEnabled === false;

  const authorizedCases = useMemo(
    () => data.cases.filter((c) => !c.isDeleted && c.confidentialityLevel !== 'owner_only'),
    [data.cases]
  );

  const authorizedDocs = useMemo(
    () =>
      data.documents.filter(
        (d) =>
          !d.isDeleted &&
          d.confidentialityLevel !== 'owner_only' &&
          d.category !== 'id_document'
      ),
    [data.documents]
  );

  useEffect(() => {
    if (preloadedCaseId) {
      setSelectedCaseId(preloadedCaseId);
      if (canUseAiTask(user, 'analyze_facts')) {
        setTaskType('analyze_facts');
      }
      onClearPreload();
    }
  }, [preloadedCaseId, onClearPreload, user]);

  useEffect(() => {
    if (!preloadedDoc) return;
    setSelectedDocId(preloadedDoc.id);
    if (preloadedDoc.caseId) setSelectedCaseId(preloadedDoc.caseId);
    if (preloadedDoc.extractedTextSummary) {
      setManualSourceText(preloadedDoc.extractedTextSummary);
    }
    if (canUseAiTask(user, 'extract_info')) {
      setTaskType('extract_info');
    }

    // Load local attachments from IndexedDB into RAM if present (never auto-sent)
    const docAtts = parseAttachmentsJson(preloadedDoc.attachmentsJson);
    if (docAtts.length > 0) {
      void (async () => {
        const loaded: AiAttachmentItem[] = [];
        let runningBytes = 0;
        for (const meta of docAtts) {
          if (loaded.length >= MAX_AI_FILES) break;
          if (meta.storageKind !== 'local_device') continue;
          if (!AI_SUPPORTED_MIMES.has(meta.mimeType)) continue;
          const stored = await getLocalAttachment(meta.id).catch(() => null);
          if (!stored) continue;
          if (runningBytes + stored.sizeBytes > MAX_AI_TOTAL_BYTES) continue;
          const base64 = await blobToBase64(stored.blob).catch(() => null);
          if (!base64) continue;
          runningBytes += stored.sizeBytes;
          loaded.push({
            id: meta.id,
            name: meta.name,
            mimeType: meta.mimeType,
            sizeBytes: stored.sizeBytes,
            dataBase64: base64,
          });
        }
        if (loaded.length > 0) {
          setAttachments(loaded);
        }
      })();
    }

    onClearPreload();
  }, [preloadedDoc, onClearPreload, user]);

  useEffect(() => {
    if (requireRedactionByPolicy) {
      setEnablePiiRedaction(true);
    }
  }, [requireRedactionByPolicy]);

  const totalAttachmentsBytes = useMemo(
    () => attachments.reduce((sum, a) => sum + a.sizeBytes, 0),
    [attachments]
  );

  const handleFilesSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMsg(null);
    const selectedFiles = Array.from(e.target.files ?? []);
    if (selectedFiles.length === 0) return;

    if (attachments.length + selectedFiles.length > MAX_AI_FILES) {
      setErrorMsg(`الحد الأقصى هو ${MAX_AI_FILES} مرفقات في الطلب الواحد.`);
      e.target.value = '';
      return;
    }

    let runningBytes = totalAttachmentsBytes;
    const added: AiAttachmentItem[] = [];

    for (const file of selectedFiles) {
      const resolvedMime =
        file.type || (file.name.toLowerCase().endsWith('.txt') ? 'text/plain' : 'application/pdf');
      if (!AI_SUPPORTED_MIMES.has(resolvedMime)) {
        setErrorMsg(
          `الملف «${file.name}» غير مدعوم. الأنواع المدعومة للمساعد الذكي: PDF، صور (PNG/JPG/WebP)، وملفات نصية (TXT).`
        );
        continue;
      }
      if (runningBytes + file.size > MAX_AI_TOTAL_BYTES) {
        setErrorMsg('إجمالي حجم المرفقات يتجاوز الحد المسموح به (12 ميجابايت للطلب الواحد).');
        continue;
      }
      try {
        const dataBase64 = await blobToBase64(file);
        runningBytes += file.size;
        added.push({
          id: makeSafeId('aif'),
          name: file.name,
          mimeType: resolvedMime,
          sizeBytes: file.size,
          dataBase64,
        });
      } catch {
        setErrorMsg(`تعذّرت قراءة الملف «${file.name}».`);
      }
    }

    if (added.length > 0) {
      setAttachments((prev) => [...prev, ...added]);
    }
    e.target.value = '';
  };

  const removeAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((item) => item.id !== id));
  };

  const clearAllAttachments = () => {
    setAttachments([]);
  };

  // Assemble authorized context based on selected task
  const assembledRawContext = useMemo(() => {
    const sections: string[] = [];

    if (taskType === 'admin_report') {
      const today = todayIso();
      const activeCases = data.cases.filter((c) => !c.isDeleted);
      const statusCounts: Record<string, number> = {};
      for (const c of activeCases) {
        const label = CASE_STATUS_LABELS[c.status];
        statusCounts[label] = (statusCounts[label] ?? 0) + 1;
      }
      const upcomingHearings = data.hearings.filter(
        (h) => !h.isDeleted && h.status === 'scheduled' && h.hearingDate >= today
      ).length;
      const overdueProcedures = data.procedures.filter(
        (p) => !p.isDeleted && !['completed', 'cancelled'].includes(p.status) && p.dueDate < today
      ).length;
      const statutoryOpen = data.procedures.filter(
        (p) => !p.isDeleted && !['completed', 'cancelled'].includes(p.status) && p.isStatutoryDeadline
      ).length;
      const openTasks = data.tasks.filter(
        (t) => !t.isDeleted && !['done', 'cancelled'].includes(t.status)
      ).length;

      sections.push(
        `إحصائيات تشغيلية مجمّعة لمكتب المحامي حمزه الشرعة (بتاريخ ${today} — بدون بيانات شخصية):\n` +
          `- إجمالي القضايا ضمن النطاق المصرح به: ${activeCases.length}\n` +
          `- توزيع القضايا حسب الحالة: ${
            Object.entries(statusCounts)
              .map(([k, v]) => `${k}: ${v}`)
              .join(' | ') || 'لا توجد قضايا'
          }\n` +
          `- الجلسات القادمة المجدولة: ${upcomingHearings}\n` +
          `- الإجراءات المتأخرة: ${overdueProcedures}\n` +
          `- المدد القانونية الحتمية المفتوحة: ${statutoryOpen}\n` +
          `- المهام المفتوحة: ${openTasks}`
      );
    }

    if (taskType === 'office_search') {
      const caseSnippets = authorizedCases.slice(0, 25).map(
        (c) =>
          `[قضية ${c.caseNumber}] العنوان: ${c.title} | المحكمة: ${c.courtName} | الحالة: ${CASE_STATUS_LABELS[c.status]} | ملخص الوقائع: ${c.factsSummary || 'غير مدوّن'}`
      );
      const docSnippets = authorizedDocs
        .filter((d) => d.extractedTextSummary)
        .slice(0, 25)
        .map(
          (d) =>
            `[مستند: ${d.title} | قضية: ${d.caseNumberSnapshot || 'عام'}] ${d.extractedTextSummary?.slice(0, 600)}`
        );
      sections.push(
        `فهرس ملفات ومستندات المكتب المصرح لك بالاطلاع عليها فقط:\n${[...caseSnippets, ...docSnippets].join('\n')}`
      );
    }

    const allowCaseAndDocContext = taskType !== 'admin_report' && taskType !== 'jordan_legislation';

    if (allowCaseAndDocContext && selectedCaseId) {
      const c = authorizedCases.find((x) => x.id === selectedCaseId);
      if (c) {
        const caseJudgments = data.judgments
          .filter((j) => !j.isDeleted && j.caseId === c.id)
          .map((j) => `حكم رقم ${j.judgmentNumber} (${j.issueDate}): ${j.rulingSummary}`);
        sections.push(
          `بيانات القضية المحددة (${c.caseNumber}):\n` +
            `العنوان: ${c.title}\nالمحكمة: ${c.courtName}\nالدائرة: ${c.chamberName || 'غير محددة'}\n` +
            `ملخص الوقائع: ${c.factsSummary || 'غير مدوّن'}\n` +
            (caseJudgments.length > 0 ? `الأحكام المسجّلة:\n${caseJudgments.join('\n')}` : '')
        );
      }
    }

    if (allowCaseAndDocContext && selectedDocId) {
      const d = authorizedDocs.find((x) => x.id === selectedDocId);
      if (d) {
        sections.push(
          `المستند المرفق من أرشيف المكتب (${d.title}):\n${d.extractedTextSummary || 'لا يوجد ملخص نصي مفهرس.'}`
        );
      }
    }

    if (allowCaseAndDocContext && manualSourceText.trim()) {
      sections.push(`نص إضافي مرفق من المستخدم:\n${manualSourceText.trim()}`);
    }

    return sections.join('\n\n---\n\n');
  }, [taskType, data, authorizedCases, authorizedDocs, selectedCaseId, selectedDocId, manualSourceText]);

  const redactionPreview = useMemo(() => {
    const combinedInput = [prompt.trim(), assembledRawContext].filter(Boolean).join('\n\n');
    if (!enablePiiRedaction) {
      return {
        redactedPrompt: prompt.trim(),
        redactedContext: assembledRawContext,
        redactionCount: 0,
        replacements: [] as Array<{ placeholder: string; category: string }>,
        previewText: combinedInput,
      };
    }
    const pRes = redactPiiText(prompt.trim(), data.clients, data.opponents);
    const cRes = redactPiiText(assembledRawContext, data.clients, data.opponents);
    return {
      redactedPrompt: pRes.redactedText,
      redactedContext: cRes.redactedText,
      redactionCount: pRes.redactionCount + cRes.redactionCount,
      replacements: [...pRes.replacements, ...cRes.replacements],
      previewText: [pRes.redactedText, cRes.redactedText].filter(Boolean).join('\n\n'),
    };
  }, [prompt, assembledRawContext, enablePiiRedaction, data.clients, data.opponents]);

  const openConsentGate = () => {
    setErrorMsg(null);
    if (aiGloballyDisabled) {
      setErrorMsg('تم إيقاف المساعد القانوني الذكي حالياً من إعدادات المكتب.');
      return;
    }
    const effectiveAttachmentsCount = taskType === 'admin_report' ? 0 : attachments.length;
    if (!prompt.trim() && effectiveAttachmentsCount === 0 && !assembledRawContext.trim()) {
      setErrorMsg('يُرجى كتابة طلب واضح أو إرفاق ملف/ملفات أو اختيار قضية/مستند قبل المتابعة.');
      return;
    }
    setConsentChecked(false);
    setCrossBorderAck(false);
    setConsentModalOpen(true);
  };

  const handleConfirmSendToAi = async () => {
    if (!consentChecked || !crossBorderAck) return;
    setConsentModalOpen(false);
    setLoading(true);
    setErrorMsg(null);
    setSavedDraftNotice(null);

    try {
      const currentFbUser = auth.currentUser;
      if (!currentFbUser) {
        throw new Error('انتهت جلسة المصادقة. يُرجى إعادة تسجيل الدخول.');
      }
      const idToken = await currentFbUser.getIdToken();

      const res = await fetch('/api/ai/assist', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          taskType,
          prompt: redactionPreview.redactedPrompt,
          contextText: redactionPreview.redactedContext,
          attachments:
            taskType !== 'admin_report' && attachments.length > 0
              ? attachments.map((a) => ({
                  name: a.name,
                  mimeType: a.mimeType,
                  dataBase64: a.dataBase64,
                }))
              : undefined,
          explicitConsentConfirmed: true,
          piiRedacted: enablePiiRedaction,
          allowWebSearch: data.settings?.aiAllowLegislationWebSearch !== false,
        }),
      });

      const payload = (await res.json()) as Partial<AiApiResult> & { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || 'تعذّر تنفيذ الطلب عبر خادم المساعد الذكي.');
      }

      const apiResult: AiApiResult = {
        text: payload.text || 'لم يتم استلام مخرجات.',
        sources: Array.isArray(payload.sources) ? payload.sources : [],
        model: payload.model || 'gemini-4-hydrogen',
        isUnverifiedDraft: true,
        piiRedacted: Boolean(payload.piiRedacted),
      };
      setResult(apiResult);

      const effectiveAttachments = taskType === 'admin_report' ? [] : attachments;
      const interactionId = makeSafeId('ai');
      const attSummary =
        effectiveAttachments.length > 0 ? ` [${effectiveAttachments.length} مرفقات]` : '';
      const interactionDoc: Record<string, unknown> = {
        userId: user.uid,
        userName: cleanText(user.fullName, 120),
        userRole: user.role,
        taskType,
        piiRedacted: apiResult.piiRedacted,
        explicitConsentConfirmed: true,
        promptSummary: cleanText(
          `${AI_TASK_LABELS[taskType].title}${attSummary}: ${redactionPreview.redactedPrompt || (effectiveAttachments.length > 0 ? `تحليل ${effectiveAttachments.length} مرفقات` : 'تحليل سياق')}`,
          500
        ),
        responseDraftMarkdown: cleanText(apiResult.text, 16000),
        isUnverifiedDraft: true,
        createdAt: serverTimestamp(),
      };
      if (selectedCaseId && taskType !== 'admin_report' && taskType !== 'jordan_legislation') {
        interactionDoc.caseId = cleanText(selectedCaseId, 128);
      }

      await setDoc(doc(db, 'ai_interactions', interactionId), interactionDoc);
      await logAudit(
        user,
        'ai_send',
        'ai_interactions',
        interactionId,
        `استخدام المساعد الذكي (${AI_TASK_LABELS[taskType].title} — ${effectiveAttachments.length} مرفقات) — إخفاء الهوية (تحقق الخادم): ${apiResult.piiRedacted ? 'مفعّل' : 'غير مفعّل'}`
      );
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'حدث خطأ أثناء الاتصال بالمساعد القانوني الذكي.');
    } finally {
      setLoading(false);
    }
  };

  const handleCopyResult = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setErrorMsg('تعذّر النسخ التلقائي إلى الحافظة في هذا المتصفح. يمكنك تحديد النص ونسخه يدوياً.');
    }
  };

  const handleSaveAsDraftDocument = async () => {
    if (!result) return;
    setSavingDraft(true);
    setErrorMsg(null);
    try {
      const linkedCase = authorizedCases.find((c) => c.id === selectedCaseId);
      const docId = makeSafeId('doc');
      const draftTitle = `مسودة ذكاء اصطناعي (غير معتمدة) — ${AI_TASK_LABELS[taskType].title} (${todayIso()})`;

      await saveEntity(
        user,
        'documents',
        docId,
        {
          caseId: linkedCase?.id || undefined,
          caseNumberSnapshot: linkedCase?.caseNumber || undefined,
          clientId: linkedCase?.clientId || undefined,
          assignedLawyerId: linkedCase?.assignedLawyerId || user.uid,
          title: cleanText(draftTitle, 200),
          category: 'ai_draft',
          version: 1,
          confidentialityLevel: 'normal',
          storageMode: 'physical_archive_ref',
          storagePathOrUrl: 'مسودة نصية محفوظة داخل النظام — تتطلب مراجعة المحامي',
          extractedTextSummary: cleanText(
            `[تنبيه إلزامي: مسودة أولية مولّدة بالذكاء الاصطناعي وغير معتمدة قانونياً]\n\n${result.text}`,
            12000
          ),
          aiStatus: result.piiRedacted ? 'analyzed_redacted' : 'analyzed_with_consent',
          isDeleted: false,
          createdBy: user.uid,
        },
        true,
        `حفظ مسودة ذكاء اصطناعي غير معتمدة في المستندات: ${draftTitle}`
      );

      if (linkedCase) {
        await addTimelineEvent(
          user,
          linkedCase.id,
          linkedCase.assignedLawyerId,
          'document_added',
          `حفظ مسودة أولية من المساعد الذكي للمراجعة: ${AI_TASK_LABELS[taskType].title}`,
          docId
        );
      }

      setSavedDraftNotice('تم حفظ المسودة في وحدة المستندات بوسم «مسودة ذكاء اصطناعي غير معتمدة» لمراجعة المحامي.');
      await onRefresh();
    } catch (err) {
      setErrorMsg(formatUserFriendlyError(err, 'تعذّر حفظ المسودة في وحدة المستندات. يرجى المحاولة مجدداً.'));
    } finally {
      setSavingDraft(false);
    }
  };

  const sortedHistory = useMemo(
    () => [...data.aiInteractions].sort((a, b) => timestampToMillis(b.createdAt) - timestampToMillis(a.createdAt)),
    [data.aiInteractions]
  );

  const handleExportWord = (draftMarkdown: string, titleLabel: string, caseIdRef?: string) => {
    const linkedCase = caseIdRef ? data.cases.find((c) => c.id === caseIdRef) : undefined;
    exportLegalDraftToWord({
      officeName: data.settings?.officeName || 'مكتب المحامي حمزه الشرعة',
      officeAddress: data.settings?.address,
      officePhone: data.settings?.phone,
      title: titleLabel,
      caseNumber: linkedCase?.caseNumber,
      draftMarkdown,
      dateIso: todayIso(),
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-[#9E4735] dark:text-[#DF8671]" />
            المساعد القانوني الذكي
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            يدعم إرفاق حتى {MAX_AI_FILES} ملفات معاً (PDF، صور، نصوص) بالذاكرة المؤقتة، مع بوابة موافقة صريحة وإخفاء الهوية.
          </p>
        </div>

        <div className="flex items-center gap-1.5 clay-card-sm p-1 self-start">
          <button
            type="button"
            onClick={() => setActiveTab('workspace')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              activeTab === 'workspace'
                ? 'clay-btn-primary'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            مساحة التحليل والصياغة
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              activeTab === 'history'
                ? 'clay-btn-primary'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            السجل ({sortedHistory.length})
          </button>
        </div>
      </div>

      {/* Permanent Mandatory Guardrails Strip */}
      <div className="bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/60 rounded-xl p-4 flex items-start gap-3">
        <ShieldAlert className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
        <div className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed space-y-1">
          <div className="font-bold">ضوابط الحوكمة والخصوصية الإلزامية (قانون حماية البيانات الشخصية الأردني رقم 24 لسنة 2023):</div>
          <div>
            جميع مخرجات المساعد الذكي هي <strong>مسودات أولية غير معتمدة قانونياً</strong>. لا تُرسل أي بيانات أو ملفات إلا بعد مراجعة إخفاء الهوية (PII Redaction) وتأكيد موافقتك الصريحة في بوابة التحقق.
          </div>
        </div>
      </div>

      {activeTab === 'workspace' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Task Selector Column */}
          <div className="lg:col-span-4 space-y-3">
            <div className="clay-card p-4 space-y-2.5">
              <div className="text-xs font-bold text-slate-700 dark:text-slate-200">اختر المهمة القانونية</div>
              <div className="space-y-1.5">
                {allowedTasks.map((t) => {
                  const active = taskType === t;
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTaskType(t)}
                      className={`w-full text-right p-3 rounded-lg border transition-colors cursor-pointer ${
                        active
                          ? 'clay-btn-primary border-[#9E4735]'
                          : 'bg-slate-50/60 dark:bg-slate-950 border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <div className="text-xs font-bold">{AI_TASK_LABELS[t].title}</div>
                      <div
                        className={`text-[11px] mt-1 leading-relaxed ${
                          active ? 'text-slate-200' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {AI_TASK_LABELS[t].description}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Composer & Result Column */}
          <div className="lg:col-span-8 space-y-5">
            <div className="clay-card p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    {AI_TASK_LABELS[taskType].title}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">{AI_TASK_LABELS[taskType].description}</p>
                </div>
                {taskType === 'jordan_legislation' && (
                  <StatusLabel tone="info" text="مدعوم ببحث مصادر رسمية" />
                )}
              </div>

              {errorMsg && (
                <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-start gap-2 leading-relaxed overflow-hidden">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="break-words min-w-0">{errorMsg}</span>
                </div>
              )}

              {/* Optional Authorized Case & Document Context */}
              {taskType !== 'admin_report' && taskType !== 'jordan_legislation' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={labelClass}>ربط بقضية مصرح بها (اختياري)</label>
                    <select
                      value={selectedCaseId}
                      onChange={(e) => setSelectedCaseId(e.target.value)}
                      className={inputClass}
                    >
                      <option value="">— بدون ربط بقضية —</option>
                      {authorizedCases.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.caseNumber} — {c.title}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelClass}>إرفاق ملخص مستند مصرح به (اختياري)</label>
                    <select
                      value={selectedDocId}
                      onChange={(e) => setSelectedDocId(e.target.value)}
                      className={inputClass}
                    >
                      <option value="">— بدون مستند من الأرشيف —</option>
                      {authorizedDocs.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.title} {d.caseNumberSnapshot ? `(${d.caseNumberSnapshot})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {/* Multi-Attachment RAM-Only Uploader (Available on all tasks except admin_report) */}
              {taskType !== 'admin_report' && (
                <div className="p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                      <Upload className="w-4 h-4 text-[#9E4735] dark:text-[#DF8671]" />
                      إرفاق ملف أو عدة ملفات للتحليل المؤقت بالذاكرة (حتى {MAX_AI_FILES} ملفات — إجمالي 12 ميجابايت)
                    </div>
                    {attachments.length > 0 && (
                      <button
                        type="button"
                        onClick={clearAllAttachments}
                        className="text-xs text-red-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        إزالة الكل ({attachments.length})
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    يدعم ملفات PDF وصور المستندات (PNG / JPG / WebP) والملفات النصية (TXT). لا تُحفظ الملفات في تخزين سحابي وتُحذف من الذاكرة بعد المعالجة.
                  </p>
                  <input
                    type="file"
                    multiple
                    accept="application/pdf,image/png,image/jpeg,image/webp,text/plain"
                    onChange={(e) => void handleFilesSelect(e)}
                    disabled={attachments.length >= MAX_AI_FILES}
                    className="block w-full text-xs text-slate-600 dark:text-slate-300 file:ml-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-[#9E4735] file:text-white hover:file:bg-[#853828] cursor-pointer disabled:opacity-50"
                  />

                  {attachments.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      {attachments.map((att) => (
                        <div
                          key={att.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <FileText className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                              {att.name}
                            </span>
                            <span className="text-[11px] text-slate-500 shrink-0 tabular-nums">
                              ({formatFileSize(att.sizeBytes)})
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeAttachment(att.id)}
                            className="p-1 rounded text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                            title="إزالة المرفق"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        الإجمالي: {attachments.length}/{MAX_AI_FILES} ملفات • {formatFileSize(totalAttachmentsBytes)} / 12 MB
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Prompt */}
              <div>
                <label className={labelClass}>تفاصيل الطلب القانوني / السؤال *</label>
                <textarea
                  rows={4}
                  maxLength={15000}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder={
                    taskType === 'jordan_legislation'
                      ? 'مثال: ما هي المدد القانونية لاستئناف الأحكام الصلحية الحقوقية في قانون أصول المحاكمات المدنية الأردني؟'
                      : taskType === 'draft_memo'
                        ? 'مثال: أعدّ مسودة لائحة جوابية اعتماداً على المرفقات المرفقة...'
                        : 'اكتب التعليمات أو الأسئلة القانونية المحددة حول المرفقات أو القضية...'
                  }
                  className={inputClass}
                />
              </div>

              {/* Optional Manual Text */}
              {taskType !== 'admin_report' && taskType !== 'jordan_legislation' && (
                <div>
                  <label className={labelClass}>نص إضافي للتحليل أو التلخيص (اختياري)</label>
                  <textarea
                    rows={3}
                    maxLength={30000}
                    value={manualSourceText}
                    onChange={(e) => setManualSourceText(e.target.value)}
                    placeholder="يمكنك لصق مقتطفات من عقد أو حكم أو محضر جلسة لتحليلها مع إخفاء الهويات تلقائياً..."
                    className={inputClass}
                  />
                </div>
              )}

              {/* PII Redaction Control */}
              <div className="p-3.5 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enablePiiRedaction}
                      disabled={requireRedactionByPolicy}
                      onChange={(e) => setEnablePiiRedaction(e.target.checked)}
                    />
                    تفعيل إخفاء الهوية والبيانات الشخصية (PII Redaction) قبل الإرسال
                  </label>
                  <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 tabular-nums">
                    عناصر ستُحجب تلقائياً: {redactionPreview.redactionCount}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500">
                  يستبدل المحرك أسماء الموكلين والخصوم المسجّلين، الأرقام الوطنية (10 خانات)، أرقام الهواتف الأردنية، البريد الإلكتروني، وأرقام IBAN برموز مستعارة قبل مغادرة المتصفح.
                </p>
              </div>

              <div className="flex items-center justify-end pt-2">
                <button
                  type="button"
                  onClick={openConsentGate}
                  disabled={loading || aiGloballyDisabled}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg clay-btn-primary transition-colors cursor-pointer disabled:opacity-50"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {loading ? 'جارٍ المعالجة القانونية...' : 'مراجعة الخصوصية والإرسال للمساعد الذكي'}
                </button>
              </div>
            </div>

            {/* Output Panel */}
            {result && (
              <div className="clay-card overflow-hidden">
                <div className="px-5 py-3 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-200">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    مسودة أولية غير معتمدة قانونياً — تتطلب مراجعة المحامي والتحقق من النصوص الرسمية
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyResult()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 cursor-pointer"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? 'تم النسخ' : 'نسخ النص'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleExportWord(result.text, AI_TASK_LABELS[taskType].title, selectedCaseId || undefined)
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#9E4735] dark:text-[#DF8671] hover:bg-[#EFE4D8]/65 dark:hover:bg-[#2F2731]/75 cursor-pointer"
                    >
                      <FileDown className="w-3.5 h-3.5" />
                      تصدير Word
                    </button>
                    {user.role !== 'accountant' && (
                      <button
                        type="button"
                        onClick={() => void handleSaveAsDraftDocument()}
                        disabled={savingDraft}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg clay-btn-primary cursor-pointer disabled:opacity-50"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {savingDraft ? 'جارٍ الحفظ...' : 'حفظ كمسودة في المستندات'}
                      </button>
                    )}
                  </div>
                </div>

                {savedDraftNotice && (
                  <div className="px-5 py-2.5 bg-emerald-50 dark:bg-emerald-950/30 border-b border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-300">
                    {savedDraftNotice}
                  </div>
                )}

                <div className="p-5 whitespace-pre-wrap text-sm leading-7 text-slate-800 dark:text-slate-200">
                  {result.text}
                </div>

                {result.sources.length > 0 && (
                  <div className="px-5 py-4 bg-[#EFE4D8]/65 dark:bg-[#1A161C] border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 space-y-2">
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      المصادر القابلة للتحقق المرتبطة بالرد:
                    </div>
                    <ul className="space-y-1.5">
                      {result.sources
                        .filter((src) => isSafeHttpUrl(src.uri))
                        .map((src, idx) => (
                          <li key={`${src.uri}-${idx}`}>
                            <a
                              href={src.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 text-xs text-[#9E4735] dark:text-[#DF8671] hover:underline break-all"
                            >
                              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                              {src.title}
                            </a>
                          </li>
                        ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* History Tab */
        <div className="clay-card overflow-hidden">
          {loadingHistory && sortedHistory.length === 0 ? (
            <TableSkeleton rows={5} columns={4} label="جارٍ تحميل سجل المساعد الذكي..." />
          ) : sortedHistory.length === 0 ? (
            <div className="p-10 text-center text-xs text-[#574843] dark:text-[#C7B8B0]">
              لا توجد عمليات سابقة مسجّلة للمساعد القانوني الذكي حتى الآن.
            </div>
          ) : (
            <div className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
              {sortedHistory.map((item) => (
                <div
                  key={item.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#EFE4D8]/50 dark:hover:bg-[#2F2731]/50"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        {AI_TASK_LABELS[item.taskType]?.title ?? item.taskType}
                      </span>
                      <StatusLabel
                        tone={item.piiRedacted ? 'success' : 'warning'}
                        text={item.piiRedacted ? 'مع إخفاء الهوية' : 'بموافقة صريحة'}
                      />
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300 truncate max-w-2xl">
                      {item.promptSummary}
                    </div>
                    <div className="text-[11px] text-[#574843] dark:text-[#C7B8B0]">
                      {item.userName || item.userRole} • {formatTimestamp(item.createdAt, calendarMode)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setViewingHistory(item)}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                  >
                    عرض المسودة
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Mandatory Explicit Consent Gate Modal */}
      <Modal
        open={consentModalOpen}
        onClose={() => setConsentModalOpen(false)}
        title="بوابة التحقق والموافقة الصريحة قبل الإرسال"
        subtitle="التزاماً بقانون حماية البيانات الشخصية الأردني رقم 24 لسنة 2023 (المادة 15)"
      >
        <div className="space-y-4">
          <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200 leading-relaxed space-y-1.5">
            <div className="font-bold">تقييم مخاطر النقل عبر الحدود:</div>
            <p>
              سيُعالَج النص والمرفقات الموضحة أدناه عبر خوادم مزود الذكاء الاصطناعي (Google Gemini API) خارج المملكة الأردنية الهاشمية. تأكد من خلوها من أسرار موكلين غير ضرورية أو وثائق هوية حساسة قبل التأكيد.
            </p>
          </div>

          {taskType !== 'admin_report' && attachments.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Paperclip className="w-3.5 h-3.5" />
                المرفقات التي سيتم إرسالها ({attachments.length}):
              </div>
              <div className="space-y-1 max-h-32 overflow-y-auto">
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    className="px-3 py-1.5 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-xs flex justify-between"
                  >
                    <span className="truncate">{att.name}</span>
                    <span className="text-[#574843] dark:text-[#C7B8B0] tabular-nums shrink-0 mr-2">
                      {formatFileSize(att.sizeBytes)}
                    </span>
                  </div>
                ))}
              </div>
              {attachments.some((a) => a.mimeType !== 'text/plain') && (
                <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-[11px] text-red-800 dark:text-red-300 leading-relaxed">
                  <strong>تنبيه خاص بملفات PDF والصور:</strong> محرك إخفاء الهوية الآلي (PII Redaction) يحجب البيانات الشخصية في النصوص فقط ولا يحجب الأسماء أو الأرقام الوطنية داخل صور المستندات أو ملفات PDF المصوّرة؛ يُرجى التحقق منها بصرياً قبل التأكيد.
                </div>
              )}
            </div>
          )}

          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                معاينة النص الفعلي الذي سيُرسل بعد إخفاء الهوية:
              </span>
              <span className="text-emerald-700 dark:text-emerald-400 tabular-nums">
                تم حجب {redactionPreview.redactionCount} عنصر شخصي
              </span>
            </div>
            <div className="p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-xs text-slate-700 dark:text-slate-300 max-h-44 overflow-y-auto whitespace-pre-wrap">
              {redactionPreview.previewText || '(طلب مرفق بملفات فقط)'}
            </div>
          </div>

          <div className="space-y-2.5 pt-1">
            <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                أُقرّ بمراجعتي للنص والمرفقات أعلاه وأمنح موافقة صريحة على إرسالها إلى المساعد الذكي وفق صلاحيتي المهنية.
              </span>
            </label>
            <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={crossBorderAck}
                onChange={(e) => setCrossBorderAck(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                أُدرك أن المخرجات ستكون مسودة أولية غير معتمدة قانونياً وتتطلب تدقيقاً بشرياً والتحقق من النصوص الرسمية قبل الاعتماد.
              </span>
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setConsentModalOpen(false)}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmSendToAi()}
              disabled={!consentChecked || !crossBorderAck}
              className="px-4 py-2 text-xs font-semibold rounded-lg clay-btn-primary cursor-pointer disabled:opacity-40"
            >
              تأكيد الموافقة وإرسال الآن
            </button>
          </div>
        </div>
      </Modal>

      {/* History Viewer Modal */}
      <Modal
        open={Boolean(viewingHistory)}
        onClose={() => setViewingHistory(null)}
        title={viewingHistory ? AI_TASK_LABELS[viewingHistory.taskType]?.title ?? 'مسودة سابقة' : ''}
        subtitle={viewingHistory ? formatTimestamp(viewingHistory.createdAt, calendarMode) : undefined}
        maxWidthClass="max-w-3xl"
      >
        {viewingHistory && (
          <div className="space-y-4">
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs font-semibold text-amber-900 dark:text-amber-200">
              مسودة ذكاء اصطناعي غير معتمدة قانونياً — للرجوع والمراجعة المهنية فقط.
            </div>
            <div className="text-xs text-slate-500">
              ملخص الطلب: <span className="text-slate-800 dark:text-slate-200">{viewingHistory.promptSummary}</span>
            </div>
            <div className="p-4 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-sm leading-7 whitespace-pre-wrap max-h-[55vh] overflow-y-auto">
              {viewingHistory.responseDraftMarkdown}
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() =>
                  handleExportWord(
                    viewingHistory.responseDraftMarkdown,
                    AI_TASK_LABELS[viewingHistory.taskType]?.title ?? 'مسودة قانونية',
                    viewingHistory.caseId
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg clay-btn-primary cursor-pointer"
              >
                <FileDown className="w-3.5 h-3.5" />
                تصدير إلى Word (.doc)
              </button>
              <button
                type="button"
                onClick={() => setViewingHistory(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
