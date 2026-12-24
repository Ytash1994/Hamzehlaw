import React, { useMemo, useState } from 'react';
import { deleteField } from 'firebase/firestore';
import {
  Plus,
  Search,
  FileText,
  ExternalLink,
  Sparkles,
  Trash2,
  Edit2,
  Shield,
  FolderArchive,
  Eye,
  Upload,
  Download,
  Paperclip,
  X,
  Link2,
  ScanText,
} from 'lucide-react';
import type {
  ConfidentialityLevel,
  DocumentAttachmentMeta,
  DocumentCategory,
  LegalDocument,
  ModuleNavigationOptions,
  OfficeDataBundle,
  StorageMode,
  UserProfile,
} from '../types/legal';
import {
  CONFIDENTIALITY_LABELS,
  DOCUMENT_CATEGORY_LABELS,
  formatTimestamp,
  normalizeArabic,
} from '../lib/jordanCatalog';
import {
  addTimelineEvent,
  cleanText,
  formatUserFriendlyError,
  makeSafeId,
  saveEntity,
  softDeleteEntity,
} from '../lib/firestoreService';
import {
  deleteLocalAttachment,
  formatFileSize,
  getLocalAttachment,
  parseAttachmentsJson,
  saveLocalAttachment,
  serializeAttachmentsMeta,
  wouldAttachmentsFit,
} from '../lib/localAttachmentsDb';
import { canSoftDelete } from '../lib/permissions';
import { isSafeHttpUrl, isSafeInlinePreviewMime } from '../lib/exportUtils';
import {
  isSupportedOcrFile,
  MAX_LOCAL_OCR_PDF_PAGES,
  runLocalArabicOcr,
  type LocalOcrProgress,
} from '../lib/localOcr';
import {
  parseExtractedDocumentFields,
  type ParsedDocumentDraft,
} from '../lib/localDocParser';
import {
  ConfirmActionModal,
  EmptyState,
  inputClass,
  labelClass,
  Modal,
  PaginationBar,
  StatusLabel,
  usePagination,
} from '../components/UiPrimitives';

interface DocumentsViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
  onRefresh: () => Promise<void>;
  onOpenCase: (caseId: string) => void;
  onSendDocumentToAi: (docItem: LegalDocument) => void;
  navIntent?: ModuleNavigationOptions | null;
  navIntentNonce?: number;
}

const STORAGE_MODE_LABELS: Record<StorageMode, string> = {
  physical_archive_ref: 'مرفقات محلية آمنة + مرجع ورقي (Spark مجاني)',
  external_link: 'روابط أرشيف سحابي آمن (Drive / OneDrive)',
  firebase_storage: 'Firebase Storage (يتطلب ترقية Blaze)',
};

const AI_STATUS_LABELS: Record<LegalDocument['aiStatus'], string> = {
  never_sent: 'لم يُرسل للذكاء الاصطناعي',
  analyzed_redacted: 'تم تحليله (مع إخفاء الهوية)',
  analyzed_with_consent: 'تم تحليله بموافقة صريحة',
};

const MAX_ATTACHMENTS_PER_DOC = 15;
const MAX_SINGLE_FILE_BYTES = 25 * 1024 * 1024;

interface PendingLocalUpload {
  id: string;
  file: File;
}

