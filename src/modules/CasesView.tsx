import React, { useMemo, useState } from 'react';
import { deleteField } from 'firebase/firestore';
import {
  Landmark,
  Plus,
  Search,
  ArrowRight,
  Calendar,
  Scale,
  FileText,
  Gavel,
  MessageSquare,
  Banknote,
  Clock,
  Sparkles,
  Edit2,
  Trash2,
  Upload,
  Paperclip,
  ExternalLink,
  Download,
  Calculator,
  X,
  AlertTriangle,
  MessageCircle,
  Copy,
  Check,
} from 'lucide-react';
import { buildWhatsappReminderUrl } from '../lib/calendarAndWhatsapp';
import type {
  CaseNote,
  CaseStatus,
  CaseType,
  ClientRoleInCase,
  ConfidentialityLevel,
  CourtLevel,
  DocumentAttachmentMeta,
  DocumentCategory,
  FinancialEntryType,
  HearingStatus,
  Judgment,
  LegalCase,
  ModuleNavigationOptions,
  NoteVisibility,
  OfficeDataBundle,
  PaymentMethod,
  ProcedureType,
  RulingOutcome,
  RulingType,
  UserProfile,
} from '../types/legal';
import {
  calculateJordanDeadline,
  CASE_STATUS_LABELS,
  CASE_TYPE_LABELS,
  CLIENT_ROLE_LABELS,
  CONFIDENTIALITY_LABELS,
  COURT_LEVEL_LABELS,
  DOCUMENT_CATEGORY_LABELS,
  FINANCIAL_TYPE_LABELS,
  formatIsoDate,
  formatJod,
  formatTimestamp,
  HEARING_STATUS_LABELS,
  JORDAN_COURTS,
  JORDAN_STATUTORY_DEADLINES,
  normalizeArabic,
  NOTE_VISIBILITY_LABELS,
  PAYMENT_METHOD_LABELS,
  PROCEDURE_STATUS_LABELS,
  PROCEDURE_TYPE_LABELS,
  RULING_OUTCOME_LABELS,
  RULING_TYPE_LABELS,
  timestampToMillis,
  todayIso,
  USER_ROLE_LABELS,
} from '../lib/jordanCatalog';
import { useCalendarMode } from '../hooks/useCalendarMode';
import {
  addTimelineEvent,
  cleanText,
  computeNextSequentialCode,
  formatUserFriendlyError,
  makeSafeId,
  saveCaseWithPartySync,
  saveEntity,
  softDeleteCaseWithPartySync,
  softDeleteEntity,
  syncCaseNextHearingDate,
  type OfficeDataSlice,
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
import { isSafeHttpUrl, isSafeInlinePreviewMime, roundJod } from '../lib/exportUtils';
import {
  canAddCourtExpense,
  canCreateCase,
  canCreateClient,
  canEditClient,
  canManageFinances,
  canManagePoas,
  canSoftDelete,
  canViewFinancials,
} from '../lib/permissions';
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
import { FileAutofillPanel } from '../components/FileAutofillPanel';
import {
  QuickAddClientModal,
  QuickAddOpponentModal,
  QuickAddPoaModal,
} from '../components/QuickAddPartyModals';
import { parseCaseAutofill } from '../lib/localDocParser';

interface CasesViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
  selectedCaseId: string | null;
  onSelectCase: (id: string | null) => void;
  onRefresh: (slices?: readonly OfficeDataSlice[]) => Promise<void>;
  onOpenAiForCase: (caseId: string) => void;
  onOpenMojForCase?: (caseId: string) => void;
  onUnsavedDraftChange?: (dirty: boolean) => void;
  discardDraftNonce?: number;
  onEnsureTimelineFresh?: () => void;
  navIntent?: ModuleNavigationOptions | null;
  navIntentNonce?: number;
}

type CaseTab =
  | 'overview'
  | 'hearings'
  | 'procedures'
  | 'documents'
  | 'judgments'
  | 'notes'
  | 'finances'
  | 'timeline';