export const DocumentsView: React.FC<DocumentsViewProps> = ({
  user,
  data,
  onRefresh,
  onOpenCase,
  onSendDocumentToAi,
  navIntent,
  navIntentNonce = 0,
}) => {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [confFilter, setConfFilter] = useState<string>('all');
  const [caseFilter, setCaseFilter] = useState<string>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<LegalDocument | null>(null);
  const [previewDoc, setPreviewDoc] = useState<LegalDocument | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LegalDocument | null>(null);
  const [fileAlert, setFileAlert] = useState<string | null>(null);

  // Form fields
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<DocumentCategory>('pleading');
  const [caseId, setCaseId] = useState('');
  const [clientId, setClientId] = useState('');
  const [version, setVersion] = useState(1);
  const [confidentialityLevel, setConfidentialityLevel] = useState<ConfidentialityLevel>('normal');
  const [storageMode, setStorageMode] = useState<StorageMode>('physical_archive_ref');
  const [storagePathOrUrl, setStoragePathOrUrl] = useState('');
  const [fileName, setFileName] = useState('');
  const [extractedTextSummary, setExtractedTextSummary] = useState('');
  const [retentionUntil, setRetentionUntil] = useState('');

  // Multi-attachment state
  const [attachments, setAttachments] = useState<DocumentAttachmentMeta[]>([]);
  const [pendingUploads, setPendingUploads] = useState<PendingLocalUpload[]>([]);
  const [removedLocalIds, setRemovedLocalIds] = useState<string[]>([]);
  const [newLinkName, setNewLinkName] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Local browser-only Arabic OCR state (no data leaves the device)
  const [ocrRunning, setOcrRunning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<LocalOcrProgress | null>(null);
  const [ocrNotice, setOcrNotice] = useState<string | null>(null);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [ocrReview, setOcrReview] = useState<{
    fileName: string;
    draft: ParsedDocumentDraft;
    metaNote: string;
  } | null>(null);

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleRunLocalOcr = async (file: File) => {
    setOcrError(null);
    setOcrNotice(null);
    if (!isSupportedOcrFile(file)) {
      setOcrError(
        'يدعم الاستخراج المحلي ملفات PDF والصور (PNG، JPG، WEBP، BMP، TIFF).'
      );
      return;
    }
    setOcrRunning(true);
    setOcrProgress({ status: 'loading', statusAr: 'جارٍ تجهيز القراءة المحلية...', progress: 5 });
    try {
      const result = await runLocalArabicOcr(file, {
        language: 'ara+eng',
        maxPdfPages: MAX_LOCAL_OCR_PDF_PAGES,
        onProgress: (info) => setOcrProgress(info),
      });
      if (!result.text) {
        setOcrError('لم يتم العثور على نص واضح في الملف. جرّب نسخة أوضح أو بإضاءة أفضل.');
        return;
      }
      const draft = parseExtractedDocumentFields({
        text: result.text,
        fileName: file.name,
        cases: activeCases,
        clients: activeClients,
      });
      const methodNote =
        result.method === 'pdf_text'
          ? 'نص PDF مباشر'
          : result.method === 'hybrid'
          ? `استخراج هجين (دقة ${result.confidence}%)`
          : `OCR محلي (دقة ${result.confidence}%)`;
      const pageNote =
        result.totalPages > 1
          ? ` · ${result.pagesProcessed} من ${result.totalPages} صفحة`
          : '';
      const truncNote = result.truncatedPages
        ? ` · أول ${MAX_LOCAL_OCR_PDF_PAGES} صفحات`
        : '';
      setOcrReview({
        fileName: file.name,
        draft,
        metaNote: `${methodNote}${pageNote}${truncNote}`,
      });
    } catch (err) {
      setOcrError(err instanceof Error ? err.message : 'تعذّر استخراج النص من الملف.');
    } finally {
      setOcrRunning(false);
      setOcrProgress(null);
    }
  };

  const handleDismissReviewField = (
    field: 'title' | 'category' | 'caseId' | 'clientId' | 'extractedTextSummary'
  ) => {
    setOcrReview((prev) => {
      if (!prev) return null;
      const nextDraft: ParsedDocumentDraft = { ...prev.draft };
      if (field === 'caseId') {
        nextDraft.caseId = undefined;
        nextDraft.caseLabel = undefined;
      } else if (field === 'clientId') {
        nextDraft.clientId = undefined;
        nextDraft.clientName = undefined;
      } else if (field === 'extractedTextSummary') {
        nextDraft.extractedTextSummary = '';
      } else if (field === 'title') {
        nextDraft.title = undefined;
      } else if (field === 'category') {
        nextDraft.category = undefined;
      }
      return { ...prev, draft: nextDraft };
    });
  };

  const handleApproveOcrReview = () => {
    if (!ocrReview) return;
    const { draft, fileName: reviewedFileName } = ocrReview;
    const appliedLabels: string[] = [];

    if (draft.title) {
      setTitle(draft.title);
      appliedLabels.push('العنوان');
    }
    if (draft.category) {
      setCategory(draft.category);
      appliedLabels.push('التصنيف');
    }
    if (draft.caseId) {
      setCaseId(draft.caseId);
      appliedLabels.push('القضية');
    }
    if (draft.clientId) {
      setClientId(draft.clientId);
      appliedLabels.push('الموكل');
    }
    if (draft.extractedTextSummary) {
      setExtractedTextSummary((prev) => {
        const merged = prev.trim()
          ? `${prev.trim()}\n\n--- نص مستخرج (${reviewedFileName}) ---\n${draft.extractedTextSummary}`
          : draft.extractedTextSummary;
        return merged.slice(0, 12000);
      });
      appliedLabels.push('النص المفهرس');
    }

    setOcrReview(null);
    if (appliedLabels.length > 0) {
      setOcrNotice(
        `تم اعتماد وتعبئة: ${appliedLabels.join('، ')}. يمكنك تعديل أو إكمال باقي الخانات ثم الحفظ.`
      );
    }
  };

  const canCreate = user.role !== 'accountant';
  const canUseAi = user.role !== 'accountant' && user.role !== 'secretary' && user.canUseAi !== false;

  const activeCases = useMemo(() => data.cases.filter((c) => !c.isDeleted), [data.cases]);
  const activeClients = useMemo(() => data.clients.filter((c) => !c.isDeleted), [data.clients]);

  const filteredDocs = useMemo(() => {
    const q = normalizeArabic(search);
    return data.documents
      .filter((d) => !d.isDeleted)
      .filter((d) => (categoryFilter === 'all' ? true : d.category === categoryFilter))
      .filter((d) => (confFilter === 'all' ? true : d.confidentialityLevel === confFilter))
      .filter((d) => (caseFilter === 'all' ? true : d.caseId === caseFilter))
      .filter((d) => {
        if (!q) return true;
        const attNames = parseAttachmentsJson(d.attachmentsJson)
          .map((a) => a.name)
          .join(' ');
        const haystack = normalizeArabic(
          `${d.title} ${d.caseNumberSnapshot ?? ''} ${d.fileName ?? ''} ${attNames} ${d.storagePathOrUrl ?? ''} ${d.extractedTextSummary ?? ''}`
        );
        return haystack.includes(q);
      });
  }, [data.documents, search, categoryFilter, confFilter, caseFilter]);

  const docsPagination = usePagination(
    filteredDocs,
    20,
    `${search}|${categoryFilter}|${confFilter}|${caseFilter}`
  );

  const allowedConfidentialityOptions: ConfidentialityLevel[] = useMemo(() => {
    if (user.role === 'owner') return ['normal', 'restricted', 'owner_only'];
    if (user.role === 'senior_lawyer' || (user.role === 'second_lawyer' && user.scope === 'all_office')) {
      return ['normal', 'restricted'];
    }
    return ['normal'];
  }, [user.role, user.scope]);

  const openNew = () => {
    setEditing(null);
    setTitle('');
    setCategory('pleading');
    setCaseId('');
    setClientId('');
    setVersion(1);
    setConfidentialityLevel('normal');
    setStorageMode('physical_archive_ref');
    setStoragePathOrUrl('');
    setFileName('');
    setExtractedTextSummary('');
    setRetentionUntil('');
    setAttachments([]);
    setPendingUploads([]);
    setRemovedLocalIds([]);
    setNewLinkName('');
    setNewLinkUrl('');
    setUploadError(null);
    setFormError(null);
    setModalOpen(true);
  };

  const openNewRef = React.useRef(openNew);
  openNewRef.current = openNew;
  const lastHandledNonceRef = React.useRef(0);

  React.useEffect(() => {
    if (!navIntentNonce || !navIntent || navIntentNonce === lastHandledNonceRef.current) return;
    lastHandledNonceRef.current = navIntentNonce;
    if (navIntent.documentsCategory !== undefined) {
      setCategoryFilter(navIntent.documentsCategory);
    }
    if (navIntent.openCreate && canCreate) {
      openNewRef.current();
    }
  }, [navIntentNonce, navIntent, canCreate]);

  const openEdit = (docItem: LegalDocument) => {
    setEditing(docItem);
    setTitle(docItem.title);
    setCategory(docItem.category);
    setCaseId(docItem.caseId ?? '');
    setClientId(docItem.clientId ?? '');
    setVersion(docItem.version || 1);
    setConfidentialityLevel(docItem.confidentialityLevel);
    setStorageMode(docItem.storageMode);
    setStoragePathOrUrl(docItem.storagePathOrUrl ?? '');
    setFileName(docItem.fileName ?? '');
    setExtractedTextSummary(docItem.extractedTextSummary ?? '');
    setRetentionUntil(docItem.retentionUntil ?? '');
    setAttachments(parseAttachmentsJson(docItem.attachmentsJson));
    setPendingUploads([]);
    setRemovedLocalIds([]);
    setNewLinkName('');
    setNewLinkUrl('');
    setUploadError(null);
    setFormError(null);
    setModalOpen(true);
  };

  const handleSelectFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    setUploadError(null);
    const selected = Array.from(e.target.files ?? []);
    if (selected.length === 0) return;

    if (attachments.length + selected.length > MAX_ATTACHMENTS_PER_DOC) {
      setUploadError(`الحد الأقصى هو ${MAX_ATTACHMENTS_PER_DOC} مرفقاً لكل مستند.`);
      e.target.value = '';
      return;
    }

    const newMetas: DocumentAttachmentMeta[] = [];
    const newUploads: PendingLocalUpload[] = [];

    for (const file of selected) {
      if (file.size > MAX_SINGLE_FILE_BYTES) {
        setUploadError(`الملف «${file.name}» يتجاوز الحد المسموح به (25 ميجابايت للملف الواحد).`);
        continue;
      }
      const id = makeSafeId('att');
      newMetas.push({
        id,
        name: cleanText(file.name, 140),
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        storageKind: 'local_device',
      });
      newUploads.push({ id, file });
    }

    if (newMetas.length > 0) {
      if (!wouldAttachmentsFit([...attachments, ...newMetas])) {
        setUploadError('تم تجاوز الحد الأقصى لبيانات أسماء المرفقات. يُرجى تقليل عدد المرفقات أو تقصير أسمائها.');
        e.target.value = '';
        return;
      }
      setAttachments((prev) => [...prev, ...newMetas]);
      setPendingUploads((prev) => [...prev, ...newUploads]);
      if (!title.trim() && newMetas.length === 1) {
        setTitle(newMetas[0].name.replace(/\.[^.]+$/, ''));
      }
      if (!fileName.trim()) {
        setFileName(newMetas[0].name);
      }
    }
    e.target.value = '';
  };

  const handleAddExternalLinkAttachment = () => {
    setUploadError(null);
    const trimmedUrl = newLinkUrl.trim();
    if (!trimmedUrl) return;
    if (!isSafeHttpUrl(trimmedUrl)) {
      setUploadError('يُرجى إدخال رابط صحيح يبدأ بـ https:// أو http://');
      return;
    }
    if (attachments.length >= MAX_ATTACHMENTS_PER_DOC) {
      setUploadError(`الحد الأقصى هو ${MAX_ATTACHMENTS_PER_DOC} مرفقاً لكل مستند.`);
      return;
    }
    const meta: DocumentAttachmentMeta = {
      id: makeSafeId('lnk'),
      name: cleanText(newLinkName.trim() || 'رابط مرفق سحابي', 140),
      mimeType: 'text/uri-list',
      sizeBytes: 0,
      storageKind: 'external_link',
      externalUrl: cleanText(trimmedUrl, 450),
    };
    if (!wouldAttachmentsFit([...attachments, meta])) {
      setUploadError('تم تجاوز الحد الأقصى لبيانات المرفقات والروابط لهذا المستند.');
      return;
    }
    setAttachments((prev) => [...prev, meta]);
    setNewLinkName('');
    setNewLinkUrl('');
  };

  const handleRemoveAttachment = (att: DocumentAttachmentMeta) => {
    setAttachments((prev) => prev.filter((item) => item.id !== att.id));
    setPendingUploads((prev) => prev.filter((item) => item.id !== att.id));
    if (att.storageKind === 'local_device') {
      setRemovedLocalIds((prev) => [...prev, att.id]);
    }
  };

  const handleDownloadOrOpenAttachment = async (att: DocumentAttachmentMeta, openInTab: boolean) => {
    setFileAlert(null);
    if (att.storageKind === 'external_link') {
      if (isSafeHttpUrl(att.externalUrl)) {
        const a = document.createElement('a');
        a.href = att.externalUrl!;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } else {
        setFileAlert('الرابط الخارجي المسجّل غير صالح أو يستخدم بروتوكولاً غير آمن.');
      }
      return;
    }
    try {
      const stored = await getLocalAttachment(att.id);
      if (!stored) {
        setFileAlert(
          `الملف «${att.name}» محفوظ في المخزن المحلي للجهاز الذي رُفع منه فقط (وضع Spark المجاني بدون Firebase Storage). أعد رفعه على هذا الجهاز أو أضف له رابط Drive/OneDrive لمشاركته بين الأجهزة.`
        );
        return;
      }
      const canPreviewInline = openInTab && isSafeInlinePreviewMime(stored.mimeType || att.mimeType);
      const url = URL.createObjectURL(stored.blob);
      const a = document.createElement('a');
      a.href = url;
      a.style.display = 'none';
      if (canPreviewInline) {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      } else {
        a.download = stored.name || att.name;
      }
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), canPreviewInline ? 60_000 : 10_000);
    } catch {
      setFileAlert('تعذّر فتح أو تحميل المرفق من المخزن المحلي للمتصفح.');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setFormError('يُرجى إدخال عنوان المستند.');
      return;
    }
    if (!wouldAttachmentsFit(attachments)) {
      setFormError('تجاوزت قائمة المرفقات الحد الأقصى للحجم المسموح. يُرجى تقليل عدد المرفقات أو تقصير الروابط.');
      return;
    }
    setSaving(true);
    setFormError(null);
    const uploadedNowIds: string[] = [];
    try {
      // Save newly added local files in IndexedDB (auto-compressing raster images to WebP)
      const optimizedAttachments = attachments.map((a) => ({ ...a }));
      for (const up of pendingUploads) {
        const savedMeta = await saveLocalAttachment(up.id, up.file);
        uploadedNowIds.push(up.id);
        const idx = optimizedAttachments.findIndex((a) => a.id === up.id);
        if (idx >= 0) {
          optimizedAttachments[idx] = {
            ...optimizedAttachments[idx],
            name: cleanText(savedMeta.name, 140),
            mimeType: savedMeta.mimeType,
            sizeBytes: savedMeta.sizeBytes,
          };
        }
      }

      const isEdit = Boolean(editing);
      const linkedCase = activeCases.find((c) => c.id === caseId);
      const docId = editing ? editing.id : makeSafeId('doc');
      const assignedLawyerId = linkedCase?.assignedLawyerId || user.uid;
      const safeConf: ConfidentialityLevel = allowedConfidentialityOptions.includes(confidentialityLevel)
        ? confidentialityLevel
        : 'normal';

      const attachmentsJson = serializeAttachmentsMeta(optimizedAttachments);
      const effectiveClientId = clientId || linkedCase?.clientId || '';
      const firstFileName = optimizedAttachments[0]?.name || fileName.trim();
      const clearOrOmit = () => (isEdit ? deleteField() : undefined);

      const payload: Record<string, unknown> = {
        caseId: linkedCase?.id || clearOrOmit(),
        caseNumberSnapshot: linkedCase?.caseNumber || clearOrOmit(),
        clientId: effectiveClientId || clearOrOmit(),
        assignedLawyerId,
        title: cleanText(title, 200),
        category,
        version: Math.max(1, Math.min(999, Number(version) || 1)),
        confidentialityLevel: safeConf,
        storageMode: storageMode === 'firebase_storage' ? 'external_link' : storageMode,
        storagePathOrUrl: storagePathOrUrl.trim() ? cleanText(storagePathOrUrl, 600) : clearOrOmit(),
        fileName: firstFileName ? cleanText(firstFileName, 240) : clearOrOmit(),
        attachmentsJson: attachmentsJson ?? clearOrOmit(),
        extractedTextSummary: extractedTextSummary.trim()
          ? cleanText(extractedTextSummary, 12000)
          : clearOrOmit(),
        aiStatus: editing ? editing.aiStatus : 'never_sent',
        retentionUntil: retentionUntil.trim() ? cleanText(retentionUntil, 32) : clearOrOmit(),
        isDeleted: false,
        createdBy: editing ? editing.createdBy : user.uid,
      };

      await saveEntity(
        user,
        'documents',
        docId,
        payload,
        !editing,
        editing
          ? `تعديل بيانات المستند (${attachments.length} مرفقات): ${title}`
          : `تسجيل مستند جديد (${attachments.length} مرفقات): ${title}`
      );

      // Delete removed local files ONLY after Firestore save succeeds
      for (const removedId of removedLocalIds) {
        await deleteLocalAttachment(removedId).catch(() => {});
      }

      if (!editing && linkedCase) {
        await addTimelineEvent(
          user,
          linkedCase.id,
          linkedCase.assignedLawyerId,
          'document_added',
          `إضافة مستند (${DOCUMENT_CATEGORY_LABELS[category]} — ${attachments.length} مرفقات): ${title}`,
          docId
        );
      }

      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      for (const upId of uploadedNowIds) {
        await deleteLocalAttachment(upId).catch(() => {});
      }
      setFormError(formatUserFriendlyError(err, 'تعذّر حفظ المستند والمرفقات. يرجى المحاولة مجدداً.'));
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    setActionError(null);
    try {
      await softDeleteEntity(user, 'documents', deleteTarget.id, deleteTarget.title);
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      setDeleteTarget(null);
      setActionError(formatUserFriendlyError(err, 'تعذّر نقل المستند إلى سلة المحذوفات.'));
    } finally {
      setSaving(false);
    }
  };

  const canEditDoc = (d: LegalDocument) => {
    if (user.role === 'owner') return true;
    if (
      (user.role === 'senior_lawyer' || user.role === 'second_lawyer') &&
      user.scope === 'all_office' &&
      d.confidentialityLevel !== 'owner_only'
    ) {
      return true;
    }
    if (user.role === 'secretary' && d.confidentialityLevel === 'normal') return true;
    return false;
  };

  const previewAttachments = useMemo(
    () => (previewDoc ? parseAttachmentsJson(previewDoc.attachmentsJson) : []),
    [previewDoc]
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">إدارة المستندات والأرشيف</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            رفع وإرفاق عدة ملفات لكل مستند (PDF، صور، Word) مع إمكانية المعاينة والتحميل — بدون رسوم تخزين Blaze.
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg clay-btn-primary transition-colors cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            تسجيل مستند وإرفاق ملفات
          </button>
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

      {/* Spark Storage Notice */}
      <div className="clay-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <FolderArchive className="w-5 h-5 text-[#9E4735] dark:text-[#DF8671] shrink-0 mt-0.5" />
          <div className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            <span className="font-semibold text-slate-900 dark:text-white">
              إرفاق متعدد بوضع Spark المجاني (Zero-Blaze):
            </span>{' '}
            تُحفظ الفهارس وقائمة المرفقات في Firestore مجاناً، وتُخزَّن الملفات المرفوعة محلياً على جهازك (IndexedDB) للتحميل والمعاينة الفورية دون الحاجة لترقية Blaze، مع خيار إضافة روابط سحابية (Drive/OneDrive) للمشاركة بين الأجهزة.
          </div>
        </div>
        <div className="text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
          إجمالي المستندات: {filteredDocs.length}
        </div>
      </div>

      {/* Filters */}
      <div className="clay-card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث بالعنوان، أسماء المرفقات، أو الملخص..."
            className={`${inputClass} pr-9`}
          />
        </div>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className={inputClass}
        >
          <option value="all">جميع التصنيفات</option>
          {(Object.keys(DOCUMENT_CATEGORY_LABELS) as DocumentCategory[]).map((cat) => (
            <option key={cat} value={cat}>
              {DOCUMENT_CATEGORY_LABELS[cat]}
            </option>
          ))}
        </select>

        <select
          value={confFilter}
          onChange={(e) => setConfFilter(e.target.value)}
          className={inputClass}
        >
          <option value="all">جميع مستويات السرية</option>
          {(Object.keys(CONFIDENTIALITY_LABELS) as ConfidentialityLevel[]).map((lvl) => (
            <option key={lvl} value={lvl}>
              {CONFIDENTIALITY_LABELS[lvl]}
            </option>
          ))}
        </select>

        <select
          value={caseFilter}
          onChange={(e) => setCaseFilter(e.target.value)}
          className={inputClass}
        >
          <option value="all">جميع القضايا</option>
          {activeCases.map((c) => (
            <option key={c.id} value={c.id}>
              {c.caseNumber} — {c.title}
            </option>
          ))}
        </select>
      </div>

      {/* Table */}
      {filteredDocs.length === 0 ? (
        <EmptyState
          title="لا توجد مستندات مطابقة"
          description="يمكنك رفع وإرفاق عدة ملفات (PDF، صور، عقود، أحكام) لكل مستند وربطها مباشرة بملف القضية."
          actionLabel={canCreate ? 'تسجيل أول مستند وإرفاق ملفات' : undefined}
          onAction={canCreate ? openNew : undefined}
        />
      ) : (
        <div className="clay-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead className="bg-[#EFE4D8]/65 dark:bg-[#1A161C] border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-xs text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-3 px-4 font-medium">المستند</th>
                  <th className="py-3 px-4 font-medium">التصنيف</th>
                  <th className="py-3 px-4 font-medium">القضية المرتبطة</th>
                  <th className="py-3 px-4 font-medium">المرفقات</th>
                  <th className="py-3 px-4 font-medium">السرية</th>
                  <th className="py-3 px-4 font-medium">الإصدار</th>
                  <th className="py-3 px-4 font-medium">حالة AI</th>
                  <th className="py-3 px-4 font-medium">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
                {docsPagination.pageItems.map((docItem) => {
                  const docAtts = parseAttachmentsJson(docItem.attachmentsJson);
                  return (
                    <tr key={docItem.id} className="hover:bg-[#EFE4D8]/50 dark:hover:bg-[#2F2731]/50">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                          <FileText className="w-4 h-4 text-[#9E4735] dark:text-[#DF8671] shrink-0" />
                          <span>{docItem.title}</span>
                        </div>
                        {docItem.fileName && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono truncate max-w-xs">
                            {docItem.fileName}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300">
                        {DOCUMENT_CATEGORY_LABELS[docItem.category]}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        {docItem.caseId ? (
                          <button
                            type="button"
                            onClick={() => onOpenCase(docItem.caseId!)}
                            className="text-[#9E4735] dark:text-[#DF8671] hover:underline font-medium tabular-nums cursor-pointer"
                          >
                            {docItem.caseNumberSnapshot || 'فتح القضية'}
                          </button>
                        ) : (
                          <span className="text-slate-400">مستند عام</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        {docAtts.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              setFileAlert(null);
                              setPreviewDoc(docItem);
                            }}
                            className="inline-flex items-center gap-1 text-[#9E4735] dark:text-[#DF8671] hover:underline font-semibold cursor-pointer tabular-nums"
                          >
                            <Paperclip className="w-3.5 h-3.5" />
                            {docAtts.length} {docAtts.length === 1 ? 'مرفق' : 'مرفقات'}
                          </button>
                        ) : docItem.storageMode === 'external_link' && isSafeHttpUrl(docItem.storagePathOrUrl) ? (
                          <a
                            href={docItem.storagePathOrUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#9E4735] dark:text-[#DF8671] hover:underline"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            رابط خارجي
                          </a>
                        ) : (
                          <span className="text-slate-400">بدون ملفات</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <StatusLabel
                          tone={
                            docItem.confidentialityLevel === 'owner_only'
                              ? 'danger'
                              : docItem.confidentialityLevel === 'restricted'
                                ? 'warning'
                                : 'neutral'
                          }
                          text={CONFIDENTIALITY_LABELS[docItem.confidentialityLevel]}
                        />
                      </td>
                      <td className="py-3 px-4 text-xs tabular-nums text-slate-600 dark:text-slate-300">
                        v{docItem.version}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <StatusLabel
                          tone={docItem.aiStatus === 'never_sent' ? 'neutral' : 'info'}
                          text={AI_STATUS_LABELS[docItem.aiStatus]}
                        />
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setFileAlert(null);
                              setPreviewDoc(docItem);
                            }}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            title="عرض المرفقات والتفاصيل"
                            aria-label="عرض المرفقات والتفاصيل"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {canUseAi &&
                            docItem.confidentialityLevel !== 'owner_only' &&
                            docItem.category !== 'id_document' && (
                              <button
                                type="button"
                                onClick={() => onSendDocumentToAi(docItem)}
                                className="p-1.5 rounded-lg text-[#9E4735] dark:text-[#DF8671] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                title="فتح في المساعد الذكي (مع المرفقات)"
                                aria-label="فتح المستند في المساعد الذكي"
                              >
                                <Sparkles className="w-4 h-4" />
                              </button>
                            )}
                          {canEditDoc(docItem) && (
                            <button
                              type="button"
                              onClick={() => openEdit(docItem)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              title="تعديل وإضافة مرفقات"
                              aria-label="تعديل المستند والمرفقات"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                          )}
                          {canSoftDelete(user) && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(docItem)}
                              className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                              title="نقل إلى سلة المحذوفات"
                              aria-label="نقل المستند إلى سلة المحذوفات"
                            >
                              <Trash2 className="w-4 h-4" />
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
          <PaginationBar
            page={docsPagination.page}
            totalPages={docsPagination.totalPages}
            totalItems={docsPagination.totalItems}
            pageSize={docsPagination.pageSize}
            onPageChange={docsPagination.setPage}
          />
        </div>
      )}

      {/* Create / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        closeDisabled={saving}
        title={editing ? 'تعديل المستند والمرفقات' : 'تسجيل مستند قانوني وإرفاق ملفات'}
        subtitle="يمكنك رفع عدة ملفات دفعة واحدة أو على دفعات (PDF، صور، Word، نص) وإضافة روابط أرشيف"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {formError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className={labelClass}>عنوان المستند *</label>
              <input
                required
                maxLength={200}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="مثال: حافظة بينات ومستندات الدعوى الحقوقية"
                className={inputClass}
              />
            </div>

            {/* Multi-File Upload Box */}
            <div className="sm:col-span-2 p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                  <Upload className="w-4 h-4 text-[#9E4735] dark:text-[#DF8671]" />
                  إرفاق ملفات من جهازك (متعدد — حتى {MAX_ATTACHMENTS_PER_DOC} مرفقاً)
                </div>
                <span className="text-[11px] text-slate-500 tabular-nums">
                  {attachments.length}/{MAX_ATTACHMENTS_PER_DOC}
                </span>
              </div>

              <input
                type="file"
                multiple
                accept=".pdf,image/*,.doc,.docx,.txt"
                onChange={handleSelectFiles}
                className="block w-full text-xs text-slate-600 dark:text-slate-300 file:ml-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-[#9E4735] file:text-white hover:file:bg-[#853828] cursor-pointer"
              />

              {/* Optional external link attachment adder */}
              <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="text"
                  maxLength={140}
                  value={newLinkName}
                  onChange={(e) => setNewLinkName(e.target.value)}
                  placeholder="اسم الرابط (اختياري)"
                  className={`${inputClass} sm:col-span-4 text-xs py-1.5`}
                />
                <input
                  type="url"
                  maxLength={450}
                  value={newLinkUrl}
                  onChange={(e) => setNewLinkUrl(e.target.value)}
                  placeholder="أو أضف رابط سحابي https://drive.google.com/..."
                  className={`${inputClass} sm:col-span-6 text-xs py-1.5 text-left`}
                  dir="ltr"
                />
                <button
                  type="button"
                  onClick={handleAddExternalLinkAttachment}
                  className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  إضافة رابط
                </button>
              </div>

              {uploadError && (
                <div className="text-xs text-red-600 dark:text-red-400">{uploadError}</div>
              )}

              {attachments.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {attachments.map((att) => (
                    <div
                      key={att.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Paperclip className="w-3.5 h-3.5 text-[#9E4735] dark:text-[#DF8671] shrink-0" />
                        <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                          {att.name}
                        </span>
                        <span className="text-[11px] text-slate-500 shrink-0 tabular-nums">
                          {att.storageKind === 'external_link' ? 'رابط سحابي' : formatFileSize(att.sizeBytes)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveAttachment(att)}
                        className="p-1 rounded text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                        title="إزالة المرفق"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className={labelClass}>تصنيف المستند</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as DocumentCategory)}
                className={inputClass}
              >
                {(Object.keys(DOCUMENT_CATEGORY_LABELS) as DocumentCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    {DOCUMENT_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className={labelClass}>مستوى السرية</label>
              <select
                value={confidentialityLevel}
                onChange={(e) => setConfidentialityLevel(e.target.value as ConfidentialityLevel)}
                className={inputClass}
              >
                {allowedConfidentialityOptions.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {CONFIDENTIALITY_LABELS[lvl]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className={labelClass}>القضية المرتبطة (اختياري)</label>
              <select
                value={caseId}
                onChange={(e) => {
                  setCaseId(e.target.value);
                  const found = activeCases.find((c) => c.id === e.target.value);
                  if (found) setClientId(found.clientId);
                }}
                className={inputClass}
              >
                <option value="">— مستند عام غير مرتبط بقضية —</option>
                {activeCases.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.caseNumber} — {c.title}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className={labelClass}>الموكل المرتبط (اختياري)</label>
              <select
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                className={inputClass}
              >
                <option value="">— غير محدد —</option>
                {activeClients.map((cl) => (
                  <option key={cl.id} value={cl.id}>
                    {cl.fullName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className={labelClass}>موقع الأرشيف الورقي أو المرجع (اختياري)</label>
              <input
                maxLength={600}
                value={storagePathOrUrl}
                onChange={(e) => setStoragePathOrUrl(e.target.value)}
                placeholder="مثال: خزنة القضايا الحقوقية — رف 2 — ملف 14"
                className={inputClass}
              />
            </div>

            <div>
              <label className={labelClass}>رقم الإصدار</label>
              <input
                type="number"
                min={1}
                max={999}
                value={version}
                onChange={(e) => setVersion(Number(e.target.value))}
                className={`${inputClass} tabular-nums`}
              />
            </div>

            <div>
              <label className={labelClass}>تاريخ الاحتفاظ القانوني حتى (اختياري)</label>
              <input
                type="date"
                value={retentionUntil}
                onChange={(e) => setRetentionUntil(e.target.value)}
                className={inputClass}
              />
            </div>

            <div>
              <label className={labelClass}>نوع الأرشفة الرئيسي</label>
              <select
                value={storageMode}
                onChange={(e) => setStorageMode(e.target.value as StorageMode)}
                className={inputClass}
              >
                <option value="physical_archive_ref">مرفقات محلية آمنة + مرجع ورقي</option>
                <option value="external_link">رابط أرشيف خارجي (Drive / OneDrive)</option>
              </select>
            </div>

            <div className="sm:col-span-2 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className={`${labelClass} mb-0`}>
                  ملخص نصي / مقتطفات مفهرسة (تُستخدم في البحث الداخلي)
                </label>
                <label
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                    ocrRunning
                      ? 'opacity-60 cursor-wait bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-500'
                      : 'cursor-pointer bg-[#EFE4D8]/80 dark:bg-[#2A2026] border-[#9E4735]/30 dark:border-[#D2A35A]/30 text-[#9E4735] dark:text-[#E2B976] hover:brightness-95'
                  }`}
                >
                  <ScanText className="w-3.5 h-3.5" />
                  <span>
                    {ocrRunning ? 'جارٍ القراءة...' : 'قراءة من ملف'}
                  </span>
                  <input
                    type="file"
                    accept="application/pdf,.pdf,image/png,image/jpeg,image/webp,image/bmp,image/tiff"
                    disabled={ocrRunning}
                    className="sr-only"
                    onChange={(e) => {
                      const picked = e.target.files?.[0];
                      if (picked) void handleRunLocalOcr(picked);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>

              <div className="text-[11px] text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 shrink-0" />
                <span>
                  معالجة PDF (حتى {MAX_LOCAL_OCR_PDF_PAGES} صفحات) والصور محلياً داخل المتصفح — لا يتم رفع الملف لأي خادم خارجي.
                </span>
              </div>

              {ocrProgress && (
                <div className="space-y-1 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
                    <span>{ocrProgress.statusAr}</span>
                    <span className="tabular-nums font-semibold">{ocrProgress.progress}%</span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                    <div
                      className="h-full bg-[#9E4735] dark:bg-[#D2A35A] transition-all duration-200"
                      style={{ width: `${ocrProgress.progress}%` }}
                    />
                  </div>
                </div>
              )}

              {ocrNotice && (
                <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-[11px] text-emerald-800 dark:text-emerald-300">
                  {ocrNotice}
                </div>
              )}

              {ocrError && (
                <div className="p-2 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-[11px] text-red-700 dark:text-red-300">
                  {ocrError}
                </div>
              )}

              <textarea
                rows={4}
                maxLength={12000}
                value={extractedTextSummary}
                onChange={(e) => setExtractedTextSummary(e.target.value)}
                placeholder="ملخص أبرز بنود المستند أو النص المستخرج عبر OCR..."
                className={inputClass}
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold rounded-lg clay-btn-primary cursor-pointer disabled:opacity-50"
            >
              {saving ? 'جارٍ الحفظ...' : editing ? 'حفظ التعديلات والمرفقات' : 'حفظ المستند والمرفقات'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Compact Auto-Fill Review Popup */}
      <Modal
        open={Boolean(ocrReview)}
        onClose={() => setOcrReview(null)}
        title="تم ملء البيانات — للمراجعة"
        subtitle={
          ocrReview
            ? `${ocrReview.fileName} · ${ocrReview.metaNote}`
            : undefined
        }
      >
        {ocrReview && (
          <div className="space-y-3 text-xs">
            <p className="text-[#5E4E4A] dark:text-[#C8B9AF] leading-relaxed">
              راجع البيانات المستخرجة أدناه. اضغط <strong>×</strong> عند أي خانة لا تريد اعتمادها، ثم اضغط <strong>موافق</strong> لتعبئة النموذج وإكمال أي نقص يدوياً.
            </p>

            {/* Extracted fields with per-field X button */}
            <div className="space-y-2">
              {ocrReview.draft.title && (
                <div className="flex items-start justify-between gap-2 p-2.5 rounded-lg bg-[#FAF6F0] dark:bg-[#1A161C] border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#6E5F5A] dark:text-[#B6A69E]">عنوان المستند</div>
                    <div className="font-bold text-[#2C2422] dark:text-[#F5EDE4] break-words">{ocrReview.draft.title}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDismissReviewField('title')}
                    className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer shrink-0"
                    title="استبعاد العنوان"
                    aria-label="استبعاد العنوان"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {ocrReview.draft.category && (
                <div className="flex items-start justify-between gap-2 p-2.5 rounded-lg bg-[#FAF6F0] dark:bg-[#1A161C] border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#6E5F5A] dark:text-[#B6A69E]">تصنيف المستند</div>
                    <div className="font-bold text-[#2C2422] dark:text-[#F5EDE4]">
                      {DOCUMENT_CATEGORY_LABELS[ocrReview.draft.category]}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDismissReviewField('category')}
                    className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer shrink-0"
                    title="استبعاد التصنيف"
                    aria-label="استبعاد التصنيف"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {ocrReview.draft.caseId && ocrReview.draft.caseLabel && (
                <div className="flex items-start justify-between gap-2 p-2.5 rounded-lg bg-[#FAF6F0] dark:bg-[#1A161C] border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#6E5F5A] dark:text-[#B6A69E]">القضية المرتبطة</div>
                    <div className="font-bold text-[#2C2422] dark:text-[#F5EDE4] break-words">
                      {ocrReview.draft.caseLabel}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDismissReviewField('caseId')}
                    className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer shrink-0"
                    title="استبعاد القضية"
                    aria-label="استبعاد القضية"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {ocrReview.draft.clientId && ocrReview.draft.clientName && (
                <div className="flex items-start justify-between gap-2 p-2.5 rounded-lg bg-[#FAF6F0] dark:bg-[#1A161C] border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#6E5F5A] dark:text-[#B6A69E]">الموكل المرتبط</div>
                    <div className="font-bold text-[#2C2422] dark:text-[#F5EDE4] break-words">
                      {ocrReview.draft.clientName}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDismissReviewField('clientId')}
                    className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer shrink-0"
                    title="استبعاد الموكل"
                    aria-label="استبعاد الموكل"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {ocrReview.draft.extractedTextSummary && (
                <div className="flex items-start justify-between gap-2 p-2.5 rounded-lg bg-[#FAF6F0] dark:bg-[#1A161C] border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15">
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-semibold text-[#6E5F5A] dark:text-[#B6A69E]">
                      النص المفهرس ({ocrReview.draft.extractedTextSummary.length} حرف)
                    </div>
                    <div className="mt-1 max-h-28 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed text-[#2C2422] dark:text-[#E5DAD0]">
                      {ocrReview.draft.extractedTextSummary.slice(0, 600)}
                      {ocrReview.draft.extractedTextSummary.length > 600 ? '...' : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDismissReviewField('extractedTextSummary')}
                    className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer shrink-0"
                    title="استبعاد النص المفهرس"
                    aria-label="استبعاد النص المفهرس"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {!ocrReview.draft.title &&
                !ocrReview.draft.category &&
                !ocrReview.draft.caseId &&
                !ocrReview.draft.clientId &&
                !ocrReview.draft.extractedTextSummary && (
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-500 text-center">
                    تم استبعاد جميع الحقول المستخرجة.
                  </div>
                )}
            </div>

            {/* Missing / Unmatched fields prompt */}
            {ocrReview.draft.missingNotes.length > 0 && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 space-y-1">
                <div className="font-bold text-amber-900 dark:text-amber-200 text-[11px]">
                  بيانات ناقصة أو تحتاج تحققاً منك:
                </div>
                <ul className="list-disc pr-4 space-y-0.5 text-[11px] text-amber-800 dark:text-amber-300">
                  {ocrReview.draft.missingNotes.map((note, idx) => (
                    <li key={idx}>{note}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setOcrReview(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleApproveOcrReview}
                className="px-4 py-2 text-xs font-semibold rounded-lg clay-btn-primary cursor-pointer"
              >
                موافق
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Preview & Download Modal */}
      <Modal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={previewDoc?.title ?? ''}
        subtitle={
          previewDoc
            ? `${DOCUMENT_CATEGORY_LABELS[previewDoc.category]} • الإصدار v${previewDoc.version}`
            : undefined
        }
      >
        {previewDoc && (
          <div className="space-y-4 text-sm">
            {fileAlert && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                {fileAlert}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 p-3.5 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-xs">
              <div>
                <div className="text-slate-500">مستوى السرية</div>
                <div className="font-semibold text-slate-900 dark:text-white mt-0.5 flex items-center gap-1">
                  <Shield className="w-3.5 h-3.5 text-[#9E4735] dark:text-[#DF8671]" />
                  {CONFIDENTIALITY_LABELS[previewDoc.confidentialityLevel]}
                </div>
              </div>
              <div>
                <div className="text-slate-500">حالة الذكاء الاصطناعي</div>
                <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {AI_STATUS_LABELS[previewDoc.aiStatus]}
                </div>
              </div>
              <div>
                <div className="text-slate-500">طريقة الحفظ</div>
                <div className="font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                  {STORAGE_MODE_LABELS[previewDoc.storageMode]}
                </div>
              </div>
              <div>
                <div className="text-slate-500">تاريخ التسجيل</div>
                <div className="font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                  {formatTimestamp(previewDoc.createdAt)}
                </div>
              </div>
            </div>

            {/* Attachments List with Preview & Download */}
            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Paperclip className="w-3.5 h-3.5 text-[#9E4735] dark:text-[#DF8671]" />
                المرفقات والملفات ({previewAttachments.length})
              </div>
              {previewAttachments.length === 0 ? (
                <div className="text-xs text-slate-500 p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                  لا توجد ملفات مرفقة حالياً — يمكنك الضغط على «تعديل» لإرفاق ملف واحد أو عدة ملفات.
                </div>
              ) : (
                <div className="space-y-2">
                  {previewAttachments.map((att) => (
                    <div
                      key={att.id}
                      className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">
                          {att.name}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                          {att.storageKind === 'external_link'
                            ? 'رابط سحابي خارجي'
                            : `ملف محلي • ${formatFileSize(att.sizeBytes)}`}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleDownloadOrOpenAttachment(att, true)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          فتح
                        </button>
                        {att.storageKind === 'local_device' && (
                          <button
                            type="button"
                            onClick={() => void handleDownloadOrOpenAttachment(att, false)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg clay-btn-primary cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            تحميل
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {previewDoc.storagePathOrUrl && (
              <div>
                <div className="text-xs font-medium text-slate-500 mb-1">المرجع / الموقع الورقي</div>
                <div className="text-xs text-slate-800 dark:text-slate-200 bg-[#EFE4D8]/65 dark:bg-[#1A161C] p-2.5 rounded-lg border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                  {previewDoc.storagePathOrUrl}
                </div>
              </div>
            )}

            <div>
              <div className="text-xs font-medium text-slate-500 mb-1">الملخص المفهرس</div>
              <div className="text-xs leading-relaxed text-slate-700 dark:text-slate-300 bg-[#EFE4D8]/65 dark:bg-[#1A161C] p-3.5 rounded-lg border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 whitespace-pre-wrap max-h-60 overflow-y-auto">
                {previewDoc.extractedTextSummary || 'لا يوجد ملخص نصي مسجّل لهذا المستند.'}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              {canUseAi &&
              previewDoc.confidentialityLevel !== 'owner_only' &&
              previewDoc.category !== 'id_document' ? (
                <button
                  type="button"
                  onClick={() => {
                    const target = previewDoc;
                    setPreviewDoc(null);
                    onSendDocumentToAi(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg clay-btn-primary cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  تجهيز للتحليل في المساعد الذكي
                </button>
              ) : (
                <span className="text-[11px] text-slate-400">
                  المستندات السرية للغاية ووثائق الهوية محمية من الإرسال للذكاء الاصطناعي.
                </span>
              )}
              <button
                type="button"
                onClick={() => setPreviewDoc(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmActionModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title="نقل المستند إلى سلة المحذوفات"
        description={`هل تريد نقل المستند «${deleteTarget?.title ?? ''}» إلى سلة المحذوفات؟ يمكن استعادته لاحقاً من الإعدادات.`}
        confirmLabel="نقل إلى السلة"
        danger
        busy={saving}
      />
    </div>
  );
};