export const CasesView: React.FC<CasesViewProps> = ({
  user,
  data,
  selectedCaseId,
  onSelectCase,
  onRefresh,
  onOpenAiForCase,
  onOpenMojForCase,
  onUnsavedDraftChange,
  discardDraftNonce = 0,
  onEnsureTimelineFresh,
  navIntent,
  navIntentNonce = 0,
}) => {
  const [calendarMode] = useCalendarMode();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [activeTab, setActiveTab] = useState<CaseTab>('overview');
  const [copiedCaseCard, setCopiedCaseCard] = useState(false);

  React.useEffect(() => {
    if (activeTab === 'timeline' && selectedCaseId) {
      onEnsureTimelineFresh?.();
    }
  }, [activeTab, selectedCaseId, onEnsureTimelineFresh]);

  // Case Create / Edit Modal
  const [caseModalOpen, setCaseModalOpen] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [editingCase, setEditingCase] = useState<LegalCase | null>(null);
  const [caseNumber, setCaseNumber] = useState('');
  const [title, setTitle] = useState('');
  const [caseType, setCaseType] = useState<CaseType>('civil');
  const [courtLevel, setCourtLevel] = useState<CourtLevel>('first_instance');
  const [courtName, setCourtName] = useState(JORDAN_COURTS[2]);
  const [chamberName, setChamberName] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientRole, setClientRole] = useState<ClientRoleInCase>('plaintiff');
  const [selectedAdditionalClientIds, setSelectedAdditionalClientIds] = useState<string[]>([]);
  const [selectedOpponentIds, setSelectedOpponentIds] = useState<string[]>([]);
  const [quickEditClient, setQuickEditClient] = useState<import('../types/legal').Client | null>(null);
  const [quickEditOpponent, setQuickEditOpponent] = useState<import('../types/legal').Opponent | null>(null);
  const [assignedLawyerId, setAssignedLawyerId] = useState(user.uid);
  const [poaId, setPoaId] = useState('');
  const [registrationDate, setRegistrationDate] = useState(todayIso());
  const [status, setStatus] = useState<CaseStatus>('active');
  const [confidentialityLevel, setConfidentialityLevel] = useState<ConfidentialityLevel>('normal');
  const [claimAmountJod, setClaimAmountJod] = useState('');
  const [agreedFeesJod, setAgreedFeesJod] = useState('');
  const [factsSummary, setFactsSummary] = useState('');
  const [saving, setSaving] = useState(false);
  const [caseSyncError, setCaseSyncError] = useState<string | null>(null);
  const [pageSyncError, setPageSyncError] = useState<string | null>(null);
  const [subFormError, setSubFormError] = useState<string | null>(null);
  const [detailActionError, setDetailActionError] = useState<string | null>(null);
  const [syncBaseCase, setSyncBaseCase] = useState<LegalCase | null | undefined>(undefined);
  const [deleteTarget, setDeleteTarget] = useState<LegalCase | null>(null);
  const [subDeleteTarget, setSubDeleteTarget] = useState<{
    collection: 'hearings' | 'procedures' | 'documents' | 'judgments' | 'case_notes';
    id: string;
    label: string;
  } | null>(null);

  // Sub-item modals inside Case Detail
  const [hearingModalOpen, setHearingModalOpen] = useState(false);
  const [hDate, setHDate] = useState(todayIso());
  const [hTime, setHTime] = useState('09:30');
  const [hHall, setHHall] = useState('');
  const [hPurpose, setHPurpose] = useState('');
  const [hStatus, setHStatus] = useState<HearingStatus>('scheduled');
  const [hMinutes, setHMinutes] = useState('');

  const [procModalOpen, setProcModalOpen] = useState(false);
  const [pType, setPType] = useState<ProcedureType>('memorandum');
  const [pTitle, setPTitle] = useState('');
  const [pDesc, setPDesc] = useState('');
  const [pDue, setPDue] = useState(todayIso());
  const [pStatutory, setPStatutory] = useState(false);

  const [docModalOpen, setDocModalOpen] = useState(false);
  const [dTitle, setDTitle] = useState('');
  const [dCategory, setDCategory] = useState<DocumentCategory>('pleading');
  const [dStorageRef, setDStorageRef] = useState('');
  const [dSummary, setDSummary] = useState('');
  const [dPendingFiles, setDPendingFiles] = useState<File[]>([]);
  const [docNotice, setDocNotice] = useState<string | null>(null);

  const [judgModalOpen, setJudgModalOpen] = useState(false);
  const [editingJudgment, setEditingJudgment] = useState<Judgment | null>(null);
  const [jNum, setJNum] = useState('');
  const [jDate, setJDate] = useState(todayIso());
  const [jType, setJType] = useState<RulingType>('contested');
  const [jOutcome, setJOutcome] = useState<RulingOutcome>('favorable');
  const [jSummary, setJSummary] = useState('');
  const [jAppealable, setJAppealable] = useState(true);
  const [jDeadline, setJDeadline] = useState('');
  const [jPresetId, setJPresetId] = useState(JORDAN_STATUTORY_DEADLINES[2].id);
  const [jAutoCreateProc, setJAutoCreateProc] = useState(true);

  const [noteText, setNoteText] = useState('');
  const [noteVisibility, setNoteVisibility] = useState<NoteVisibility>('lawyers_only');
  const [editingNote, setEditingNote] = useState<CaseNote | null>(null);

  const [finModalOpen, setFinModalOpen] = useState(false);
  const [fType, setFType] = useState<FinancialEntryType>('fee_payment');
  const [fAmount, setFAmount] = useState('');
  const [fMethod, setFMethod] = useState<PaymentMethod>('cash');
  const [fReceipt, setFReceipt] = useState('');
  const [fDesc, setFDesc] = useState('');

  // Quick-add nested modals & search inside Case Create/Edit Modal
  const [quickModal, setQuickModal] = useState<'client' | 'opponent' | 'poa' | null>(null);
  const [quickOpponentInitialName, setQuickOpponentInitialName] = useState('');
  const [opponentSearch, setOpponentSearch] = useState('');

  const activeClients = useMemo(() => data.clients.filter((c) => !c.isDeleted), [data.clients]);
  const activeOpponents = useMemo(() => data.opponents.filter((o) => !o.isDeleted), [data.opponents]);
  const filteredModalOpponents = useMemo(() => {
    if (!opponentSearch.trim()) return activeOpponents;
    const q = normalizeArabic(opponentSearch);
    const raw = opponentSearch.trim();
    return activeOpponents.filter(
      (o) =>
        normalizeArabic(o.fullName).includes(q) ||
        (o.nationalOrCommercialId ?? '').includes(raw) ||
        (o.phone ?? '').includes(raw)
    );
  }, [activeOpponents, opponentSearch]);
  const canQuickAddOpponent = user.role !== 'accountant';
  const lawyers = useMemo(
    () =>
      data.users.filter(
        (u) => u.isActive && ['owner', 'senior_lawyer', 'second_lawyer', 'associate_lawyer'].includes(u.role)
      ),
    [data.users]
  );

  // Detect unsaved changes across ALL editable fields in Case create/edit form
  const isCaseFormDirty = useMemo(() => {
    if (!caseModalOpen) return false;
    if (editingCase) {
      const sameIdList = (a: string[], b?: string[]) => {
        const left = [...a].sort().join(',');
        const right = [...(b ?? [])].sort().join(',');
        return left === right;
      };
      return (
        caseNumber.trim() !== (editingCase.caseNumber ?? '') ||
        title.trim() !== (editingCase.title ?? '') ||
        caseType !== editingCase.caseType ||
        courtLevel !== editingCase.courtLevel ||
        courtName !== editingCase.courtName ||
        chamberName.trim() !== (editingCase.chamberName ?? '') ||
        clientId !== editingCase.clientId ||
        clientRole !== editingCase.clientRole ||
        !sameIdList(selectedAdditionalClientIds, editingCase.additionalClientIds) ||
        !sameIdList(selectedOpponentIds, editingCase.opponentIds) ||
        assignedLawyerId !== editingCase.assignedLawyerId ||
        poaId !== (editingCase.poaId ?? '') ||
        registrationDate !== (editingCase.registrationDate ?? '') ||
        status !== editingCase.status ||
        confidentialityLevel !== editingCase.confidentialityLevel ||
        factsSummary.trim() !== (editingCase.factsSummary ?? '') ||
        claimAmountJod !== (editingCase.claimAmountJod != null ? String(editingCase.claimAmountJod) : '') ||
        agreedFeesJod !== (editingCase.agreedFeesJod != null ? String(editingCase.agreedFeesJod) : '')
      );
    }
    return Boolean(
      caseNumber.trim() ||
        title.trim() ||
        chamberName.trim() ||
        factsSummary.trim() ||
        claimAmountJod.trim() ||
        agreedFeesJod.trim() ||
        selectedOpponentIds.length > 0 ||
        selectedAdditionalClientIds.length > 0 ||
        poaId
    );
  }, [
    caseModalOpen,
    editingCase,
    caseNumber,
    title,
    caseType,
    courtLevel,
    courtName,
    chamberName,
    clientId,
    clientRole,
    selectedAdditionalClientIds,
    selectedOpponentIds,
    assignedLawyerId,
    poaId,
    registrationDate,
    status,
    confidentialityLevel,
    factsSummary,
    claimAmountJod,
    agreedFeesJod,
  ]);

  const lastDiscardNonceRef = React.useRef(discardDraftNonce);
  React.useEffect(() => {
    if (discardDraftNonce !== lastDiscardNonceRef.current) {
      lastDiscardNonceRef.current = discardDraftNonce;
      setConfirmDiscardOpen(false);
      setCaseModalOpen(false);
      setEditingCase(null);
      setQuickModal(null);
    }
  }, [discardDraftNonce]);

  React.useEffect(() => {
    onUnsavedDraftChange?.(isCaseFormDirty);
    return () => {
      onUnsavedDraftChange?.(false);
    };
  }, [isCaseFormDirty, onUnsavedDraftChange]);

  React.useEffect(() => {
    if (!isCaseFormDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isCaseFormDirty]);

  const filteredCases = useMemo(
    () =>
      data.cases
        .filter((c) => !c.isDeleted)
        .filter((c) => {
          if (statusFilter === 'all') return true;
          if (statusFilter === 'closed') return c.status === 'closed' || c.status === 'archived';
          return c.status === statusFilter;
        })
        .filter((c) => (typeFilter === 'all' ? true : c.caseType === typeFilter))
        .filter((c) => {
          if (!search.trim()) return true;
          const q = normalizeArabic(search);
          const extraClients = (c.additionalClientNamesSnapshot ?? []).join(' ');
          return (
            normalizeArabic(c.title).includes(q) ||
            normalizeArabic(c.clientNameSnapshot).includes(q) ||
            normalizeArabic(extraClients).includes(q) ||
            normalizeArabic(c.courtName).includes(q) ||
            c.caseNumber.toLowerCase().includes(search.trim().toLowerCase()) ||
            c.internalFileNumber.toLowerCase().includes(search.trim().toLowerCase())
          );
        }),
    [data.cases, search, statusFilter, typeFilter]
  );

  const casesPagination = usePagination(filteredCases, 20, `${search}|${statusFilter}|${typeFilter}`);

  const currentCase = useMemo(
    () => data.cases.find((c) => c.id === selectedCaseId && !c.isDeleted) ?? null,
    [data.cases, selectedCaseId]
  );

  const caseRelated = useMemo(() => {
    if (!currentCase) return null;
    const hearings = data.hearings
      .filter((h) => !h.isDeleted && h.caseId === currentCase.id)
      .sort((a, b) => b.hearingDate.localeCompare(a.hearingDate));
    const procedures = data.procedures
      .filter((p) => !p.isDeleted && p.caseId === currentCase.id)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const documents = data.documents.filter((d) => !d.isDeleted && d.caseId === currentCase.id);
    const judgments = data.judgments.filter((j) => !j.isDeleted && j.caseId === currentCase.id);
    const notes = data.caseNotes.filter((n) => !n.isDeleted && n.caseId === currentCase.id);
    const finances = data.financialEntries.filter((f) => !f.isDeleted && f.caseId === currentCase.id);
    const timeline = data.timeline
      .filter((t) => t.caseId === currentCase.id)
      .sort((a, b) => timestampToMillis(b.occurredAt) - timestampToMillis(a.occurredAt));
    const linkedPoa = currentCase.poaId ? data.poas.find((p) => p.id === currentCase.poaId) : null;

    const agreedFromLedger = roundJod(
      finances.filter((f) => f.entryType === 'fee_agreement').reduce((s, f) => s + f.amountJod, 0)
    );
    const agreed = agreedFromLedger > 0 ? agreedFromLedger : roundJod(currentCase.agreedFeesJod ?? 0);
    const grossPaid = roundJod(
      finances.filter((f) => f.entryType === 'fee_payment').reduce((s, f) => s + f.amountJod, 0)
    );
    const refunds = roundJod(
      finances.filter((f) => f.entryType === 'refund').reduce((s, f) => s + f.amountJod, 0)
    );
    const paid = roundJod(grossPaid - refunds);
    const expenses = roundJod(
      finances.filter((f) => f.entryType === 'court_expense').reduce((s, f) => s + f.amountJod, 0)
    );

    return { hearings, procedures, documents, judgments, notes, finances, timeline, linkedPoa, agreed, paid, expenses };
  }, [currentCase, data]);

  const openNewCase = () => {
    setEditingCase(null);
    setCaseNumber('');
    setTitle('');
    setCaseType('civil');
    setCourtLevel('first_instance');
    setCourtName(JORDAN_COURTS[2]);
    setChamberName('');
    setClientId(activeClients[0]?.id ?? '');
    setClientRole('plaintiff');
    setSelectedAdditionalClientIds([]);
    setSelectedOpponentIds([]);
    setAssignedLawyerId(lawyers[0]?.uid ?? user.uid);
    setPoaId('');
    setRegistrationDate(todayIso());
    setStatus('active');
    setConfidentialityLevel('normal');
    setClaimAmountJod('');
    setAgreedFeesJod('');
    setFactsSummary('');
    setCaseSyncError(null);
    setSyncBaseCase(undefined);
    setQuickModal(null);
    setQuickOpponentInitialName('');
    setOpponentSearch('');
    setCaseModalOpen(true);
  };

  const openNewCaseRef = React.useRef(openNewCase);
  openNewCaseRef.current = openNewCase;
  const lastHandledNonceRef = React.useRef(0);

  React.useEffect(() => {
    if (!navIntentNonce || !navIntent || navIntentNonce === lastHandledNonceRef.current) return;
    lastHandledNonceRef.current = navIntentNonce;
    if (navIntent.casesStatus !== undefined) {
      setStatusFilter(navIntent.casesStatus);
    }
    if (navIntent.openCreate && canCreateCase(user)) {
      openNewCaseRef.current();
    }
  }, [navIntentNonce, navIntent, user]);

  const openEditCase = (c: LegalCase) => {
    setEditingCase(c);
    setCaseNumber(c.caseNumber);
    setTitle(c.title);
    setCaseType(c.caseType);
    setCourtLevel(c.courtLevel);
    setCourtName(c.courtName);
    setChamberName(c.chamberName ?? '');
    setClientId(c.clientId);
    setClientRole(c.clientRole);
    setSelectedAdditionalClientIds((c.additionalClientIds ?? []).filter((id) => id !== c.clientId));
    setSelectedOpponentIds(c.opponentIds ?? []);
    setAssignedLawyerId(c.assignedLawyerId);
    setPoaId(c.poaId ?? '');
    setRegistrationDate(c.registrationDate);
    setStatus(c.status);
    setConfidentialityLevel(c.confidentialityLevel);
    setClaimAmountJod(c.claimAmountJod != null ? String(c.claimAmountJod) : '');
    setAgreedFeesJod(c.agreedFeesJod != null ? String(c.agreedFeesJod) : '');
    setFactsSummary(c.factsSummary ?? '');
    setCaseSyncError(null);
    setSyncBaseCase(undefined);
    setQuickModal(null);
    setQuickOpponentInitialName('');
    setOpponentSearch('');
    setCaseModalOpen(true);
  };

  const toggleAdditionalClientSelection = (extraClientId: string) => {
    if (extraClientId === clientId) return;
    setSelectedAdditionalClientIds((prev) => {
      if (prev.includes(extraClientId)) return prev.filter((id) => id !== extraClientId);
      if (prev.length >= 10) return prev;
      return [...prev, extraClientId];
    });
  };

  const toggleOpponentSelection = (oppId: string) => {
    setSelectedOpponentIds((prev) => {
      if (prev.includes(oppId)) return prev.filter((id) => id !== oppId);
      if (prev.length >= 6) return prev;
      return [...prev, oppId];
    });
  };

  const handleSaveCase = async (e: React.FormEvent) => {
    e.preventDefault();
    const client = activeClients.find((c) => c.id === clientId);
    if (!caseNumber.trim() || !title.trim() || !courtName.trim() || !client || !registrationDate) {
      setCaseSyncError('يُرجى إدخال رقم القضية، العنوان، المحكمة، الموكل، وتاريخ التسجيل بشكل صحيح.');
      return;
    }
    const parsedClaimAmount = claimAmountJod ? Number(claimAmountJod) : 0;
    const parsedAgreedFees = agreedFeesJod ? Number(agreedFeesJod) : 0;
    if (!Number.isFinite(parsedClaimAmount) || parsedClaimAmount < 0 || !Number.isFinite(parsedAgreedFees) || parsedAgreedFees < 0) {
      setCaseSyncError('قيمة المطالبة والأتعاب المتفق عليها يجب أن تكون أرقاماً غير سالبة.');
      return;
    }
    setSaving(true);
    setCaseSyncError(null);
    try {
      const isNew = !editingCase;
      const previousCaseForSync = syncBaseCase !== undefined ? syncBaseCase : editingCase;
      const id = editingCase?.id ?? makeSafeId('case');
      const internalFileNumber =
        editingCase?.internalFileNumber ??
        computeNextSequentialCode(
          'HS',
          data.cases.map((c) => c.internalFileNumber),
          4
        );
      const assigned = lawyers.find((l) => l.uid === assignedLawyerId) ?? user;
      const chosenAdditionalClients = activeClients
        .filter((c) => selectedAdditionalClientIds.includes(c.id) && c.id !== client.id)
        .slice(0, 10);
      const chosenOpponents = activeOpponents.filter((o) => selectedOpponentIds.includes(o.id)).slice(0, 6);

      const safeConfidentiality: ConfidentialityLevel =
        user.role === 'owner'
          ? confidentialityLevel
          : confidentialityLevel === 'owner_only'
            ? 'restricted'
            : confidentialityLevel;

      const baseCaseFields = {
        caseNumber: cleanText(caseNumber, 60),
        internalFileNumber,
        title: cleanText(title, 200),
        caseType,
        courtLevel,
        courtName: cleanText(courtName, 160),
        chamberName: cleanText(chamberName, 120),
        clientId: client.id,
        clientNameSnapshot: cleanText(client.fullName, 160),
        clientRole,
        additionalClientIds: chosenAdditionalClients.map((c) => c.id),
        additionalClientNamesSnapshot: chosenAdditionalClients.map((c) => cleanText(c.fullName, 160)),
        opponentIds: chosenOpponents.map((o) => o.id),
        opponentNamesSnapshot: chosenOpponents.map((o) => cleanText(o.fullName, 160)),
        assignedLawyerId: assigned.uid,
        assignedLawyerName: cleanText(assigned.fullName, 120),
        collaboratorUserIds: editingCase?.collaboratorUserIds ?? [],
        registrationDate,
        status,
        confidentialityLevel: safeConfidentiality,
        claimAmountJod: parsedClaimAmount,
        agreedFeesJod: parsedAgreedFees,
        factsSummary: cleanText(factsSummary, 4000),
        isDeleted: editingCase?.isDeleted ?? false,
        createdBy: editingCase?.createdBy ?? user.uid,
      };

      const casePayload: Record<string, unknown> = {
        ...baseCaseFields,
        ...(poaId ? { poaId } : !isNew ? { poaId: deleteField() } : {}),
      };

      // SEC-02: Atomically save the case TOGETHER with coordination ledgers and linked
      // client/opponent/POA `assignedLawyerIds` inside ONE Firestore `runTransaction`.
      const savedCaseSnapshot: LegalCase = {
        id,
        ...baseCaseFields,
        poaId: poaId || undefined,
      };
      const syncResult = await saveCaseWithPartySync({
        actor: user,
        caseId: id,
        casePayload,
        isNew,
        previousCaseHint: previousCaseForSync ?? null,
        nextCaseSnapshot: savedCaseSnapshot,
        auditSummaryAr: isNew ? `فتح ملف قضية جديد رقم ${caseNumber}: ${title}` : `تحديث ملف القضية رقم ${caseNumber}`,
      });

      if (!syncResult.ok) {
        setSyncBaseCase(previousCaseForSync ?? null);
        setCaseSyncError(
          syncResult.errorMessageAr ||
            'تعذّر حفظ بيانات القضية ومزامنة صلاحيات الوصول على السجلات المرتبطة. لم تكتمل العملية.'
        );
        await onRefresh(['cases', 'clients', 'opponents', 'poas']);
        return;
      }

      // Automatically record matching fee_agreement ledger entry when opening a case with agreed fees
      if (isNew && parsedAgreedFees > 0 && canManageFinances(user)) {
        const finId = makeSafeId('fin');
        await saveEntity(
          user,
          'financial_entries',
          finId,
          {
            entryType: 'fee_agreement' as FinancialEntryType,
            caseId: id,
            caseNumberSnapshot: cleanText(caseNumber, 60),
            clientId: client.id,
            clientNameSnapshot: cleanText(client.fullName, 160),
            amountJod: parsedAgreedFees,
            entryDate: registrationDate || todayIso(),
            paymentMethod: 'other' as PaymentMethod,
            receiptNumber: '',
            description: cleanText(`اتفاقية أتعاب أولية عند فتح ملف القضية ${caseNumber}`, 500),
            isReimbursableByClient: false,
            isDeleted: false,
            createdBy: user.uid,
          },
          true,
          `تسجيل اتفاقية أتعاب تلقائية للقضية ${caseNumber} بمبلغ ${formatJod(parsedAgreedFees)}`
        );
      }

      if (isNew || syncBaseCase === undefined) {
        await addTimelineEvent(
          user,
          id,
          assigned.uid,
          isNew ? 'case_created' : 'status_changed',
          isNew
            ? `فتح ملف القضية (${caseNumber}) أمام ${courtName} للموكل ${client.fullName}`
            : `تحديث بيانات القضية — الحالة الحالية: ${CASE_STATUS_LABELS[status]}`,
          id
        );
      }

      setSyncBaseCase(undefined);
      setCaseSyncError(null);
      setCaseModalOpen(false);
      await onRefresh(
        isNew && parsedAgreedFees > 0
          ? ['cases', 'financialEntries']
          : ['cases']
      );
      if (isNew) {
        onSelectCase(id);
        setActiveTab('overview');
      }
    } catch (err) {
      setCaseSyncError(
        formatUserFriendlyError(
          err,
          'تعذّر حفظ بيانات القضية أو مزامنة صلاحيات الأطراف المرتبطة. يُرجى المحاولة مجدداً.'
        )
      );
    } finally {
      setSaving(false);
    }
  };

  // Case Detail Sub-handlers
  const handleAddHearing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentCase) return;
    if (!hPurpose.trim() || !hDate || !hTime) {
      setSubFormError('يُرجى إدخال تاريخ الجلسة والساعة والغرض من الجلسة.');
      return;
    }
    setSaving(true);
    setSubFormError(null);
    try {
      const id = makeSafeId('hrg');
      await saveEntity(
        user,
        'hearings',
        id,
        {
          caseId: currentCase.id,
          caseNumberSnapshot: currentCase.caseNumber,
          caseTitleSnapshot: currentCase.title,
          clientNameSnapshot: currentCase.clientNameSnapshot,
          courtNameSnapshot: currentCase.courtName,
          assignedLawyerId: currentCase.assignedLawyerId,
          hearingDate: hDate,
          hearingTime: hTime,
          hallOrJudge: cleanText(hHall, 120),
          purpose: cleanText(hPurpose, 300),
          status: hStatus,
          minutesSummary: cleanText(hMinutes, 4000),
          isDeleted: false,
          createdBy: user.uid,
        },
        true,
        `إضافة جلسة بتاريخ ${hDate} للقضية ${currentCase.caseNumber}`
      );
      if (hStatus === 'scheduled' && hDate >= todayIso()) {
        await syncCaseNextHearingDate(currentCase.id, hDate, data.hearings);
      }
      await addTimelineEvent(
        user,
        currentCase.id,
        currentCase.assignedLawyerId,
        'hearing_added',
        `جدولة جلسة بتاريخ ${hDate} الساعة ${hTime} — الغرض: ${hPurpose}`,
        id
      );
      setHearingModalOpen(false);
      setHPurpose('');
      setHMinutes('');
      await onRefresh(
        hStatus === 'scheduled' && hDate >= todayIso()
          ? ['hearings', 'cases']
          : ['hearings']
      );
    } catch (err) {
      setSubFormError(formatUserFriendlyError(err, 'تعذّر حفظ الجلسة. يرجى المحاولة مجدداً.'));
    } finally {
      setSaving(false);
    }
  };

  const handleAddProcedure = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentCase) return;
    if (!pTitle.trim() || !pDue) {
      setSubFormError('يُرجى إدخال عنوان الإجراء والموعد النهائي.');
      return;
    }
    setSaving(true);
    setSubFormError(null);
    try {
      const id = makeSafeId('prc');
      await saveEntity(
        user,
        'procedures',
        id,
        {
          caseId: currentCase.id,
          caseNumberSnapshot: currentCase.caseNumber,
          assignedLawyerId: currentCase.assignedLawyerId,
          procedureType: pType,
          title: cleanText(pTitle, 200),
          description: cleanText(pDesc, 2000),
          dueDate: pDue,
          isStatutoryDeadline: pStatutory,
          status: 'pending',
          isDeleted: false,
          createdBy: user.uid,
        },
        true,
        `إضافة إجراء قانوني للقضية ${currentCase.caseNumber}: ${pTitle}`
      );
      await addTimelineEvent(
        user,
        currentCase.id,
        currentCase.assignedLawyerId,
        'procedure_added',
        `تسجيل إجراء: ${pTitle} (الموعد النهائي: ${pDue})`,
        id
      );
      setProcModalOpen(false);
      setPTitle('');
      setPDesc('');
      await onRefresh(['procedures']);
    } catch (err) {
      setSubFormError(formatUserFriendlyError(err, 'تعذّر حفظ الإجراء القانوني. يرجى المحاولة مجدداً.'));
    } finally {
      setSaving(false);
    }
  };

  const handleCaseFileSelection = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    if (picked.length === 0) return;
    setSubFormError(null);
    const oversized = picked.find((f) => f.size > 25 * 1024 * 1024);
    if (oversized) {
      setSubFormError(`الملف «${oversized.name}» يتجاوز الحد الأقصى المسموح به (25 ميجابايت).`);
    }
    const validFiles = picked.filter((f) => f.size <= 25 * 1024 * 1024);
    setDPendingFiles((prev) => {
      const merged = [...prev];
      for (const f of validFiles) {
        if (merged.length >= 15) break;
        if (!merged.some((x) => x.name === f.name && x.size === f.size)) {
          merged.push(f);
        }
      }
      return merged;
    });
    if (!dTitle.trim() && validFiles[0]) {
      setDTitle(validFiles[0].name.replace(/\.[^.]+$/, ''));
    }
    e.target.value = '';
  };

  const handleOpenCaseAttachment = async (att: DocumentAttachmentMeta, download = false) => {
    setDocNotice(null);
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
        setDocNotice('الرابط الخارجي المسجّل غير صالح أو يستخدم بروتوكولاً غير آمن.');
      }
      return;
    }
    try {
      const stored = await getLocalAttachment(att.id);
      if (!stored) {
        setDocNotice(`الملف «${att.name}» محفوظ محلياً على الجهاز الذي رُفع منه فقط.`);
        return;
      }
      const canPreviewInline = !download && isSafeInlinePreviewMime(stored.mimeType || att.mimeType);
      const url = URL.createObjectURL(stored.blob);
      const a = document.createElement('a');
      a.href = url;
      a.style.display = 'none';
      if (!canPreviewInline) {
        a.download = stored.name || att.name;
      } else {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), canPreviewInline ? 60_000 : 10_000);
    } catch {
      setDocNotice('تعذّر فتح أو تحميل المرفق من المخزن المحلي للمتصفح.');
    }
  };

  const handleAddCaseDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentCase) return;
    if (!dTitle.trim()) {
      setSubFormError('يُرجى إدخال عنوان المستند.');
      return;
    }
    const preparedMetas: Array<{ file: File; meta: DocumentAttachmentMeta }> = dPendingFiles
      .slice(0, 15)
      .map((f) => ({
        file: f,
        meta: {
          id: makeSafeId('att'),
          name: cleanText(f.name, 140),
          mimeType: f.type || 'application/octet-stream',
          sizeBytes: f.size,
          storageKind: 'local_device',
        },
      }));
    const attachmentsMeta = preparedMetas.map((x) => x.meta);
    if (!wouldAttachmentsFit(attachmentsMeta)) {
      setSubFormError('تجاوزت قائمة المرفقات الحد الأقصى للحجم المسموح. يُرجى تقليل عدد الملفات أو تقصير أسمائها.');
      return;
    }
    setSaving(true);
    setSubFormError(null);
    const uploadedIds: string[] = [];
    try {
      const id = makeSafeId('doc');
      for (const item of preparedMetas) {
        const savedMeta = await saveLocalAttachment(item.meta.id, item.file);
        item.meta.name = cleanText(savedMeta.name, 140);
        item.meta.mimeType = savedMeta.mimeType;
        item.meta.sizeBytes = savedMeta.sizeBytes;
        uploadedIds.push(item.meta.id);
      }
      const hasExternalUrl = isSafeHttpUrl(dStorageRef);
      const primaryStorageMode = hasExternalUrl ? 'external_link' : 'physical_archive_ref';

      await saveEntity(
        user,
        'documents',
        id,
        {
          caseId: currentCase.id,
          caseNumberSnapshot: currentCase.caseNumber,
          clientId: currentCase.clientId,
          assignedLawyerId: currentCase.assignedLawyerId,
          title: cleanText(dTitle, 200),
          category: dCategory,
          version: 1,
          confidentialityLevel: 'normal',
          storageMode: primaryStorageMode,
          storagePathOrUrl: cleanText(dStorageRef, 600),
          fileName: attachmentsMeta[0]?.name ? cleanText(attachmentsMeta[0].name, 240) : undefined,
          attachmentsJson: serializeAttachmentsMeta(attachmentsMeta),
          extractedTextSummary: cleanText(dSummary, 12000),
          aiStatus: 'never_sent',
          isDeleted: false,
          createdBy: user.uid,
        },
        true,
        `فهرسة مستند في القضية ${currentCase.caseNumber}: ${dTitle} (${attachmentsMeta.length} مرفق)`
      );
      await addTimelineEvent(
        user,
        currentCase.id,
        currentCase.assignedLawyerId,
        'document_added',
        `إرفاق/فهرسة مستند: ${dTitle} (${DOCUMENT_CATEGORY_LABELS[dCategory]}${attachmentsMeta.length > 0 ? ` — ${attachmentsMeta.length} ملف` : ''})`,
        id
      );
      setDocModalOpen(false);
      setDTitle('');
      setDStorageRef('');
      setDSummary('');
      setDPendingFiles([]);
      await onRefresh(['documents']);
    } catch (err) {
      for (const upId of uploadedIds) {
        await deleteLocalAttachment(upId).catch(() => {});
      }
      setSubFormError(formatUserFriendlyError(err, 'تعذّر حفظ المستند والمرفقات. يرجى المحاولة مجدداً.'));
    } finally {
      setSaving(false);
    }
  };

  const openNewJudgment = () => {
    setEditingJudgment(null);
    setJNum('');
    setJDate(todayIso());
    setJType('contested');
    setJOutcome('favorable');
    setJSummary('');
    setJAppealable(true);
    setJDeadline('');
    setJPresetId(
      currentCase?.courtLevel === 'magistrate'
        ? 'magistrate_appeal_10'
        : currentCase?.courtLevel === 'administrative'
          ? 'admin_court_60'
          : 'first_instance_appeal_30'
    );
    setJAutoCreateProc(true);
    setSubFormError(null);
    setJudgModalOpen(true);
  };

  const openEditJudgment = (j: Judgment) => {
    setEditingJudgment(j);
    setJNum(j.judgmentNumber);
    setJDate(j.issueDate);
    setJType(j.rulingType);
    setJOutcome(j.outcome);
    setJSummary(j.rulingSummary);
    setJAppealable(j.isAppealable);
    setJDeadline(j.appealDeadline ?? '');
    setJAutoCreateProc(false);
    setSubFormError(null);
    setJudgModalOpen(true);
  };

  const handleApplyJudgmentDeadline = () => {
    const preset = JORDAN_STATUTORY_DEADLINES.find((p) => p.id === jPresetId);
    if (!preset) return;
    const calc = calculateJordanDeadline(jDate, preset.days);
    if (calc) setJDeadline(calc.dueDateIso);
  };

  const handleSaveJudgment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentCase) return;
    if (!jNum.trim() || !jSummary.trim() || !jDate) {
      setSubFormError('يُرجى إدخال رقم الحكم وتاريخ الصدور ومنطوق الحكم.');
      return;
    }
    if (jAppealable && jDeadline && jDeadline < jDate) {
      setSubFormError('آخر موعد للطعن لا يمكن أن يكون قبل تاريخ صدور الحكم.');
      return;
    }
    setSaving(true);
    setSubFormError(null);
    try {
      const isNew = !editingJudgment;
      const id = editingJudgment?.id ?? makeSafeId('jdg');
      await saveEntity(
        user,
        'judgments',
        id,
        {
          caseId: currentCase.id,
          assignedLawyerId: currentCase.assignedLawyerId,
          judgmentNumber: cleanText(jNum, 60),
          issueDate: jDate,
          courtName: editingJudgment?.courtName || currentCase.courtName,
          rulingType: jType,
          outcome: jOutcome,
          rulingSummary: cleanText(jSummary, 4000),
          isAppealable: jAppealable,
          appealDeadline: jAppealable ? cleanText(jDeadline, 32) : '',
          isDeleted: editingJudgment?.isDeleted ?? false,
          createdBy: editingJudgment?.createdBy ?? user.uid,
        },
        isNew,
        isNew
          ? `تسجيل حكم رقم ${jNum} في القضية ${currentCase.caseNumber}`
          : `تعديل حكم رقم ${jNum} في القضية ${currentCase.caseNumber}`
      );
      if (isNew) {
        await addTimelineEvent(
          user,
          currentCase.id,
          currentCase.assignedLawyerId,
          'judgment_issued',
          `صدور حكم رقم ${jNum} (${RULING_OUTCOME_LABELS[jOutcome]})`,
          id
        );
        if (jAppealable && jDeadline && jAutoCreateProc) {
          const procId = makeSafeId('prc');
          const preset = JORDAN_STATUTORY_DEADLINES.find((p) => p.id === jPresetId);
          await saveEntity(
            user,
            'procedures',
            procId,
            {
              caseId: currentCase.id,
              caseNumberSnapshot: currentCase.caseNumber,
              assignedLawyerId: currentCase.assignedLawyerId,
              procedureType: 'appeal_deadline' as ProcedureType,
              title: cleanText(`موعد طعن حتمي على الحكم رقم ${jNum}`, 200),
              description: cleanText(
                `تم إنشاؤه تلقائياً عند تسجيل الحكم رقم ${jNum} الصادر بتاريخ ${jDate}.${preset ? ` (${preset.basisAr})` : ''}`,
                2000
              ),
              dueDate: jDeadline,
              isStatutoryDeadline: true,
              status: 'pending',
              isDeleted: false,
              createdBy: user.uid,
            },
            true,
            `إنشاء موعد طعن حتمي تلقائي للحكم ${jNum} بتاريخ ${jDeadline}`
          );
        }
      }
      setJudgModalOpen(false);
      setEditingJudgment(null);
      setJNum('');
      setJSummary('');
      setJDeadline('');
      await onRefresh(
        isNew && jAppealable && jDeadline && jAutoCreateProc
          ? ['judgments', 'procedures']
          : ['judgments']
      );
    } catch (err) {
      setSubFormError(formatUserFriendlyError(err, 'تعذّر حفظ الحكم القضائي. يرجى المحاولة مجدداً.'));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentCase) return;
    if (!noteText.trim()) {
      setDetailActionError('يُرجى كتابة نص الملاحظة قبل الحفظ.');
      return;
    }
    setSaving(true);
    setDetailActionError(null);
    try {
      const isNew = !editingNote;
      const id = editingNote?.id ?? makeSafeId('note');
      const allowedVis: NoteVisibility =
        user.role === 'secretary' ? 'case_team' : user.role === 'owner' ? noteVisibility : noteVisibility === 'owner_only' ? 'lawyers_only' : noteVisibility;
      await saveEntity(
        user,
        'case_notes',
        id,
        {
          caseId: currentCase.id,
          assignedLawyerId: currentCase.assignedLawyerId,
          content: cleanText(noteText, 4000),
          visibility: allowedVis,
          isPinned: editingNote?.isPinned ?? false,
          isDeleted: editingNote?.isDeleted ?? false,
          createdBy: editingNote?.createdBy ?? user.uid,
          createdByName: editingNote?.createdByName ?? user.fullName,
        },
        isNew,
        isNew ? `إضافة ملاحظة على القضية ${currentCase.caseNumber}` : `تعديل ملاحظة على القضية ${currentCase.caseNumber}`
      );
      if (isNew) {
        await addTimelineEvent(
          user,
          currentCase.id,
          currentCase.assignedLawyerId,
          'note_added',
          `إضافة ملاحظة جديدة (${NOTE_VISIBILITY_LABELS[allowedVis]})`,
          id
        );
      }
      setNoteText('');
      setEditingNote(null);
      await onRefresh(['caseNotes']);
    } catch (err) {
      setDetailActionError(formatUserFriendlyError(err, 'تعذّر حفظ الملاحظة. يرجى المحاولة مجدداً.'));
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmSubDelete = async () => {
    if (!subDeleteTarget) return;
    setSaving(true);
    setDetailActionError(null);
    const sliceMap: Record<string, readonly OfficeDataSlice[]> = {
      hearings: ['hearings'],
      procedures: ['procedures'],
      documents: ['documents'],
      judgments: ['judgments'],
      case_notes: ['caseNotes'],
    };
    const refreshSlices = sliceMap[subDeleteTarget.collection];
    try {
      await softDeleteEntity(user, subDeleteTarget.collection, subDeleteTarget.id, subDeleteTarget.label);
      setSubDeleteTarget(null);
      await onRefresh(refreshSlices);
    } catch (err) {
      setSubDeleteTarget(null);
      setDetailActionError(formatUserFriendlyError(err, 'تعذّر نقل السجل إلى سلة المحذوفات.'));
    } finally {
      setSaving(false);
    }
  };

  const handleAddCaseFinance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentCase) return;
    const numericAmount = Number(fAmount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0 || numericAmount > 100000000) {
      setSubFormError('يُرجى إدخال مبلغ صحيح أكبر من صفر وحتى 100,000,000 دينار أردني.');
      return;
    }
    if (!fDesc.trim()) {
      setSubFormError('يُرجى إدخال البيان أو الوصف للقيد المالي.');
      return;
    }
    setSaving(true);
    setSubFormError(null);
    try {
      const id = makeSafeId('fin');
      const finalType: FinancialEntryType = user.role === 'secretary' ? 'court_expense' : fType;
      await saveEntity(
        user,
        'financial_entries',
        id,
        {
          entryType: finalType,
          caseId: currentCase.id,
          caseNumberSnapshot: currentCase.caseNumber,
          clientId: currentCase.clientId,
          clientNameSnapshot: currentCase.clientNameSnapshot,
          amountJod: roundJod(numericAmount),
          entryDate: todayIso(),
          paymentMethod: fMethod,
          receiptNumber: cleanText(fReceipt, 60),
          description: cleanText(fDesc, 500),
          isReimbursableByClient: finalType === 'court_expense',
          isDeleted: false,
          createdBy: user.uid,
        },
        true,
        `قيد مالي (${FINANCIAL_TYPE_LABELS[finalType]}) بمبلغ ${formatJod(Number(fAmount))} للقضية ${currentCase.caseNumber}`
      );
      await addTimelineEvent(
        user,
        currentCase.id,
        currentCase.assignedLawyerId,
        'financial_entry',
        `تسجيل ${FINANCIAL_TYPE_LABELS[finalType]} بمبلغ ${formatJod(Number(fAmount))}`,
        id
      );
      setFinModalOpen(false);
      setFAmount('');
      setFReceipt('');
      setFDesc('');
      await onRefresh(['financialEntries']);
    } catch (err) {
      setSubFormError(formatUserFriendlyError(err, 'تعذّر حفظ القيد المالي. يرجى المحاولة مجدداً.'));
    } finally {
      setSaving(false);
    }
  };

  const forceCloseCaseModal = () => {
    setConfirmDiscardOpen(false);
    setCaseModalOpen(false);
    setCaseSyncError(null);
    setSyncBaseCase(undefined);
    setQuickModal(null);
    setQuickOpponentInitialName('');
    setOpponentSearch('');
  };

  const closeCaseModal = () => {
    if (isCaseFormDirty && !saving) {
      setConfirmDiscardOpen(true);
      return;
    }
    forceCloseCaseModal();
  };

  const handleClientSelectChange = (nextVal: string) => {
    if (nextVal === '__quick_add_client__') {
      setQuickModal('client');
      return;
    }
    setClientId(nextVal);
    if (nextVal) {
      setSelectedAdditionalClientIds((prev) => prev.filter((id) => id !== nextVal));
    }
    if (poaId) {
      const currentPoa = data.poas.find((p) => p.id === poaId);
      if (currentPoa && nextVal && currentPoa.clientId !== nextVal) {
        setPoaId('');
      }
    }
  };

  const handlePoaSelectChange = (nextVal: string) => {
    if (nextVal === '__quick_add_poa__') {
      setQuickModal('poa');
      return;
    }
    setPoaId(nextVal);
  };

  const caseEditorModal = (
    <>
      <Modal
        open={caseModalOpen}
        onClose={closeCaseModal}
        closeDisabled={saving || quickModal !== null || confirmDiscardOpen}
        title={editingCase ? 'تعديل ملف القضية' : 'فتح ملف قضية جديد'}
        maxWidthClass="max-w-3xl"
      >
        <form onSubmit={handleSaveCase} className="space-y-4">
          {caseSyncError && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{caseSyncError}</span>
            </div>
          )}
          <FileAutofillPanel
            hint="اقرأ لائحة الدعوى أو الحكم أو ورقة القضية (PDF أو صور) لتعبئة رقم القضية والعنوان والمحكمة والأطراف والوقائع تلقائياً."
            parseText={(text, primaryFileName) =>
              parseCaseAutofill({
                text,
                fileName: primaryFileName,
                clients: activeClients,
                opponents: activeOpponents,
              })
            }
            onApply={(approved) => {
              if (typeof approved.caseNumber === 'string') setCaseNumber(approved.caseNumber);
              if (typeof approved.title === 'string') setTitle(approved.title);
              if (typeof approved.caseType === 'string') setCaseType(approved.caseType as CaseType);
              if (typeof approved.courtLevel === 'string') setCourtLevel(approved.courtLevel as CourtLevel);
              if (typeof approved.courtName === 'string') setCourtName(approved.courtName);
              if (typeof approved.claimAmountJod === 'string') setClaimAmountJod(approved.claimAmountJod);
              if (typeof approved.registrationDate === 'string') setRegistrationDate(approved.registrationDate);
              if (typeof approved.clientId === 'string') setClientId(approved.clientId);
              if (Array.isArray(approved.opponentIds)) {
                setSelectedOpponentIds(approved.opponentIds.map(String));
              }
              if (typeof approved.factsSummary === 'string') {
                const incoming = approved.factsSummary;
                setFactsSummary((prev) => (prev.trim() ? `${prev.trim()}\n\n${incoming}` : incoming).slice(0, 4000));
              }
            }}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>رقم القضية في المحكمة *</label>
              <input type="text" required maxLength={60} value={caseNumber} onChange={(e) => setCaseNumber(e.target.value)} placeholder="مثال: 1420/2026" className={`${inputClass} font-mono`} />
            </div>
            <div>
              <label className={labelClass}>تاريخ التسجيل *</label>
              <input type="date" required value={registrationDate} onChange={(e) => setRegistrationDate(e.target.value)} className={`${inputClass} font-mono`} />
            </div>
            <div className="sm:col-span-2">
              <label className={labelClass}>عنوان وموضوع القضية *</label>
              <input type="text" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="مثال: مطالبة مالية عن عقد توريد تجاري" className={inputClass} />
            </div>
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="block text-xs font-semibold text-[#4E3F3B] dark:text-[#DFD1C8]">الموكل *</label>
                {canCreateClient(user) && (
                  <button
                    type="button"
                    onClick={() => setQuickModal('client')}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#9E4735] dark:text-[#E5937F] hover:underline cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    موكل جديد
                  </button>
                )}
              </div>
              <select required value={clientId} onChange={(e) => handleClientSelectChange(e.target.value)} className={inputClass}>
                <option value="">اختر الموكل...</option>
                {activeClients.map((c) => (
                  <option key={c.id} value={c.id}>{c.fullName}</option>
                ))}
                {canCreateClient(user) && (
                  <option value="__quick_add_client__">+ إضافة موكل جديد...</option>
                )}
              </select>
            </div>
            <div>
              <label className={labelClass}>صفة الموكل *</label>
              <select value={clientRole} onChange={(e) => setClientRole(e.target.value as ClientRoleInCase)} className={inputClass}>
                {Object.entries(CLIENT_ROLE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            {activeClients.filter((c) => c.id !== clientId).length > 0 && (
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#4E3F3B] dark:text-[#DFD1C8] mb-1.5">
                  موكلون إضافيون في نفس القضية (اختياري — حتى 10
                  {selectedAdditionalClientIds.length > 0 ? ` · المحدد: ${selectedAdditionalClientIds.length}/10` : ''})
                </label>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-2 rounded-xl border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/15 bg-[#FAF4EE]/60 dark:bg-[#1E1918]/50">
                  {activeClients
                    .filter((c) => c.id !== clientId)
                    .map((c) => {
                      const checked = selectedAdditionalClientIds.includes(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => toggleAdditionalClientSelection(c.id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                            checked
                              ? 'bg-[#9E4735] text-white border-[#9E4735]'
                              : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#9E4735]/50'
                          }`}
                        >
                          {checked ? '✓ ' : '+ '}
                          {c.fullName}
                        </button>
                      );
                    })}
                </div>
              </div>
            )}
            <div className="sm:col-span-2">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="block text-xs font-semibold text-[#4E3F3B] dark:text-[#DFD1C8]">
                  الخصوم في القضية (يمكن اختيار حتى 6 خصوم{selectedOpponentIds.length > 0 ? ` — المحدد: ${selectedOpponentIds.length}/6` : ''})
                </label>
                {canQuickAddOpponent && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuickOpponentInitialName(opponentSearch.trim());
                      setQuickModal('opponent');
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#9E4735] dark:text-[#E5937F] hover:underline cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    خصم جديد
                  </button>
                )}
              </div>
              {activeOpponents.length === 0 ? (
                <div className="text-xs text-slate-500 p-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
                  <span>لا يوجد خصوم مسجّلون بعد.</span>
                  {canQuickAddOpponent && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuickOpponentInitialName('');
                        setQuickModal('opponent');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg clay-btn-primary cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      إضافة خصم جديد
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={opponentSearch}
                      onChange={(e) => setOpponentSearch(e.target.value)}
                      placeholder="ابحث عن خصم بالاسم أو الرقم الوطني أو الهاتف..."
                      className={`${inputClass} pr-8 py-1.5 text-xs`}
                    />
                  </div>
                  {filteredModalOpponents.length === 0 ? (
                    <div className="text-xs text-slate-500 p-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
                      <span>لا يوجد خصم مطابق لـ «{opponentSearch.trim()}».</span>
                      {canQuickAddOpponent && (
                        <button
                          type="button"
                          onClick={() => {
                            setQuickOpponentInitialName(opponentSearch.trim());
                            setQuickModal('opponent');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg clay-btn-primary cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          إضافة «{opponentSearch.trim()}» كخصم جديد
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="max-h-32 overflow-y-auto p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {filteredModalOpponents.map((o) => {
                        const checked = selectedOpponentIds.includes(o.id);
                        const limitReached = !checked && selectedOpponentIds.length >= 6;
                        return (
                          <label
                            key={o.id}
                            className={`flex items-center gap-2 text-xs px-2 py-1.5 rounded ${
                              limitReached ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                            } ${
                              checked ? 'bg-[#9E4735]/10 text-[#9E4735] dark:text-[#E5937F] font-semibold' : 'hover:bg-slate-50 dark:hover:bg-slate-900'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={limitReached}
                              onChange={() => toggleOpponentSelection(o.id)}
                            />
                            <span className="truncate">{o.fullName}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="block text-xs font-semibold text-[#4E3F3B] dark:text-[#DFD1C8]">الوكالة المرتبطة</label>
                {canManagePoas(user) && (
                  <button
                    type="button"
                    onClick={() => setQuickModal('poa')}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#9E4735] dark:text-[#E5937F] hover:underline cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    وكالة جديدة
                  </button>
                )}
              </div>
              <select value={poaId} onChange={(e) => handlePoaSelectChange(e.target.value)} className={inputClass}>
                <option value="">غير مرتبطة حالياً</option>
                {data.poas.filter((p) => !p.isDeleted && (!clientId || p.clientId === clientId)).map((p) => (
                  <option key={p.id} value={p.id}>{p.poaNumber} — {p.clientNameSnapshot}</option>
                ))}
                {canManagePoas(user) && (
                  <option value="__quick_add_poa__">+ إضافة وكالة جديدة...</option>
                )}
              </select>
            </div>
            <div>
              <label className={labelClass}>نوع القضية *</label>
              <select value={caseType} onChange={(e) => setCaseType(e.target.value as CaseType)} className={inputClass}>
                {Object.entries(CASE_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>درجة المحكمة *</label>
              <select value={courtLevel} onChange={(e) => setCourtLevel(e.target.value as CourtLevel)} className={inputClass}>
                {Object.entries(COURT_LEVEL_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>المحكمة *</label>
              <input list="jordan-courts-list" required maxLength={160} value={courtName} onChange={(e) => setCourtName(e.target.value)} className={inputClass} />
              <datalist id="jordan-courts-list">
                {JORDAN_COURTS.map((c) => <option key={c} value={c} />)}
              </datalist>
            </div>
            <div>
              <label className={labelClass}>الدائرة / الهيئة</label>
              <input type="text" maxLength={120} value={chamberName} onChange={(e) => setChamberName(e.target.value)} placeholder="مثال: الهيئة الثالثة" className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>المحامي المسؤول *</label>
              <select value={assignedLawyerId} onChange={(e) => setAssignedLawyerId(e.target.value)} className={inputClass}>
                {lawyers.map((l) => (
                  <option key={l.uid} value={l.uid}>
                    {l.fullName} — {USER_ROLE_LABELS[l.role]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>الحالة</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as CaseStatus)} className={inputClass}>
                {Object.entries(CASE_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>مستوى السرية</label>
              <select value={confidentialityLevel} onChange={(e) => setConfidentialityLevel(e.target.value as ConfidentialityLevel)} className={inputClass}>
                <option value="normal">عادي (فريق المكتب)</option>
                <option value="restricted">مقيّد (المحامون فقط)</option>
                {user.role === 'owner' && <option value="owner_only">سري للغاية (المالك فقط)</option>}
              </select>
            </div>
            <div>
              <label className={labelClass}>قيمة المطالبة (JOD)</label>
              <input type="number" step="0.001" min="0" value={claimAmountJod} onChange={(e) => setClaimAmountJod(e.target.value)} className={`${inputClass} font-mono`} />
            </div>
            <div>
              <label className={labelClass}>الأتعاب المتفق عليها (JOD)</label>
              <input type="number" step="0.001" min="0" value={agreedFeesJod} onChange={(e) => setAgreedFeesJod(e.target.value)} className={`${inputClass} font-mono`} />
            </div>
            <div className="sm:col-span-2">
              <label className={labelClass}>ملخص الوقائع والطلبات</label>
              <textarea rows={3} maxLength={4000} value={factsSummary} onChange={(e) => setFactsSummary(e.target.value)} className={inputClass} />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button type="button" onClick={closeCaseModal} className="px-4 py-2 text-xs rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer">
              إلغاء
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium clay-btn-primary rounded-lg cursor-pointer disabled:opacity-50">
              {saving ? 'جارٍ الحفظ...' : editingCase ? 'حفظ التعديلات' : 'إنشاء ملف القضية'}
            </button>
          </div>
        </form>
      </Modal>

      <QuickAddClientModal
        open={caseModalOpen && quickModal === 'client'}
        onClose={() => setQuickModal(null)}
        user={user}
        clients={data.clients}
        opponents={data.opponents}
        onCreated={async (newClientId) => {
          await onRefresh(['clients']);
          setClientId(newClientId);
          setPoaId('');
        }}
      />

      <QuickAddOpponentModal
        open={caseModalOpen && quickModal === 'opponent'}
        onClose={() => {
          setQuickModal(null);
          setQuickOpponentInitialName('');
        }}
        user={user}
        initialName={quickOpponentInitialName}
        onCreated={async (newOpponentId) => {
          await onRefresh(['opponents']);
          setSelectedOpponentIds((prev) =>
            prev.includes(newOpponentId) || prev.length >= 6 ? prev : [...prev, newOpponentId]
          );
          setOpponentSearch('');
        }}
      />

      <QuickAddPoaModal
        open={caseModalOpen && quickModal === 'poa'}
        onClose={() => setQuickModal(null)}
        user={user}
        clients={activeClients}
        defaultClientId={clientId}
        onCreated={async (newPoaId, poaClientId) => {
          await onRefresh(['poas']);
          setPoaId(newPoaId);
          if (!clientId && poaClientId) {
            setClientId(poaClientId);
          }
        }}
      />

      <QuickAddClientModal
        open={Boolean(quickEditClient)}
        onClose={() => setQuickEditClient(null)}
        user={user}
        clients={data.clients}
        opponents={data.opponents}
        editingClient={quickEditClient}
        onCreated={async () => {
          await onRefresh(['clients', 'cases']);
        }}
      />

      <QuickAddOpponentModal
        open={Boolean(quickEditOpponent)}
        onClose={() => setQuickEditOpponent(null)}
        user={user}
        editingOpponent={quickEditOpponent}
        onCreated={async () => {
          await onRefresh(['opponents', 'cases']);
        }}
      />

      <ConfirmActionModal
        open={confirmDiscardOpen}
        onClose={() => setConfirmDiscardOpen(false)}
        onConfirm={forceCloseCaseModal}
        title="تنبيه: بيانات غير محفوظة"
        description="لديك بيانات قمت بتعبئتها في نموذج القضية ولم تُحفظ بعد. هل أنت متأكد من إغلاق النموذج وتجاهل هذه البيانات؟"
        confirmLabel="نعم، إغلاق بدون حفظ"
        cancelLabel="البقاء وإكمال التعبئة"
        danger
      />
    </>
  );

  // -------------------------------------------------------------------------
  // Case File Detail View (8 Interconnected Tabs)
  // -------------------------------------------------------------------------
  if (currentCase && caseRelated) {
    const tabs: Array<{ id: CaseTab; label: string; icon: React.ComponentType<{ className?: string }>; count?: number }> = [
      { id: 'overview', label: 'نظرة عامة', icon: Scale },
      { id: 'hearings', label: 'الجلسات', icon: Calendar, count: caseRelated.hearings.length },
      { id: 'procedures', label: 'الإجراءات', icon: Scale, count: caseRelated.procedures.length },
      { id: 'documents', label: 'المستندات', icon: FileText, count: caseRelated.documents.length },
      { id: 'judgments', label: 'الأحكام', icon: Gavel, count: caseRelated.judgments.length },
      { id: 'notes', label: 'الملاحظات', icon: MessageSquare, count: caseRelated.notes.length },
      ...(user.role === 'owner' ||
      (user.role === 'secretary' && user.scope === 'all_office') ||
      canViewFinancials(user)
        ? [{ id: 'finances' as CaseTab, label: 'الأتعاب والمصاريف', icon: Banknote, count: caseRelated.finances.length }]
        : []),
      { id: 'timeline', label: 'السجل الزمني', icon: Clock, count: caseRelated.timeline.length },
    ];

    return (
      <div className="space-y-5">
        {detailActionError && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
            <span>{detailActionError}</span>
            <button
              type="button"
              onClick={() => setDetailActionError(null)}
              className="underline cursor-pointer shrink-0"
            >
              إغلاق
            </button>
          </div>
        )}
        {/* Back & Header */}
        <div className="clay-card p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => onSelectCase(null)}
                className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                العودة إلى قائمة القضايا
              </button>
              <h1 className="text-lg font-bold text-slate-900 dark:text-white">{currentCase.title}</h1>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                <span>رقم الدعوى: <strong className="font-mono text-slate-800 dark:text-slate-200">{currentCase.caseNumber}</strong></span>
                <span>·</span>
                <span>ملف المكتب: <strong className="font-mono">{currentCase.internalFileNumber}</strong></span>
                <span>·</span>
                <span>{currentCase.courtName}{currentCase.chamberName ? ` — ${currentCase.chamberName}` : ''}</span>
                <span>·</span>
                <StatusLabel tone="info" text={CASE_STATUS_LABELS[currentCase.status]} />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={async () => {
                  const primaryClient = data.clients.find((c) => c.id === currentCase.clientId);
                  const allClientNames = [
                    primaryClient?.fullName || currentCase.clientNameSnapshot || '—',
                    ...(currentCase.additionalClientNamesSnapshot ?? []),
                  ].filter(Boolean);
                  const opponentNames = currentCase.opponentNamesSnapshot?.length
                    ? currentCase.opponentNamesSnapshot.join('، ')
                    : '—';
                  const nextHearing = caseRelated.hearings
                    .filter((h) => h.status === 'scheduled' && h.hearingDate >= todayIso())
                    .sort((a, b) => a.hearingDate.localeCompare(b.hearingDate))[0];
                  const cardLines = [
                    `بطاقة القضية: ${currentCase.caseNumber}`,
                    `الموضوع: ${currentCase.title}`,
                    `المحكمة: ${currentCase.courtName}${currentCase.chamberName ? ` (${currentCase.chamberName})` : ''}`,
                    `الموكل: ${allClientNames.join('، ')}`,
                    `الخصم: ${opponentNames}`,
                    `المحامي المسؤول: ${currentCase.assignedLawyerName || '—'}`,
                    `الحالة: ${CASE_STATUS_LABELS[currentCase.status]}`,
                    nextHearing
                      ? `الجلسة القادمة: ${formatIsoDate(nextHearing.hearingDate, calendarMode)} الساعة ${nextHearing.hearingTime}`
                      : currentCase.nextHearingDate
                        ? `الجلسة القادمة: ${formatIsoDate(currentCase.nextHearingDate, calendarMode)}`
                        : null,
                  ].filter(Boolean);
                  try {
                    await navigator.clipboard.writeText(cardLines.join('\n'));
                    setCopiedCaseCard(true);
                    setTimeout(() => setCopiedCaseCard(false), 2000);
                  } catch {
                    // Clipboard unavailable
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium clay-btn-secondary rounded-xl cursor-pointer"
                title="نسخ ملخص بطاقة القضية (رقم الدعوى، المحكمة، الأطراف، الجلسة القادمة)"
              >
                {copiedCaseCard ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    تم النسخ
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    نسخ البطاقة
                  </>
                )}
              </button>
              {user.role !== 'accountant' && (
                <button
                  type="button"
                  onClick={() => {
                    const primaryClient = data.clients.find((c) => c.id === currentCase.clientId);
                    const nextHearing = caseRelated.hearings
                      .filter((h) => h.status === 'scheduled' && h.hearingDate >= todayIso())
                      .sort((a, b) => a.hearingDate.localeCompare(b.hearingDate))[0];
                    const latestProc = caseRelated.procedures[0];
                    const lines: string[] = [
                      `السلام عليكم ${primaryClient?.fullName || currentCase.clientNameSnapshot || 'موكلنا الكريم'}،`,
                      `نحيطكم علماً بآخر مستجدات ملفكم القانوني:`,
                      `• رقم القضية: ${currentCase.caseNumber}`,
                      `• المحكمة: ${currentCase.courtName}`,
                      `• حالة الملف: ${CASE_STATUS_LABELS[currentCase.status]}`,
                    ];
                    if (nextHearing) {
                      lines.push(
                        `• موعد الجلسة القادمة: ${formatIsoDate(nextHearing.hearingDate, calendarMode)} الساعة ${nextHearing.hearingTime}${nextHearing.purpose ? ` (${nextHearing.purpose})` : ''}`
                      );
                    } else if (currentCase.nextHearingDate) {
                      lines.push(`• موعد الجلسة القادمة: ${formatIsoDate(currentCase.nextHearingDate, calendarMode)}`);
                    }
                    if (latestProc) {
                      lines.push(`• آخر إجراء مسجّل: ${latestProc.title}`);
                    }
                    lines.push('', 'مع خالص التحية والتقدير.');
                    const url = buildWhatsappReminderUrl({
                      phone: primaryClient?.phone,
                      message: lines.join('\n'),
                    });
                    window.open(url, '_blank', 'noopener,noreferrer');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors cursor-pointer"
                  title="إرسال ملخص آمن بحالة القضية للموكل عبر واتساب (بدون ملاحظات سرية)"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  تحديث الموكل (واتساب)
                </button>
              )}
              {user.role !== 'accountant' && onOpenMojForCase && (
                <button
                  type="button"
                  onClick={() => onOpenMojForCase(currentCase.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold clay-btn-secondary rounded-xl cursor-pointer"
                >
                  <Landmark className="w-3.5 h-3.5 text-[#9E4735] dark:text-[#D2A35A]" />
                  توليد لائحة عدلية
                </button>
              )}
              {user.role !== 'accountant' &&
                user.canUseAi !== false &&
                currentCase.confidentialityLevel !== 'owner_only' && (
                  <button
                    type="button"
                    onClick={() => onOpenAiForCase(currentCase.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium clay-btn-primary rounded-xl cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    تحليل بالمساعد الذكي
                  </button>
                )}
              {(user.role === 'owner' ||
                (['senior_lawyer', 'second_lawyer'].includes(user.role) && user.scope === 'all_office')) && (
                <button
                  type="button"
                  onClick={() => openEditCase(currentCase)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-[#EFE4D8]/65 dark:hover:bg-[#2F2731]/75 cursor-pointer"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                  تعديل الملف
                </button>
              )}
            </div>
          </div>

          {/* Gentle non-intrusive missing-info hints (optional fields) */}
          {(() => {
            if (user.role === 'accountant') return null;
            const primaryClient = data.clients.find((c) => c.id === currentCase.clientId && !c.isDeleted);
            const missingPoa = !currentCase.poaId;
            const missingPhone = Boolean(primaryClient && !primaryClient.phone?.trim());
            const missingNatId = Boolean(primaryClient && !primaryClient.nationalOrCommercialId?.trim());
            if (!missingPoa && !missingPhone && !missingNatId) return null;
            const canEditThisCase =
              user.role === 'owner' ||
              (['senior_lawyer', 'second_lawyer'].includes(user.role) && user.scope === 'all_office');
            return (
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-amber-200/50 dark:border-amber-900/40 text-[11px] text-amber-800 dark:text-amber-300">
                <span className="font-semibold">ملاحظات إكمال سريعة (اختيارية):</span>
                {missingPoa && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60">
                    لم تُربط وكالة بعد
                    {canEditThisCase && (
                      <button
                        type="button"
                        onClick={() => openEditCase(currentCase)}
                        className="underline font-bold cursor-pointer"
                      >
                        ربط وكالة
                      </button>
                    )}
                  </span>
                )}
                {missingPhone && primaryClient && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60">
                    ينقص الموكل رقم هاتف للواتساب
                    {canEditClient(user) && (
                      <button
                        type="button"
                        onClick={() => setQuickEditClient(primaryClient)}
                        className="underline font-bold cursor-pointer"
                      >
                        إضافة هاتف
                      </button>
                    )}
                  </span>
                )}
                {missingNatId && !missingPhone && primaryClient && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60">
                    الرقم الوطني للموكل غير مسجّل
                    {canEditClient(user) && (
                      <button
                        type="button"
                        onClick={() => setQuickEditClient(primaryClient)}
                        className="underline font-bold cursor-pointer"
                      >
                        إكمال
                      </button>
                    )}
                  </span>
                )}
              </div>
            );
          })()}

          {/* Tabs */}
          <div className="flex items-center gap-1 overflow-x-auto pt-2 border-t border-slate-100 dark:border-slate-800">
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  type="button"
                  key={t.id}
                  onClick={() => setActiveTab(t.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? 'clay-btn-primary'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                  {t.count !== undefined && (
                    <span className={`font-mono text-[11px] ${active ? 'text-amber-200' : 'text-slate-400'}`}>
                      ({t.count})
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Tab 1: Overview */}
        {activeTab === 'overview' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 clay-card p-5 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">بيانات القضية الأساسية</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-slate-500">الموكل الرئيسي:</span>
                  <strong className="text-slate-900 dark:text-white">
                    {data.clients.find((c) => c.id === currentCase.clientId)?.fullName || currentCase.clientNameSnapshot} ({CLIENT_ROLE_LABELS[currentCase.clientRole]})
                  </strong>
                  {(user.role === 'owner' || (['senior_lawyer', 'second_lawyer', 'secretary'].includes(user.role) && user.scope === 'all_office')) &&
                    (() => {
                      const primaryClientObj = data.clients.find((c) => c.id === currentCase.clientId && !c.isDeleted);
                      if (!primaryClientObj) return null;
                      return (
                        <button
                          type="button"
                          onClick={() => setQuickEditClient(primaryClientObj)}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold text-[#9E4735] dark:text-[#E5937F] hover:bg-[#9E4735]/10 cursor-pointer"
                          title="تعديل سريع لبيانات الموكل"
                        >
                          <Edit2 className="w-3 h-3" /> تعديل سريع
                        </button>
                      );
                    })()}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-slate-500">الخصوم:</span>
                  {currentCase.opponentIds && currentCase.opponentIds.length > 0 ? (
                    <span className="inline-flex flex-wrap items-center gap-1.5">
                      {currentCase.opponentIds.map((oppId, idx) => {
                        const oppObj = data.opponents.find((o) => o.id === oppId && !o.isDeleted);
                        const label = oppObj?.fullName || currentCase.opponentNamesSnapshot?.[idx] || oppId;
                        const canEditParty =
                          user.role === 'owner' ||
                          (['senior_lawyer', 'second_lawyer', 'secretary'].includes(user.role) && user.scope === 'all_office');
                        return (
                          <span key={oppId} className="inline-flex items-center gap-1">
                            <strong className="text-slate-900 dark:text-white">{label}</strong>
                            {canEditParty && oppObj && (
                              <button
                                type="button"
                                onClick={() => setQuickEditOpponent(oppObj)}
                                className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded text-[10px] font-semibold text-[#9E4735] dark:text-[#E5937F] hover:bg-[#9E4735]/10 cursor-pointer"
                                title={`تعديل سريع للخصم: ${label}`}
                              >
                                <Edit2 className="w-2.5 h-2.5" />
                              </button>
                            )}
                            {idx < (currentCase.opponentIds?.length ?? 0) - 1 && <span className="text-slate-400">،</span>}
                          </span>
                        );
                      })}
                    </span>
                  ) : (
                    <strong className="text-slate-900 dark:text-white">
                      {currentCase.opponentNamesSnapshot?.join('، ') || 'غير محدد'}
                    </strong>
                  )}
                </div>
                {((currentCase.additionalClientIds && currentCase.additionalClientIds.length > 0) ||
                  (currentCase.additionalClientNamesSnapshot && currentCase.additionalClientNamesSnapshot.length > 0)) && (
                  <div className="sm:col-span-2 flex flex-wrap items-center gap-1.5">
                    <span className="text-slate-500">موكلون إضافيون:</span>
                    {(currentCase.additionalClientIds ?? []).map((extraId, idx) => {
                      const extraObj = data.clients.find((c) => c.id === extraId && !c.isDeleted);
                      const label = extraObj?.fullName || currentCase.additionalClientNamesSnapshot?.[idx] || extraId;
                      const canEditParty =
                        user.role === 'owner' ||
                        (['senior_lawyer', 'second_lawyer', 'secretary'].includes(user.role) && user.scope === 'all_office');
                      return (
                        <span
                          key={extraId}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#F4EAE0] dark:bg-[#2F2731] text-[#2C2422] dark:text-[#F5EDE4] font-medium"
                        >
                          <span>{label}</span>
                          {canEditParty && extraObj && (
                            <button
                              type="button"
                              onClick={() => setQuickEditClient(extraObj)}
                              className="text-[#9E4735] dark:text-[#E5937F] hover:opacity-80 cursor-pointer"
                              title={`تعديل سريع للموكل: ${label}`}
                            >
                              <Edit2 className="w-2.5 h-2.5" />
                            </button>
                          )}
                        </span>
                      );
                    })}
                  </div>
                )}
                <div><span className="text-slate-500">نوع القضية:</span> <strong>{CASE_TYPE_LABELS[currentCase.caseType]}</strong></div>
                <div><span className="text-slate-500">درجة المحكمة:</span> <strong>{COURT_LEVEL_LABELS[currentCase.courtLevel]}</strong></div>
                <div><span className="text-slate-500">المحامي المسؤول:</span> <strong>{currentCase.assignedLawyerName}</strong></div>
                <div><span className="text-slate-500">تاريخ التسجيل:</span> <strong className="tabular-nums">{formatIsoDate(currentCase.registrationDate, calendarMode)}</strong></div>
                <div><span className="text-slate-500">مستوى السرية:</span> <strong>{CONFIDENTIALITY_LABELS[currentCase.confidentialityLevel]}</strong></div>
                <div><span className="text-slate-500">الوكالة المرتبطة:</span> <strong className="font-mono">{caseRelated.linkedPoa ? `${caseRelated.linkedPoa.poaNumber} (${caseRelated.linkedPoa.notaryOffice})` : 'غير مرتبطة'}</strong></div>
                <div><span className="text-slate-500">قيمة المطالبة:</span> <strong className="font-mono">{formatJod(currentCase.claimAmountJod)}</strong></div>
                {canViewFinancials(user) && (
                  <div><span className="text-slate-500">الأتعاب المتفق عليها:</span> <strong className="font-mono">{formatJod(caseRelated.agreed)}</strong></div>
                )}
              </div>
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">ملخص الوقائع والطلبات</div>
                <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                  {currentCase.factsSummary || 'لم يُسجّل ملخص وقائع لهذه القضية بعد.'}
                </p>
              </div>
            </div>

            <div className="clay-card p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">ملخص الترابط</h3>
              <div className="space-y-2.5 text-xs">
                <div className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                  <span className="text-slate-500">الجلسات المسجلة</span>
                  <span className="font-mono font-semibold">{caseRelated.hearings.length}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                  <span className="text-slate-500">الإجراءات القانونية</span>
                  <span className="font-mono font-semibold">{caseRelated.procedures.length}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                  <span className="text-slate-500">المستندات المفهرسة</span>
                  <span className="font-mono font-semibold">{caseRelated.documents.length}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                  <span className="text-slate-500">الأحكام الصادرة</span>
                  <span className="font-mono font-semibold">{caseRelated.judgments.length}</span>
                </div>
                {(canViewFinancials(user) || (user.role === 'secretary' && user.scope === 'all_office')) && (
                  <>
                    {canViewFinancials(user) && (
                      <div className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                        <span className="text-slate-500">صافي المقبوض من الأتعاب</span>
                        <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">{formatJod(caseRelated.paid)}</span>
                      </div>
                    )}
                    <div className="flex justify-between py-1.5">
                      <span className="text-slate-500">المصاريف القضائية</span>
                      <span className="font-mono font-semibold">{formatJod(caseRelated.expenses)}</span>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Hearings */}
        {activeTab === 'hearings' && (
          <div className="clay-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">جلسات القضية</h3>
              {user.role !== 'accountant' && (
                <button type="button" onClick={() => setHearingModalOpen(true)} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium clay-btn-primary rounded-lg cursor-pointer">
                  <Plus className="w-3.5 h-3.5" /> إضافة جلسة
                </button>
              )}
            </div>
            {caseRelated.hearings.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">لا توجد جلسات مسجلة لهذه القضية.</p>
            ) : (
              <div className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
                {caseRelated.hearings.map((h) => (
                  <div key={h.id} className="py-3.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm font-semibold">{h.purpose}</div>
                      <div className="flex items-center gap-2">
                        <StatusLabel tone={h.status === 'attended' ? 'success' : h.status === 'postponed' ? 'warning' : 'info'} text={HEARING_STATUS_LABELS[h.status]} />
                        {canSoftDelete(user) && (
                          <button
                            type="button"
                            onClick={() => setSubDeleteTarget({ collection: 'hearings', id: h.id, label: `جلسة ${formatIsoDate(h.hearingDate, calendarMode)}` })}
                            className="p-1 rounded text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                            title="نقل إلى سلة المحذوفات"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="text-xs text-[#574843] dark:text-[#C7B8B0] tabular-nums">
                      {formatIsoDate(h.hearingDate, calendarMode)} · {h.hearingTime} {h.hallOrJudge ? `· ${h.hallOrJudge}` : ''}
                    </div>
                    {h.minutesSummary && <p className="text-xs text-slate-700 dark:text-slate-300 pt-1">{h.minutesSummary}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Procedures */}
        {activeTab === 'procedures' && (
          <div className="clay-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">الإجراءات والمدد القانونية</h3>
              {user.role !== 'accountant' && (
                <button type="button" onClick={() => setProcModalOpen(true)} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium clay-btn-primary rounded-lg cursor-pointer">
                  <Plus className="w-3.5 h-3.5" /> إضافة إجراء
                </button>
              )}
            </div>
            {caseRelated.procedures.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">لا توجد إجراءات مسجلة لهذه القضية.</p>
            ) : (
              <div className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
                {caseRelated.procedures.map((p) => (
                  <div key={p.id} className="py-3.5 flex items-start justify-between gap-4">
                    <div>
                      <div className="text-sm font-semibold">{p.title}</div>
                      <div className="text-xs text-[#574843] dark:text-[#C7B8B0] mt-0.5">
                        {PROCEDURE_TYPE_LABELS[p.procedureType]} · الموعد: <span className="tabular-nums">{formatIsoDate(p.dueDate, calendarMode)}</span>
                        {p.isStatutoryDeadline && <span className="text-red-600 font-semibold"> · موعد حتمي</span>}
                      </div>
                      {p.description && <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{p.description}</p>}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <StatusLabel tone={p.status === 'completed' ? 'success' : p.dueDate < todayIso() ? 'danger' : 'warning'} text={PROCEDURE_STATUS_LABELS[p.status]} />
                      {canSoftDelete(user) && (
                        <button
                          type="button"
                          onClick={() => setSubDeleteTarget({ collection: 'procedures', id: p.id, label: p.title })}
                          className="p-1 rounded text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                          title="نقل إلى سلة المحذوفات"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 4: Documents */}
        {activeTab === 'documents' && (
          <div className="clay-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">مستندات ومرفقات القضية</h3>
              {user.role !== 'accountant' && (
                <button
                  type="button"
                  onClick={() => {
                    setDTitle('');
                    setDStorageRef('');
                    setDSummary('');
                    setDPendingFiles([]);
                    setDocModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium clay-btn-primary rounded-lg cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" /> رفع ملفات / فهرسة مستند
                </button>
              )}
            </div>
            {docNotice && (
              <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
                {docNotice}
              </div>
            )}
            {caseRelated.documents.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">لا توجد مستندات مفهرسة لهذه القضية.</p>
            ) : (
              <div className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
                {caseRelated.documents.map((d) => {
                  const atts = parseAttachmentsJson(d.attachmentsJson);
                  return (
                    <div key={d.id} className="py-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold">{d.title}</span>
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-slate-500">{DOCUMENT_CATEGORY_LABELS[d.category]} · v{d.version}</span>
                          {canSoftDelete(user) && (
                            <button
                              type="button"
                              onClick={() => setSubDeleteTarget({ collection: 'documents', id: d.id, label: d.title })}
                              className="p-1 rounded text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                              title="نقل إلى سلة المحذوفات"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      {atts.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {atts.map((att) => (
                            <div key={att.id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#EFE4D8] dark:bg-[#1A161C] text-xs">
                              <Paperclip className="w-3 h-3 text-slate-500" />
                              <span className="max-w-[180px] truncate">{att.name}</span>
                              <span className="text-[10px] font-mono text-slate-500">({formatFileSize(att.sizeBytes)})</span>
                              <button
                                type="button"
                                onClick={() => void handleOpenCaseAttachment(att, false)}
                                className="text-[#9E4735] dark:text-[#DF8671] hover:underline cursor-pointer"
                                title="فتح"
                              >
                                فتح
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleOpenCaseAttachment(att, true)}
                                className="text-slate-600 dark:text-slate-300 hover:text-slate-900 cursor-pointer"
                                title="تحميل"
                              >
                                <Download className="w-3 h-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      {d.storagePathOrUrl && (
                        isSafeHttpUrl(d.storagePathOrUrl) ? (
                          <a
                            href={d.storagePathOrUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-mono text-[#9E4735] dark:text-[#DF8671] hover:underline break-all"
                          >
                            <ExternalLink className="w-3 h-3 shrink-0" />
                            {d.storagePathOrUrl}
                          </a>
                        ) : (
                          <div className="text-xs font-mono text-slate-500 break-all">مرجع الأرشيف: {d.storagePathOrUrl}</div>
                        )
                      )}
                      {d.extractedTextSummary && <p className="text-xs text-slate-600 dark:text-slate-300 pt-1">{d.extractedTextSummary}</p>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Tab 5: Judgments */}
        {activeTab === 'judgments' && (
          <div className="clay-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">الأحكام والقرارات القضائية</h3>
              {(user.role === 'owner' ||
                (user.role === 'senior_lawyer' && user.scope === 'all_office') ||
                user.role === 'second_lawyer' ||
                user.role === 'associate_lawyer') && (
                <button type="button" onClick={openNewJudgment} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium clay-btn-primary rounded-lg cursor-pointer">
                  <Plus className="w-3.5 h-3.5" /> تسجيل حكم
                </button>
              )}
            </div>
            {caseRelated.judgments.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">لم تُسجّل أحكام لهذه القضية بعد.</p>
            ) : (
              <div className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
                {caseRelated.judgments.map((j) => (
                  <div key={j.id} className="py-3.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold">قرار رقم {j.judgmentNumber} — {RULING_TYPE_LABELS[j.rulingType]}</span>
                      <div className="flex items-center gap-2">
                        <StatusLabel tone={j.outcome === 'favorable' ? 'success' : j.outcome === 'unfavorable' ? 'danger' : 'warning'} text={RULING_OUTCOME_LABELS[j.outcome]} />
                        {(user.role === 'owner' ||
                          (['senior_lawyer', 'second_lawyer'].includes(user.role) && user.scope === 'all_office')) && (
                          <button
                            type="button"
                            onClick={() => openEditJudgment(j)}
                            className="p-1 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            title="تعديل الحكم"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canSoftDelete(user) && (
                          <button
                            type="button"
                            onClick={() => setSubDeleteTarget({ collection: 'judgments', id: j.id, label: `حكم رقم ${j.judgmentNumber}` })}
                            className="p-1 rounded text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                            title="نقل إلى سلة المحذوفات"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="text-xs text-[#574843] dark:text-[#C7B8B0] tabular-nums">
                      تاريخ الصدور: {formatIsoDate(j.issueDate, calendarMode)} {j.isAppealable && j.appealDeadline ? `· آخر موعد للطعن: ${formatIsoDate(j.appealDeadline, calendarMode)}` : ''}
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">{j.rulingSummary}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 6: Notes */}
        {activeTab === 'notes' && (
          <div className="clay-card p-5 space-y-4">
            <h3 className="text-sm font-bold">الملاحظات الداخلية والسرية</h3>
            {(user.role === 'owner' ||
              (user.role === 'senior_lawyer' && user.scope === 'all_office') ||
              user.role === 'second_lawyer' ||
              user.role === 'associate_lawyer' ||
              (user.role === 'secretary' && user.scope === 'all_office')) && (
              <form onSubmit={handleSaveNote} className="space-y-3 pb-4 border-b border-slate-100 dark:border-slate-800">
                {editingNote && (
                  <div className="flex items-center justify-between text-xs text-[#9E4735] dark:text-[#DF8671] bg-[#EFE4D8]/65 dark:bg-[#1A161C] px-3 py-1.5 rounded-lg">
                    <span>جارٍ تعديل ملاحظة مسجّلة...</span>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingNote(null);
                        setNoteText('');
                      }}
                      className="underline cursor-pointer"
                    >
                      إلغاء التعديل
                    </button>
                  </div>
                )}
                <textarea
                  rows={3}
                  required
                  maxLength={4000}
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  placeholder="أضف ملاحظة قانونية أو استراتيجية حول ملف القضية..."
                  className={inputClass}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <select
                    value={noteVisibility}
                    disabled={Boolean(editingNote) && user.role !== 'owner'}
                    onChange={(e) => setNoteVisibility(e.target.value as NoteVisibility)}
                    className={`${inputClass} w-auto text-xs disabled:opacity-60`}
                    title={Boolean(editingNote) && user.role !== 'owner' ? 'لا يمكن تغيير مستوى سرية الملاحظة بعد إنشائها إلا من قبل المالك' : undefined}
                  >
                    <option value="case_team">مرئية لفريق القضية</option>
                    {user.role !== 'secretary' && <option value="lawyers_only">المحامون فقط</option>}
                    {user.role === 'owner' && <option value="owner_only">سري — المالك فقط</option>}
                  </select>
                  <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium clay-btn-primary rounded-lg cursor-pointer">
                    {editingNote ? 'حفظ تعديل الملاحظة' : 'إضافة ملاحظة'}
                  </button>
                </div>
              </form>
            )}
            <div className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
              {caseRelated.notes.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">لا توجد ملاحظات مسجلة.</p>
              ) : (
                caseRelated.notes.map((n) => (
                  <div key={n.id} className="py-3 space-y-1">
                    <div className="flex items-center justify-between text-xs text-slate-500 gap-2">
                      <span className="font-semibold text-slate-700 dark:text-slate-300">{n.createdByName || 'محامٍ'}</span>
                      <div className="flex items-center gap-2">
                        <span>{NOTE_VISIBILITY_LABELS[n.visibility]} · {formatTimestamp(n.createdAt, calendarMode)}</span>
                        {(user.role === 'owner' || n.createdBy === user.uid) && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingNote(n);
                              setNoteText(n.content);
                              setNoteVisibility(n.visibility);
                            }}
                            className="p-1 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            title="تعديل الملاحظة"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {user.role === 'owner' && (
                          <button
                            type="button"
                            onClick={() => setSubDeleteTarget({ collection: 'case_notes', id: n.id, label: 'ملاحظة على القضية' })}
                            className="p-1 rounded text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                            title="نقل إلى سلة المحذوفات"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap">{n.content}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Tab 7: Finances */}
        {activeTab === 'finances' && (
          <div className="clay-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">الأتعاب والمصاريف الخاصة بالقضية</h3>
              {(canManageFinances(user) || canAddCourtExpense(user)) && (
                <button type="button" onClick={() => setFinModalOpen(true)} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium clay-btn-primary rounded-lg cursor-pointer">
                  <Plus className="w-3.5 h-3.5" /> إضافة قيد مالي
                </button>
              )}
            </div>
            {caseRelated.finances.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">لا توجد حركات مالية مسجلة لهذه القضية.</p>
            ) : (
              <div className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
                {caseRelated.finances.map((f) => (
                  <div key={f.id} className="py-3 flex items-center justify-between gap-4 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">{FINANCIAL_TYPE_LABELS[f.entryType]} — {f.description}</div>
                      <div className="text-[#574843] dark:text-[#C7B8B0] mt-0.5 tabular-nums">{formatIsoDate(f.entryDate, calendarMode)} · {PAYMENT_METHOD_LABELS[f.paymentMethod]} {f.receiptNumber ? `· سند ${f.receiptNumber}` : ''}</div>
                    </div>
                    <div className="font-mono font-bold text-sm tabular-nums">{formatJod(f.amountJod)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 8: Timeline */}
        {activeTab === 'timeline' && (
          <div className="clay-card p-5 space-y-4">
            <h3 className="text-sm font-bold">السجل الزمني غير القابل للتعديل لأحداث القضية</h3>
            {caseRelated.timeline.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">لم تُسجّل أحداث بعد.</p>
            ) : (
              <div className="space-y-3">
                {caseRelated.timeline.map((ev) => (
                  <div key={ev.id} className="flex items-start gap-3 text-xs pb-3 border-b border-slate-100 dark:border-slate-800 last:border-0">
                    <Clock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-medium text-slate-900 dark:text-white">{ev.summaryAr}</div>
                      <div className="text-[#574843] dark:text-[#C7B8B0] mt-0.5">{ev.actorName} · {formatTimestamp(ev.occurredAt, calendarMode)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Sub-modals for Case Detail */}
        <Modal
          open={hearingModalOpen}
          onClose={() => {
            setSubFormError(null);
            setHearingModalOpen(false);
          }}
          closeDisabled={saving}
          title="إضافة جلسة جديدة للقضية"
          maxWidthClass="max-w-lg"
        >
          <form onSubmit={handleAddHearing} className="space-y-4">
            {subFormError && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {subFormError}
              </div>
            )}
            <div className="grid grid-cols-2 gap-4">
              <div><label className={labelClass}>تاريخ الجلسة *</label><input type="date" required value={hDate} onChange={(e) => setHDate(e.target.value)} className={`${inputClass} font-mono`} /></div>
              <div><label className={labelClass}>الوقت *</label><input type="time" required value={hTime} onChange={(e) => setHTime(e.target.value)} className={`${inputClass} font-mono`} /></div>
            </div>
            <div><label className={labelClass}>القاعة / القاضي</label><input type="text" maxLength={120} value={hHall} onChange={(e) => setHHall(e.target.value)} className={inputClass} /></div>
            <div><label className={labelClass}>الغرض من الجلسة *</label><input type="text" required maxLength={300} value={hPurpose} onChange={(e) => setHPurpose(e.target.value)} placeholder="مثال: تقديم البينة الخطية / المرافعة" className={inputClass} /></div>
            <div>
              <label className={labelClass}>الحالة</label>
              <select value={hStatus} onChange={(e) => setHStatus(e.target.value as HearingStatus)} className={inputClass}>
                <option value="scheduled">مجدولة</option><option value="attended">تم الحضور</option><option value="postponed">مؤجلة</option>
              </select>
            </div>
            <div><label className={labelClass}>ملخص المحضر / القرار</label><textarea rows={3} maxLength={4000} value={hMinutes} onChange={(e) => setHMinutes(e.target.value)} className={inputClass} /></div>
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setHearingModalOpen(false)} className="px-4 py-2 text-xs rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer">إلغاء</button><button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium clay-btn-primary rounded-lg cursor-pointer">حفظ الجلسة</button></div>
          </form>
        </Modal>

        <Modal
          open={procModalOpen}
          onClose={() => {
            setSubFormError(null);
            setProcModalOpen(false);
          }}
          closeDisabled={saving}
          title="إضافة إجراء قانوني للقضية"
          maxWidthClass="max-w-lg"
        >
          <form onSubmit={handleAddProcedure} className="space-y-4">
            {subFormError && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {subFormError}
              </div>
            )}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className={labelClass}>نوع الإجراء</label>
                <select value={pType} onChange={(e) => setPType(e.target.value as ProcedureType)} className={inputClass}>
                  {Object.entries(PROCEDURE_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div><label className={labelClass}>الموعد النهائي *</label><input type="date" required value={pDue} onChange={(e) => setPDue(e.target.value)} className={`${inputClass} font-mono`} /></div>
            </div>
            <div><label className={labelClass}>عنوان الإجراء *</label><input type="text" required maxLength={200} value={pTitle} onChange={(e) => setPTitle(e.target.value)} className={inputClass} /></div>
            <div><label className={labelClass}>التفاصيل</label><textarea rows={3} maxLength={2000} value={pDesc} onChange={(e) => setPDesc(e.target.value)} className={inputClass} /></div>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input type="checkbox" checked={pStatutory} onChange={(e) => setPStatutory(e.target.checked)} />
              موعد قانوني حتمي يترتب على فواته سقوط حق (مثل مدة الاستئناف / التمييز)
            </label>
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setProcModalOpen(false)} className="px-4 py-2 text-xs rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer">إلغاء</button><button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium clay-btn-primary rounded-lg cursor-pointer">حفظ الإجراء</button></div>
          </form>
        </Modal>

        <Modal
          open={docModalOpen}
          onClose={() => {
            setSubFormError(null);
            setDocModalOpen(false);
          }}
          closeDisabled={saving}
          title="رفع ملفات وفهرسة مستند في القضية"
          maxWidthClass="max-w-lg"
        >
          <form onSubmit={handleAddCaseDocument} className="space-y-4">
            {subFormError && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {subFormError}
              </div>
            )}
            <div><label className={labelClass}>عنوان المستند *</label><input type="text" required maxLength={200} value={dTitle} onChange={(e) => setDTitle(e.target.value)} className={inputClass} /></div>
            <div>
              <label className={labelClass}>التصنيف</label>
              <select value={dCategory} onChange={(e) => setDCategory(e.target.value as DocumentCategory)} className={inputClass}>
                {Object.entries(DOCUMENT_CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>إرفاق ملفات من جهازك (PDF / Word / صور — حتى 15 ملفاً)</label>
              <label className="flex flex-col items-center justify-center gap-1.5 p-4 border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer hover:border-[#9E4735] text-xs text-slate-600 dark:text-slate-300">
                <Upload className="w-5 h-5 text-[#9E4735] dark:text-[#DF8671]" />
                <span>اضغط لاختيار ملف أو عدة ملفات</span>
                <input type="file" multiple accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.webp,.txt" onChange={handleCaseFileSelection} className="hidden" />
              </label>
              {dPendingFiles.length > 0 && (
                <div className="mt-2 space-y-1.5">
                  {dPendingFiles.map((f, idx) => (
                    <div key={`${f.name}-${idx}`} className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                      <span className="truncate">{f.name} ({formatFileSize(f.size)})</span>
                      <button type="button" onClick={() => setDPendingFiles((prev) => prev.filter((_, i) => i !== idx))} className="text-red-600 cursor-pointer">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div><label className={labelClass}>رابط الأرشيف الإلكتروني (Drive) أو رقم الملف الورقي (اختياري)</label><input type="text" maxLength={600} value={dStorageRef} onChange={(e) => setDStorageRef(e.target.value)} placeholder="https://... أو خزانة 2 / ملف 14" className={inputClass} /></div>
            <div><label className={labelClass}>ملخص / نص مستخرج للبحث المكتبي</label><textarea rows={3} maxLength={12000} value={dSummary} onChange={(e) => setDSummary(e.target.value)} className={inputClass} /></div>
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setDocModalOpen(false)} className="px-4 py-2 text-xs rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer">إلغاء</button><button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium clay-btn-primary rounded-lg cursor-pointer">{saving ? 'جارٍ الحفظ...' : 'حفظ المستند والمرفقات'}</button></div>
          </form>
        </Modal>

        <Modal
          open={judgModalOpen}
          onClose={() => {
            setSubFormError(null);
            setJudgModalOpen(false);
          }}
          closeDisabled={saving}
          title={editingJudgment ? 'تعديل الحكم القضائي' : 'تسجيل حكم قضائي'}
          maxWidthClass="max-w-lg"
        >
          <form onSubmit={handleSaveJudgment} className="space-y-4">
            {subFormError && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {subFormError}
              </div>
            )}
            <div className="grid grid-cols-2 gap-4">
              <div><label className={labelClass}>رقم القرار / الحكم *</label><input type="text" required maxLength={60} value={jNum} onChange={(e) => setJNum(e.target.value)} className={`${inputClass} font-mono`} /></div>
              <div><label className={labelClass}>تاريخ الصدور *</label><input type="date" required value={jDate} onChange={(e) => setJDate(e.target.value)} className={`${inputClass} font-mono`} /></div>
              <div>
                <label className={labelClass}>نوع الحكم</label>
                <select value={jType} onChange={(e) => setJType(e.target.value as RulingType)} className={inputClass}>
                  {Object.entries(RULING_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div>
                <label className={labelClass}>النتيجة</label>
                <select value={jOutcome} onChange={(e) => setJOutcome(e.target.value as RulingOutcome)} className={inputClass}>
                  {Object.entries(RULING_OUTCOME_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
            </div>
            <div><label className={labelClass}>منطوق الحكم والملخص *</label><textarea rows={4} required maxLength={4000} value={jSummary} onChange={(e) => setJSummary(e.target.value)} className={inputClass} /></div>
            <div className="space-y-3 p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
              <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <input type="checkbox" checked={jAppealable} onChange={(e) => setJAppealable(e.target.checked)} />
                الحكم قابل للطعن (استئناف / تمييز / اعتراض)
              </label>
              {jAppealable && (
                <div className="space-y-2.5 pt-2 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                  <div className="flex flex-col sm:flex-row gap-2 items-end">
                    <div className="flex-1 w-full">
                      <label className={labelClass}>حساب مدة الطعن الأردنية تلقائياً</label>
                      <select value={jPresetId} onChange={(e) => setJPresetId(e.target.value)} className={inputClass}>
                        {JORDAN_STATUTORY_DEADLINES.slice(0, 5).map((p) => (
                          <option key={p.id} value={p.id}>{p.labelAr}</option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={handleApplyJudgmentDeadline}
                      className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium border border-[#9E4735] text-[#9E4735] dark:text-[#DF8671] dark:border-sky-400 rounded-lg hover:bg-[#9E4735]/5 cursor-pointer whitespace-nowrap"
                    >
                      <Calculator className="w-3.5 h-3.5" />
                      احتساب الموعد
                    </button>
                  </div>
                  <div>
                    <label className={labelClass}>آخر موعد للطعن</label>
                    <input type="date" value={jDeadline} onChange={(e) => setJDeadline(e.target.value)} className={`${inputClass} font-mono`} />
                  </div>
                  {!editingJudgment && jDeadline && (
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input type="checkbox" checked={jAutoCreateProc} onChange={(e) => setJAutoCreateProc(e.target.checked)} />
                      إنشاء «موعد طعن حتمي» تلقائياً في الإجراءات القانونية والتنبيهات
                    </label>
                  )}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setJudgModalOpen(false)} className="px-4 py-2 text-xs rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer">إلغاء</button><button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium clay-btn-primary rounded-lg cursor-pointer">{saving ? 'جارٍ الحفظ...' : editingJudgment ? 'حفظ التعديلات' : 'حفظ الحكم'}</button></div>
          </form>
        </Modal>

        <Modal
          open={finModalOpen}
          onClose={() => {
            setSubFormError(null);
            setFinModalOpen(false);
          }}
          closeDisabled={saving}
          title="إضافة قيد أتعاب أو مصاريف للقضية"
          maxWidthClass="max-w-lg"
        >
          <form onSubmit={handleAddCaseFinance} className="space-y-4">
            {subFormError && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {subFormError}
              </div>
            )}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className={labelClass}>نوع القيد</label>
                <select value={user.role === 'secretary' ? 'court_expense' : fType} disabled={user.role === 'secretary'} onChange={(e) => setFType(e.target.value as FinancialEntryType)} className={inputClass}>
                  <option value="fee_agreement">اتفاقية أتعاب</option>
                  <option value="fee_payment">دفعة أتعاب مقبوضة</option>
                  <option value="court_expense">مصاريف ورسوم محكمة</option>
                  <option value="refund">رد مبلغ للموكل</option>
                </select>
              </div>
              <div><label className={labelClass}>المبلغ (دينار أردني JOD) *</label><input type="number" step="0.001" min="0" max="100000000" required value={fAmount} onChange={(e) => setFAmount(e.target.value)} className={`${inputClass} font-mono`} /></div>
              <div>
                <label className={labelClass}>طريقة الدفع</label>
                <select value={fMethod} onChange={(e) => setFMethod(e.target.value as PaymentMethod)} className={inputClass}>
                  {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div><label className={labelClass}>رقم السند / الإيصال</label><input type="text" maxLength={60} value={fReceipt} onChange={(e) => setFReceipt(e.target.value)} className={`${inputClass} font-mono`} /></div>
            </div>
            <div><label className={labelClass}>البيان / الوصف *</label><input type="text" required maxLength={500} value={fDesc} onChange={(e) => setFDesc(e.target.value)} className={inputClass} /></div>
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setFinModalOpen(false)} className="px-4 py-2 text-xs rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer">إلغاء</button><button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium clay-btn-primary rounded-lg cursor-pointer">حفظ القيد</button></div>
          </form>
        </Modal>

        <ConfirmActionModal
          open={Boolean(subDeleteTarget)}
          onClose={() => setSubDeleteTarget(null)}
          onConfirm={handleConfirmSubDelete}
          title="نقل السجل إلى سلة المحذوفات"
          description={`هل تريد نقل «${subDeleteTarget?.label}» إلى سلة المحذوفات؟ يمكن للمالك استعادته لاحقاً.`}
          confirmLabel="نقل للسلة"
          danger
          busy={saving}
        />

        {caseEditorModal}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Cases List View
  // -------------------------------------------------------------------------
  return (
    <div className="space-y-5">
      {pageSyncError && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-700 dark:text-red-300 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{pageSyncError}</span>
          </div>
          <button
            type="button"
            onClick={() => setPageSyncError(null)}
            className="text-red-500 hover:text-red-700 cursor-pointer shrink-0"
            title="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث برقم القضية، الموكل، المحكمة، أو العنوان..."
              className={`${inputClass} pr-9`}
            />
          </div>
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className={`${inputClass} w-auto`}>
            <option value="all">كل الأنواع</option>
            {Object.entries(CASE_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`${inputClass} w-auto`}>
            <option value="all">كل الحالات</option>
            {Object.entries(CASE_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>

        {canCreateCase(user) && (
          <button
            type="button"
            onClick={openNewCase}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium clay-btn-primary rounded-xl cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            فتح ملف قضية جديد
          </button>
        )}
      </div>

      {filteredCases.length === 0 ? (
        <EmptyState
          title="لا توجد قضايا مطابقة"
          description="افتح ملف قضية جديد واربطه بالموكل والخصم والوكالة والمحكمة لتتبع جلساتها وإجراءاتها ومستنداتها وأتعابها في مكان واحد."
          actionLabel={canCreateCase(user) && activeClients.length > 0 ? 'فتح أول قضية' : undefined}
          onAction={canCreateCase(user) && activeClients.length > 0 ? openNewCase : undefined}
        />
      ) : (
        <div className="clay-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 bg-[#EFE4D8]/65 dark:bg-[#1A161C]/75 text-xs text-slate-500">
                  <th className="py-3 px-4 font-medium">رقم القضية</th>
                  <th className="py-3 px-4 font-medium">موضوع القضية</th>
                  <th className="py-3 px-4 font-medium">الموكل</th>
                  <th className="py-3 px-4 font-medium">المحكمة</th>
                  <th className="py-3 px-4 font-medium">المحامي المسؤول</th>
                  <th className="py-3 px-4 font-medium">الحالة</th>
                  <th className="py-3 px-4 font-medium">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10 text-sm">
                {casesPagination.pageItems.map((c) => (
                  <tr
                    key={c.id}
                    onClick={() => {
                      onSelectCase(c.id);
                      setActiveTab('overview');
                    }}
                    className="hover:bg-[#EFE4D8]/50 dark:hover:bg-[#2F2731]/50 cursor-pointer"
                  >
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-[#9E4735] dark:text-[#DF8671]">
                      <div>{c.caseNumber}</div>
                      <div className="text-[11px] text-slate-400 font-normal">{c.internalFileNumber}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 dark:text-white">{c.title}</div>
                      <div className="text-xs text-slate-500">{CASE_TYPE_LABELS[c.caseType]}</div>
                    </td>
                    <td className="py-3 px-4 text-xs font-medium">
                      <span>{data.clients.find((cl) => cl.id === c.clientId)?.fullName || c.clientNameSnapshot}</span>
                      {(c.additionalClientIds?.length ?? 0) > 0 && (
                        <span
                          className="mr-1.5 inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-[#F4EAE0] dark:bg-[#2F2731] text-[#9E4735] dark:text-[#E5937F]"
                          title={(c.additionalClientNamesSnapshot ?? []).join('، ')}
                        >
                          +{c.additionalClientIds?.length}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">{c.courtName}</td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">{c.assignedLawyerName}</td>
                    <td className="py-3 px-4">
                      <StatusLabel
                        tone={c.status === 'closed' ? 'success' : c.status === 'under_appeal' ? 'warning' : 'info'}
                        text={CASE_STATUS_LABELS[c.status]}
                      />
                    </td>
                    <td className="py-3 px-4" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center gap-1">
                        {(user.role === 'owner' ||
                          (['senior_lawyer', 'second_lawyer'].includes(user.role) && user.scope === 'all_office')) && (
                          <button type="button" onClick={() => openEditCase(c)} className="p-1.5 rounded-md text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer" title="تعديل">
                            <Edit2 className="w-4 h-4" />
                          </button>
                        )}
                        {canSoftDelete(user) && (
                          <button type="button" onClick={() => setDeleteTarget(c)} className="p-1.5 rounded-md text-red-600 hover:bg-red-50 cursor-pointer" title="حذف ناعم">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar
            page={casesPagination.page}
            totalPages={casesPagination.totalPages}
            totalItems={casesPagination.totalItems}
            pageSize={casesPagination.pageSize}
            onPageChange={casesPagination.setPage}
          />
        </div>
      )}

      {/* Create / Edit Case Modal */}
      {caseEditorModal}

      <ConfirmActionModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          setSaving(true);
          setPageSyncError(null);
          try {
            const syncResult = await softDeleteCaseWithPartySync({
              actor: user,
              targetCase: deleteTarget,
              label: `القضية ${deleteTarget.caseNumber}`,
            });
            setDeleteTarget(null);
            if (!syncResult.ok) {
              setPageSyncError(
                syncResult.errorMessageAr ||
                  'تعذّر نقل القضية إلى سلة المحذوفات وتحديث صلاحيات الوصول على السجلات المرتبطة.'
              );
            }
            await onRefresh(['cases']);
          } catch {
            setDeleteTarget(null);
            setPageSyncError('تعذّر إتمام نقل القضية أو تحديث صلاحيات الوصول المرتبطة بها.');
          } finally {
            setSaving(false);
          }
        }}
        title="نقل القضية إلى سلة المحذوفات"
        description={`سيتم نقل ملف القضية رقم «${deleteTarget?.caseNumber}» إلى سلة المحذوفات (قابل للاستعادة خلال 30 يوماً بصلاحية المالك).`}
        confirmLabel="نقل للسلة"
        danger
        busy={saving}
      />
    </div>
  );
};
