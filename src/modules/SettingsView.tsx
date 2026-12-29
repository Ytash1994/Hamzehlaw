import React, { useEffect, useMemo, useRef, useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  Settings,
  Trash2,
  RotateCcw,
  HardDriveDownload,
  Upload,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Lock,
  CalendarClock,
  FileCheck2,
  KeyRound,
  FolderArchive,
  HardDrive,
  RefreshCw,
} from 'lucide-react';
import type { BackupRunRecord, OfficeDataBundle, UserProfile } from '../types/legal';
import { db } from '../lib/firebase';
import {
  BackupRestorePartialError,
  cleanText,
  ALL_OFFICE_DATA_SLICES,
  decryptUserOffboardingArchive,
  formatUserFriendlyError,
  loadRecentBackupRuns,
  logAudit,
  parseAndVerifyBackup,
  previewCompleteRestoreImpact,
  purgeCaseWithPartySync,
  purgeEntityPermanently,
  restoreCaseWithPartySync,
  restoreCompleteBackup,
  restoreEntity,
  type CompleteRestorePreview,
  type CompleteRestoreResult,
  type OfficeDataSlice,
  type PartialRestoreReport,
  type RestoreMode,
  type VerifiedBackupResult,
} from '../lib/firestoreService';
import {
  FIREBASE_AUTH_BACKUP_SCOPE_NOTICE_AR,
  MIN_BACKUP_PASSPHRASE_LENGTH,
  sanitizeBackupErrorMessage,
} from '../lib/backupEngine';
import {
  runActivityTriggeredDailyBackup,
  shouldTriggerAutoDailyBackupForToday,
} from '../lib/autoDailyBackupManager';
import {
  clearAutoBackupDevicePassphrase,
  hasAutoBackupDevicePassphrase,
  listAllLocalEncryptedBackups,
  loadAutoBackupDevicePassphrase,
  saveAutoBackupDevicePassphrase,
  type StoredEncryptedBackupRecord,
} from '../lib/localBackupArchiveDb';
import {
  AttachmentsVaultPartialImportError,
  auditLocalAttachmentsCoverage,
  exportEncryptedAttachmentsVault,
  importEncryptedAttachmentsVault,
  type AttachmentsVaultImportReport,
  type AttachmentsVaultPartialImportReport,
  type LocalAttachmentsCoverageReport,
} from '../lib/attachmentsVault';
import { formatFileSize } from '../lib/localAttachmentsDb';
import { formatTimestamp, JORDAN_CITIES } from '../lib/jordanCatalog';
import { useCalendarMode } from '../hooks/useCalendarMode';
import { canManageBackups } from '../lib/permissions';
import { ConfirmActionModal, inputClass, labelClass, StatusLabel } from '../components/UiPrimitives';

interface SettingsViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
  onRefresh: (slices?: readonly OfficeDataSlice[]) => Promise<void>;
  initialTab?: 'general' | 'trash' | 'backup';
  initialTabNonce?: number;
}

interface TrashItem {
  collectionName: string;
  collectionLabel: string;
  id: string;
  label: string;
  deletedAt?: string;
  attachmentsJson?: string;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  user,
  data,
  onRefresh,
  initialTab,
  initialTabNonce,
}) => {
  const [calendarMode] = useCalendarMode();
  const isOwner = user.role === 'owner' && user.isActive;
  const hasBackupAccess = canManageBackups(user);
  const resolvedInitialTab: 'general' | 'trash' | 'backup' = !isOwner && hasBackupAccess
    ? 'backup'
    : (initialTab ?? (isOwner ? 'general' : 'backup'));
  const [tab, setTab] = useState<'general' | 'trash' | 'backup'>(resolvedInitialTab);

  useEffect(() => {
    if (!isOwner && hasBackupAccess) {
      setTab('backup');
      return;
    }
    if (initialTab) {
      setTab(initialTab);
    }
  }, [initialTab, initialTabNonce, isOwner, hasBackupAccess]);

  // General & PDPL settings form
  const s = data.settings;
  const [officeName, setOfficeName] = useState(s?.officeName || 'مكتب المحامي حمزه الشرعة');
  const [barNumber, setBarNumber] = useState(s?.barAssociationNumber || '');
  const [phone, setPhone] = useState(s?.phone || '');
  const [email, setEmail] = useState(s?.email || user.email);
  const [address, setAddress] = useState(s?.address || 'عمّان — المملكة الأردنية الهاشمية');
  const [city, setCity] = useState(s?.city || 'عمّان');
  const [taxNumber, setTaxNumber] = useState(s?.taxNumber || '');
  const [trashRetentionDays, setTrashRetentionDays] = useState(s?.trashRetentionDays ?? 30);
  const [closedCaseArchiveYears, setClosedCaseArchiveYears] = useState(s?.closedCaseArchiveYears ?? 10);
  const [auditLogRetentionYears, setAuditLogRetentionYears] = useState(s?.auditLogRetentionYears ?? 7);
  const [aiEnabled, setAiEnabled] = useState(s?.aiEnabled ?? true);
  const [aiRequirePiiRedaction, setAiRequirePiiRedaction] = useState(s?.aiRequirePiiRedaction ?? true);
  const [aiAllowLegislationWebSearch, setAiAllowLegislationWebSearch] = useState(
    s?.aiAllowLegislationWebSearch ?? true
  );
  const [aiCrossBorderNoticeAccepted, setAiCrossBorderNoticeAccepted] = useState(
    s?.aiCrossBorderNoticeAccepted ?? false
  );

  const settingsHydratedRef = React.useRef(false);
  useEffect(() => {
    if (!s || settingsHydratedRef.current) return;
    settingsHydratedRef.current = true;
    setOfficeName(s.officeName || 'مكتب المحامي حمزه الشرعة');
    setBarNumber(s.barAssociationNumber || '');
    setPhone(s.phone || '');
    setEmail(s.email || user.email);
    setAddress(s.address || 'عمّان — المملكة الأردنية الهاشمية');
    setCity(s.city || 'عمّان');
    setTaxNumber(s.taxNumber || '');
    setTrashRetentionDays(s.trashRetentionDays ?? 30);
    setClosedCaseArchiveYears(s.closedCaseArchiveYears ?? 10);
    setAuditLogRetentionYears(s.auditLogRetentionYears ?? 7);
    setAiEnabled(s.aiEnabled ?? true);
    setAiRequirePiiRedaction(s.aiRequirePiiRedaction ?? true);
    setAiAllowLegislationWebSearch(s.aiAllowLegislationWebSearch ?? true);
    setAiCrossBorderNoticeAccepted(s.aiCrossBorderNoticeAccepted ?? false);
  }, [s, user.email]);

  const [savingSettings, setSavingSettings] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [showAdvancedBackup, setShowAdvancedBackup] = useState(false);
  const [offboardArchiveRaw, setOffboardArchiveRaw] = useState<string | null>(null);
  const [offboardArchiveFileName, setOffboardArchiveFileName] = useState<string | null>(null);
  const [offboardArchivePass, setOffboardArchivePass] = useState('');
  const [offboardArchiveBusy, setOffboardArchiveBusy] = useState(false);
  const [offboardArchiveError, setOffboardArchiveError] = useState<string | null>(null);
  const [offboardArchiveDecrypted, setOffboardArchiveDecrypted] = useState<{
    departingUserName: string;
    exportedAt: string;
    totalRecords: number;
    attachmentsCount: number;
    prettyJson: string;
  } | null>(null);

  // Trash actions
  const [purgeTarget, setPurgeTarget] = useState<TrashItem | null>(null);
  const [trashBusy, setTrashBusy] = useState(false);

  // Backup & Restore state (passphrases are kept in memory only and cleared in finally + unmount/tab-leave)
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [backupPassphraseConfirm, setBackupPassphraseConfirm] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [lastBackupArtifact, setLastBackupArtifact] = useState<{
    backupId: string;
    backupDateAmman: string;
    fileName: string;
    checksum: string;
    totalRecords: number;
    attachmentsCount: number;
    attachmentsTotalBytes: number;
    exportedAt: string;
  } | null>(null);

  // Activity-triggered automatic daily backup & local encrypted archive state (Owner-only)
  const [autoDeviceEnabled, setAutoDeviceEnabled] = useState(false);
  const [autoDevicePassphrase, setAutoDevicePassphrase] = useState('');
  const [autoDevicePassphraseConfirm, setAutoDevicePassphraseConfirm] = useState('');
  const [autoDeviceBusy, setAutoDeviceBusy] = useState(false);
  const [localEncryptedBackups, setLocalEncryptedBackups] = useState<StoredEncryptedBackupRecord[]>([]);
  const [recentBackupRuns, setRecentBackupRuns] = useState<BackupRunRecord[]>([]);

  const [restoreRawText, setRestoreRawText] = useState<string | null>(null);
  const [restoreFileName, setRestoreFileName] = useState<string | null>(null);
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [restoreMode, setRestoreMode] = useState<RestoreMode>('skip_existing');
  const [verifyingBackup, setVerifyingBackup] = useState(false);
  const [dryRunResult, setDryRunResult] = useState<{
    verified: VerifiedBackupResult;
    preview: CompleteRestorePreview;
  } | null>(null);
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false);
  const [restorePreviewExpired, setRestorePreviewExpired] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreReport, setRestoreReport] = useState<CompleteRestoreResult | null>(null);
  const [partialRestoreReport, setPartialRestoreReport] = useState<PartialRestoreReport | null>(null);

  const restoreFileInputRef = useRef<HTMLInputElement | null>(null);
  const vaultImportFileInputRef = useRef<HTMLInputElement | null>(null);
  const restoreConfirmOpenRef = useRef(false);
  const restoreBusyRef = useRef(false);

  // Encrypted IndexedDB Attachments Vault state (Owner-only)
  const [vaultCoverage, setVaultCoverage] = useState<LocalAttachmentsCoverageReport | null>(null);
  const [vaultCoverageLoading, setVaultCoverageLoading] = useState(false);
  const [vaultPassphrase, setVaultPassphrase] = useState('');
  const [vaultPassphraseConfirm, setVaultPassphraseConfirm] = useState('');
  const [vaultExportBusy, setVaultExportBusy] = useState(false);
  const [lastVaultArtifact, setLastVaultArtifact] = useState<{
    fileName: string;
    payloadSha256: string;
    totalFiles: number;
    totalBytes: number;
  } | null>(null);
  const [vaultImportRawText, setVaultImportRawText] = useState<string | null>(null);
  const [vaultImportFileName, setVaultImportFileName] = useState<string | null>(null);
  const [vaultImportPassphrase, setVaultImportPassphrase] = useState('');
  const [vaultImportBusy, setVaultImportBusy] = useState(false);
  const [vaultImportReport, setVaultImportReport] = useState<AttachmentsVaultImportReport | null>(null);
  const [vaultPartialImportReport, setVaultPartialImportReport] =
    useState<AttachmentsVaultPartialImportReport | null>(null);

  const backupStatus = data.backupStatus ?? null;
  const effectiveLastBackupAt = backupStatus?.lastBackupAt || s?.lastBackupAt;
  const RESTORE_PREVIEW_TTL_MS = 5 * 60 * 1000;

  const resetRestoreFileInput = () => {
    if (restoreFileInputRef.current) {
      restoreFileInputRef.current.value = '';
    }
  };

  const resetVaultImportFileInput = () => {
    if (vaultImportFileInputRef.current) {
      vaultImportFileInputRef.current.value = '';
    }
  };

  useEffect(() => {
    restoreConfirmOpenRef.current = restoreConfirmOpen;
  }, [restoreConfirmOpen]);

  useEffect(() => {
    restoreBusyRef.current = restoreBusy;
  }, [restoreBusy]);

  const clearSensitiveBackupAndVaultMemory = () => {
    setBackupPassphrase('');
    setBackupPassphraseConfirm('');
    setAutoDevicePassphrase('');
    setAutoDevicePassphraseConfirm('');
    setRestorePassphrase('');
    setRestoreRawText(null);
    setRestoreFileName(null);
    setDryRunResult(null);
    setRestoreConfirmOpen(false);
    setRestorePreviewExpired(false);
    setVaultPassphrase('');
    setVaultPassphraseConfirm('');
    setVaultImportPassphrase('');
    setVaultImportRawText(null);
    setVaultImportFileName(null);
    resetRestoreFileInput();
    resetVaultImportFileInput();
  };

  // Clear ALL sensitive passphrases & decrypted/raw restore/vault payloads when leaving Backup tab or unmounting
  useEffect(() => {
    if (tab !== 'backup') {
      clearSensitiveBackupAndVaultMemory();
    }
    return () => {
      clearSensitiveBackupAndVaultMemory();
    };
  }, [tab]);

  // Auto-expire decrypted restore preview from memory after 5 minutes max (never weakens TTL)
  useEffect(() => {
    if (!dryRunResult) return;
    const timer = window.setTimeout(() => {
      // If restore execution is already in-flight, let handleExecuteRestore finish and clean up
      // without abruptly dismissing the confirmation dialog mid-execution.
      if (restoreBusyRef.current) {
        return;
      }
      setDryRunResult(null);
      setRestoreRawText(null);
      setRestoreFileName(null);
      setRestorePassphrase('');
      resetRestoreFileInput();
      if (restoreConfirmOpenRef.current) {
        // Sensitive data is purged immediately at 5:00, while keeping the modal visible
        // with an explicit expiration notice and disabled confirm button instead of closing abruptly.
        setRestorePreviewExpired(true);
      } else {
        setRestoreConfirmOpen(false);
      }
      setStatusBanner(
        'تم مسح معاينة النسخة الاحتياطية المفكوكة من الذاكرة تلقائياً بعد مرور 5 دقائق حفاظاً على سرية البيانات.'
      );
    }, RESTORE_PREVIEW_TTL_MS);
    return () => window.clearTimeout(timer);
  }, [dryRunResult]);

  // Audit local IndexedDB binary attachments coverage whenever an authorized backup user opens the Backup tab
  const refreshVaultCoverage = async () => {
    if (!hasBackupAccess) return;
    setVaultCoverageLoading(true);
    try {
      const report = await auditLocalAttachmentsCoverage(data.documents);
      setVaultCoverage(report);
    } catch {
      setVaultCoverage(null);
    } finally {
      setVaultCoverageLoading(false);
    }
  };

  const refreshLocalBackupState = async () => {
    if (!hasBackupAccess) return;
    try {
      const [hasKey, archived, runs] = await Promise.all([
        hasAutoBackupDevicePassphrase(),
        listAllLocalEncryptedBackups(),
        loadRecentBackupRuns(user, 8),
      ]);
      setAutoDeviceEnabled(hasKey);
      setLocalEncryptedBackups(archived);
      setRecentBackupRuns(runs);
    } catch {
      // Non-fatal UI load error
    }
  };

  useEffect(() => {
    if (tab === 'backup' && hasBackupAccess) {
      void refreshVaultCoverage();
      void refreshLocalBackupState();
    }
  }, [tab, hasBackupAccess, data.documents]);

  const trashItems = useMemo<TrashItem[]>(() => {
    const list: TrashItem[] = [];
    for (const c of data.clients.filter((x) => x.isDeleted)) {
      list.push({ collectionName: 'clients', collectionLabel: 'موكل', id: c.id, label: c.fullName, deletedAt: c.deletedAt });
    }
    for (const o of data.opponents.filter((x) => x.isDeleted)) {
      list.push({ collectionName: 'opponents', collectionLabel: 'خصم', id: o.id, label: o.fullName });
    }
    for (const cs of data.cases.filter((x) => x.isDeleted)) {
      list.push({
        collectionName: 'cases',
        collectionLabel: 'قضية',
        id: cs.id,
        label: `${cs.caseNumber} — ${cs.title}`,
        deletedAt: cs.deletedAt,
      });
    }
    for (const d of data.documents.filter((x) => x.isDeleted)) {
      list.push({
        collectionName: 'documents',
        collectionLabel: 'مستند',
        id: d.id,
        label: d.title,
        deletedAt: d.deletedAt,
        attachmentsJson: d.attachmentsJson,
      });
    }
    for (const f of data.financialEntries.filter((x) => x.isDeleted)) {
      list.push({
        collectionName: 'financial_entries',
        collectionLabel: 'قيد مالي',
        id: f.id,
        label: f.description,
        deletedAt: f.deletedAt,
      });
    }
    for (const p of data.poas.filter((x) => x.isDeleted)) {
      list.push({
        collectionName: 'power_of_attorneys',
        collectionLabel: 'وكالة',
        id: p.id,
        label: `${p.poaNumber} — ${p.clientNameSnapshot}`,
      });
    }
    for (const t of data.tasks.filter((x) => x.isDeleted)) {
      list.push({ collectionName: 'tasks', collectionLabel: 'مهمة', id: t.id, label: t.title });
    }
    for (const h of data.hearings.filter((x) => x.isDeleted)) {
      list.push({
        collectionName: 'hearings',
        collectionLabel: 'جلسة',
        id: h.id,
        label: `${h.hearingDate} — ${h.caseNumberSnapshot || h.purpose}`,
      });
    }
    for (const pr of data.procedures.filter((x) => x.isDeleted)) {
      list.push({ collectionName: 'procedures', collectionLabel: 'إجراء', id: pr.id, label: pr.title });
    }
    for (const j of data.judgments.filter((x) => x.isDeleted)) {
      list.push({
        collectionName: 'judgments',
        collectionLabel: 'حكم',
        id: j.id,
        label: `قرار رقم ${j.judgmentNumber}`,
      });
    }
    for (const n of data.caseNotes.filter((x) => x.isDeleted)) {
      const snippet = n.content.length > 60 ? `${n.content.slice(0, 60)}…` : n.content;
      list.push({
        collectionName: 'case_notes',
        collectionLabel: 'ملاحظة قضية',
        id: n.id,
        label: snippet || 'ملاحظة على القضية',
      });
    }
    return list;
  }, [data]);

  const trashSliceForCollection = (collectionName: string): readonly OfficeDataSlice[] => {
    const map: Record<string, readonly OfficeDataSlice[]> = {
      clients: ['clients'],
      opponents: ['opponents'],
      cases: ['cases', 'clients', 'opponents', 'poas'],
      documents: ['documents'],
      financial_entries: ['financialEntries'],
      power_of_attorneys: ['poas'],
      tasks: ['tasks'],
      hearings: ['hearings'],
      procedures: ['procedures'],
      judgments: ['judgments'],
      case_notes: ['caseNotes'],
    };
    return map[collectionName] ?? ['settings'];
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setStatusBanner(null);
    setErrorBanner(null);
    try {
      await setDoc(
        doc(db, 'office_settings', 'primary'),
        {
          officeName: cleanText(officeName, 160),
          appDisplayName: 'مكتبي القانوني',
          barAssociationNumber: cleanText(barNumber, 60),
          phone: cleanText(phone, 40),
          email: cleanText(email, 160),
          address: cleanText(address, 300),
          city: cleanText(city, 80),
          taxNumber: cleanText(taxNumber, 60),
          currency: 'JOD',
          trashRetentionDays: Math.min(365, Math.max(7, Number(trashRetentionDays) || 30)),
          closedCaseArchiveYears: Math.min(50, Math.max(1, Number(closedCaseArchiveYears) || 10)),
          auditLogRetentionYears: Math.min(50, Math.max(1, Number(auditLogRetentionYears) || 7)),
          aiEnabled,
          aiRequirePiiRedaction,
          aiAllowLegislationWebSearch,
          aiCrossBorderNoticeAccepted,
          storageMode: 'spark_metadata_only',
          ...(s?.lastBackupAt ? { lastBackupAt: s.lastBackupAt } : {}),
          updatedAt: serverTimestamp(),
          updatedBy: user.uid,
        },
        { merge: true }
      );
      await logAudit(user, 'update', 'office_settings', 'primary', 'تحديث إعدادات المكتب وسياسات الاحتفاظ والذكاء الاصطناعي');
      setStatusBanner('تم حفظ إعدادات المكتب وسياسات الامتثال بنجاح.');
      await onRefresh(['settings']);
    } catch (err) {
      setErrorBanner(
        formatUserFriendlyError(err, 'تعذّر حفظ إعدادات المكتب وسياسات الامتثال. يُرجى المحاولة مجدداً.')
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const handleRestoreTrashItem = async (item: TrashItem) => {
    setTrashBusy(true);
    setStatusBanner(null);
    setErrorBanner(null);
    const refreshSlices = trashSliceForCollection(item.collectionName);
    try {
      if (item.collectionName === 'cases') {
        const restoredCase = data.cases.find((c) => c.id === item.id);
        if (restoredCase) {
          const syncResult = await restoreCaseWithPartySync({
            actor: user,
            targetCase: restoredCase,
            label: item.label,
          });
          if (!syncResult.ok) {
            setErrorBanner(
              syncResult.errorMessageAr ||
                `تعذّرت استعادة (${item.collectionLabel}): ${item.label} وتحديث صلاحيات الوصول على السجلات المرتبطة.`
            );
            await onRefresh(refreshSlices);
            return;
          }
        } else {
          await restoreEntity(user, item.collectionName, item.id, item.label);
        }
      } else {
        await restoreEntity(user, item.collectionName, item.id, item.label);
      }
      setStatusBanner(`تمت استعادة (${item.collectionLabel}): ${item.label}`);
      await onRefresh(refreshSlices);
    } catch {
      setErrorBanner(`تعذّرت استعادة (${item.collectionLabel}): ${item.label} أو مزامنة صلاحياتها.`);
    } finally {
      setTrashBusy(false);
    }
  };

  const handleConfirmPurge = async () => {
    if (!purgeTarget) return;
    setTrashBusy(true);
    setErrorBanner(null);
    setStatusBanner(null);
    const refreshSlices = trashSliceForCollection(purgeTarget.collectionName);
    try {
      if (purgeTarget.collectionName === 'cases') {
        const targetCase = data.cases.find((c) => c.id === purgeTarget.id);
        if (targetCase) {
          const syncResult = await purgeCaseWithPartySync({
            actor: user,
            targetCase,
            label: purgeTarget.label,
          });
          if (!syncResult.ok) {
            setErrorBanner(
              syncResult.errorMessageAr ||
                `تعذّر الحذف النهائي للسجل: ${purgeTarget.label} وتحديث سجلات التنسيق المرتبطة.`
            );
            setPurgeTarget(null);
            await onRefresh(refreshSlices);
            return;
          }
        } else {
          await purgeEntityPermanently(
            user,
            purgeTarget.collectionName,
            purgeTarget.id,
            purgeTarget.label,
            purgeTarget.attachmentsJson
          );
        }
      } else {
        await purgeEntityPermanently(
          user,
          purgeTarget.collectionName,
          purgeTarget.id,
          purgeTarget.label,
          purgeTarget.attachmentsJson
        );
      }
      setStatusBanner(`تم الحذف النهائي للسجل: ${purgeTarget.label}`);
      setPurgeTarget(null);
      await onRefresh(refreshSlices);
    } catch (err) {
      setErrorBanner(
        formatUserFriendlyError(err, `تعذّر الحذف النهائي للسجل: ${purgeTarget.label}.`)
      );
      setPurgeTarget(null);
    } finally {
      setTrashBusy(false);
    }
  };

  const isTrashRetentionOverdue = (deletedAt?: string) => {
    if (!deletedAt) return false;
    const ms = new Date(deletedAt).getTime();
    if (Number.isNaN(ms)) return false;
    const ageDays = (Date.now() - ms) / (1000 * 60 * 60 * 24);
    return ageDays >= (s?.trashRetentionDays ?? 30);
  };

  const backupRecent = useMemo(() => {
    if (!effectiveLastBackupAt) return false;
    const diffDays = (Date.now() - new Date(effectiveLastBackupAt).getTime()) / (1000 * 60 * 60 * 24);
    return diffDays <= 7;
  }, [effectiveLastBackupAt]);

  const COLLECTION_LABELS_AR: Record<string, string> = {
    clients: 'الموكلون',
    opponents: 'الخصوم',
    cases: 'القضايا',
    hearings: 'الجلسات',
    procedures: 'الإجراءات والمواعيد',
    documents: 'المستندات',
    judgments: 'الأحكام',
    case_notes: 'ملاحظات القضايا',
    case_timeline: 'الخط الزمني للقضايا',
    power_of_attorneys: 'الوكالات',
    tasks: 'المهام',
    financial_entries: 'القيود المالية',
  };

  const PHASE_LABELS_AR: Record<PartialRestoreReport['phaseFailed'], string> = {
    core_parties: 'المرحلة 1 — الموكلون والخصوم والوكالات',
    cases: 'المرحلة 2 — القضايا وسجلات تنسيق الأطراف',
    case_children: 'المرحلة 3 — السجلات الفرعية المرتبطة بالقضايا',
    office_settings: 'المرحلة 4 — إعدادات المكتب',
  };

  const triggerFileDownload = (fileName: string, content: string) => {
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const handleCreateBackup = async () => {
    setBackupBusy(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      if (!hasBackupAccess) {
        setErrorBanner('غير مصرح: إنشاء النسخ الاحتياطية محصور بمدير النظام (Admin) أو المحامي الأول المخوّل بالنسخ الاحتياطي.');
        return;
      }
      const trimmedPass = backupPassphrase.trim();
      if (trimmedPass.length < MIN_BACKUP_PASSPHRASE_LENGTH) {
        setErrorBanner(
          `التشفير إلزامي: يجب إدخال كلمة مرور قوية لا تقل عن ${MIN_BACKUP_PASSPHRASE_LENGTH} حرفاً قبل إنشاء النسخة الاحتياطية الكاملة.`
        );
        return;
      }
      if (trimmedPass !== backupPassphraseConfirm.trim()) {
        setErrorBanner('كلمتا مرور التشفير غير متطابقتين — يرجى التحقق قبل المتابعة.');
        return;
      }

      const result = await runActivityTriggeredDailyBackup({
        actor: user,
        passphrase: trimmedPass,
        mode: 'manual',
      });

      if (result.status === 'skipped_lock_contention') {
        setErrorBanner(result.messageAr);
        return;
      }
      if (!result.artifact) {
        setStatusBanner(result.messageAr);
        return;
      }

      triggerFileDownload(result.artifact.fileName, result.artifact.content);

      setLastBackupArtifact({
        backupId: result.artifact.backupId,
        backupDateAmman: result.artifact.backupDateAmman,
        fileName: result.artifact.fileName,
        checksum: result.artifact.payloadSha256,
        totalRecords: result.artifact.totalAllFirestoreDocs,
        attachmentsCount: result.artifact.attachmentsCount,
        attachmentsTotalBytes: result.artifact.attachmentsTotalBytes,
        exportedAt: result.artifact.exportedAt,
      });
      setStatusBanner(
        result.status === 'verified_superseded'
          ? `تم إنشاء وتنزيل النسخة الاحتياطية الكاملة (${result.artifact.fileName})، مع الإبقاء على النسخة الأحدث المعتمدة على الخادم كنسخة رسمية.`
          : `تم إنشاء وتشفير واعتماد النسخة الاحتياطية الكاملة (${result.artifact.fileName}) بنجاح — ${result.artifact.totalAllFirestoreDocs} سجل Firestore + ${result.artifact.attachmentsCount} مرفق ثنائي.`
      );
      await Promise.all([onRefresh(), refreshLocalBackupState(), refreshVaultCoverage()]);
    } catch (err) {
      setErrorBanner(sanitizeBackupErrorMessage(err, 'تعذّر إنشاء النسخة الاحتياطية الكاملة.'));
      await refreshLocalBackupState();
    } finally {
      setBackupPassphrase('');
      setBackupPassphraseConfirm('');
      setBackupBusy(false);
    }
  };

  const handleEnableAutoDailyDevice = async () => {
    setAutoDeviceBusy(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      if (!hasBackupAccess) return;
      const trimmed = autoDevicePassphrase.trim();
      if (trimmed.length < MIN_BACKUP_PASSPHRASE_LENGTH) {
        setErrorBanner(
          `يجب إدخال كلمة مرور قوية لا تقل عن ${MIN_BACKUP_PASSPHRASE_LENGTH} حرفاً لتفعيل النسخ التلقائي على هذا الجهاز.`
        );
        return;
      }
      if (trimmed !== autoDevicePassphraseConfirm.trim()) {
        setErrorBanner('كلمتا مرور التشفير غير متطابقتين.');
        return;
      }
      await saveAutoBackupDevicePassphrase(trimmed);
      setAutoDeviceEnabled(true);
      const eligibility = await shouldTriggerAutoDailyBackupForToday({ actor: user });
      if (eligibility.needed) {
        const autoRes = await runActivityTriggeredDailyBackup({
          actor: user,
          passphrase: trimmed,
          mode: 'daily_auto_activity',
        });
        setStatusBanner(
          `تم تفعيل النسخ التلقائي على هذا الجهاز وتشغيل نسخة اليوم (${eligibility.ammanDate}) بنجاح: ${autoRes.messageAr}`
        );
        await Promise.all([onRefresh(), refreshLocalBackupState(), refreshVaultCoverage()]);
      } else if (eligibility.reason === 'BEFORE_SCHEDULED_TIME') {
        setStatusBanner(
          `تم تفعيل النسخ الاحتياطي اليومي التلقائي على هذا الجهاز — ستعمل نسخة اليوم (${eligibility.ammanDate}) تلقائياً بتمام الساعة 3:00 عصراً بتوقيت الأردن.`
        );
      } else {
        setStatusBanner(
          'تم تفعيل النسخ الاحتياطي اليومي التلقائي على هذا الجهاز (مرة يومياً بتمام الساعة 3:00 عصراً بتوقيت الأردن) باستخدام مفتاح WebCrypto غير قابل للاستخراج.'
        );
      }
    } catch (err) {
      setErrorBanner(sanitizeBackupErrorMessage(err, 'تعذّر تفعيل النسخ التلقائي على هذا الجهاز.'));
    } finally {
      setAutoDevicePassphrase('');
      setAutoDevicePassphraseConfirm('');
      setAutoDeviceBusy(false);
    }
  };

  const handleDisableAutoDailyDevice = async () => {
    setAutoDeviceBusy(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      await clearAutoBackupDevicePassphrase();
      setAutoDeviceEnabled(false);
      setStatusBanner('تم إلغاء تفعيل النسخ اليومي التلقائي على هذا الجهاز ومسح مفتاح الحماية المحلي.');
    } catch (err) {
      setErrorBanner(sanitizeBackupErrorMessage(err, 'تعذّر إلغاء تفعيل النسخ التلقائي.'));
    } finally {
      setAutoDeviceBusy(false);
    }
  };

  const handleRetryAutoDailyNow = async () => {
    setAutoDeviceBusy(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const passphrase = await loadAutoBackupDevicePassphrase();
      if (!passphrase) {
        setErrorBanner('فعّل النسخ اليومي التلقائي على هذا الجهاز أولاً أو استخدم زر «إنشاء نسخة احتياطية كاملة» بكلمة المرور.');
        return;
      }
      const result = await runActivityTriggeredDailyBackup({
        actor: user,
        passphrase,
        mode: 'daily_auto_activity',
      });
      setStatusBanner(result.messageAr);
      await Promise.all([onRefresh(), refreshLocalBackupState(), refreshVaultCoverage()]);
    } catch (err) {
      setErrorBanner(
        sanitizeBackupErrorMessage(
          err,
          'فشلت إعادة المحاولة — تم الحفاظ على آخر نسخة احتياطية صالحة معتمدة دون أي تغيير.'
        )
      );
      await refreshLocalBackupState();
    } finally {
      setAutoDeviceBusy(false);
    }
  };

  const handleExportAttachmentsVault = async () => {
    setVaultExportBusy(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      if (!hasBackupAccess) {
        setErrorBanner('غير مصرح: تصدير خزنة المرفقات المحلية محصور بمدير النظام (Admin) أو المخوّل بالنسخ الاحتياطي.');
        return;
      }
      const trimmedPass = vaultPassphrase.trim();
      if (trimmedPass.length < MIN_BACKUP_PASSPHRASE_LENGTH) {
        setErrorBanner(
          `يجب إدخال كلمة مرور قوية لا تقل عن ${MIN_BACKUP_PASSPHRASE_LENGTH} حرفاً لتشفير خزنة المرفقات.`
        );
        return;
      }
      if (trimmedPass !== vaultPassphraseConfirm.trim()) {
        setErrorBanner('كلمتا مرور تشفير خزنة المرفقات غير متطابقتين.');
        return;
      }

      const vault = await exportEncryptedAttachmentsVault({
        actor: user,
        passphrase: trimmedPass,
      });

      const blob = new Blob([vault.content], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = vault.fileName;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);

      setLastVaultArtifact({
        fileName: vault.fileName,
        payloadSha256: vault.payloadSha256,
        totalFiles: vault.totalFiles,
        totalBytes: vault.totalBytes,
      });
      await logAudit(
        user,
        'export',
        'attachments_vault',
        'local_indexeddb',
        `تصدير خزنة المرفقات المحلية المشفّرة (${vault.totalFiles} ملف — ${formatFileSize(vault.totalBytes)})`
      );
      setStatusBanner(
        `تم إنشاء وتشفير والتحقق من خزنة المرفقات المحلية (${vault.fileName}) بنجاح — ${vault.totalFiles} ملف.`
      );
    } catch (err) {
      setErrorBanner(sanitizeBackupErrorMessage(err, 'تعذّر تصدير خزنة المرفقات المحلية.'));
    } finally {
      setVaultPassphrase('');
      setVaultPassphraseConfirm('');
      setVaultExportBusy(false);
    }
  };

  const handleSelectVaultImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    setVaultImportReport(null);
    setVaultPartialImportReport(null);
    setErrorBanner(null);
    const file = e.target.files?.[0];
    if (!file) return;
    setVaultImportFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      setVaultImportRawText(String(reader.result ?? ''));
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleImportAttachmentsVault = async () => {
    if (!vaultImportRawText) return;
    setVaultImportBusy(true);
    setErrorBanner(null);
    setStatusBanner(null);
    setVaultPartialImportReport(null);
    try {
      if (!hasBackupAccess) {
        setErrorBanner('غير مصرح: استيراد خزنة المرفقات محصور بمدير النظام (Admin) أو المخوّل بالنسخ الاحتياطي.');
        return;
      }
      const report = await importEncryptedAttachmentsVault({
        actor: user,
        rawVaultText: vaultImportRawText,
        passphrase: vaultImportPassphrase,
      });
      setVaultImportReport(report);
      setVaultImportRawText(null);
      setVaultImportFileName(null);
      resetVaultImportFileInput();
      const conflictNote =
        report.conflictingCount > 0 ? `، تعارض بصمة SHA-256 لملفات قائمة: ${report.conflictingCount}` : '';
      await logAudit(
        user,
        'restore',
        'attachments_vault',
        'local_indexeddb',
        `استيراد خزنة المرفقات المحلية: استيراد ${report.importedCount} ملف، تخطي ${report.skippedExistingCount} موجود مسبقاً${conflictNote}`
      );
      setStatusBanner(
        report.conflictingCount > 0
          ? `تم استيراد ${report.importedCount} ملف جديد، لكن تم اكتشاف ${report.conflictingCount} ملف موجود مسبقاً ببصمة SHA-256 مختلفة عن الخزنة (لم يُستبدل تلقائياً — راجع التنبيه أدناه).`
          : `تم التحقق واستيراد خزنة المرفقات بنجاح: استيراد ${report.importedCount} ملف جديد وتخطي ${report.skippedExistingCount} ملف مطابق مسبقاً دون حذف أي ملف.`
      );
      await refreshVaultCoverage();
    } catch (err) {
      if (err instanceof AttachmentsVaultPartialImportError) {
        setVaultPartialImportReport(err.partialReport);
        setErrorBanner(sanitizeBackupErrorMessage(err, 'انقطع استيراد خزنة المرفقات في منتصف التنفيذ.'));
        await logAudit(
          user,
          'restore',
          'attachments_vault',
          err.partialReport.failedId || 'local_indexeddb',
          `توقف استيراد جزئي لخزنة المرفقات: استيراد ${err.partialReport.importedCount}، تخطي ${err.partialReport.skippedExistingCount}، متبقي ${err.partialReport.remainingIds.length}`
        );
      } else {
        const safeErr = sanitizeBackupErrorMessage(err, 'تعذّر التحقق من خزنة المرفقات أو استيرادها.');
        setErrorBanner(safeErr);
        await logAudit(
          user,
          'restore',
          'attachments_vault',
          'local_indexeddb',
          `فشل استيراد خزنة المرفقات المحلية: ${safeErr}`
        );
      }
    } finally {
      setVaultImportPassphrase('');
      setVaultImportBusy(false);
    }
  };

  const handleSelectRestoreFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    setDryRunResult(null);
    setRestorePreviewExpired(false);
    setRestoreReport(null);
    setPartialRestoreReport(null);
    setErrorBanner(null);
    const file = e.target.files?.[0];
    if (!file) return;
    setRestoreFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      setRestoreRawText(String(reader.result ?? ''));
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleDryRunVerify = async () => {
    if (!restoreRawText) return;
    setVerifyingBackup(true);
    setRestorePreviewExpired(false);
    setErrorBanner(null);
    setStatusBanner(null);
    setRestoreReport(null);
    setPartialRestoreReport(null);
    try {
      if (!hasBackupAccess) {
        setErrorBanner('غير مصرح: استعادة النسخ الاحتياطية محصورة بمدير النظام (Admin) أو المخوّل بالنسخ الاحتياطي.');
        return;
      }
      const verified = await parseAndVerifyBackup(restoreRawText, restorePassphrase || undefined);
      const preview = await previewCompleteRestoreImpact(user, verified);
      setDryRunResult({ verified, preview });
    } catch (err) {
      setDryRunResult(null);
      setErrorBanner(
        sanitizeBackupErrorMessage(err, 'فشل التحقق من ملف النسخة الاحتياطية أو كلمة المرور.')
      );
    } finally {
      setRestorePassphrase('');
      setVerifyingBackup(false);
    }
  };

  const handleExecuteRestore = async () => {
    if (!dryRunResult || !dryRunResult.preview.valid || restorePreviewExpired) return;
    setRestoreBusy(true);
    setErrorBanner(null);
    setStatusBanner(null);
    setPartialRestoreReport(null);
    setVaultPartialImportReport(null);
    try {
      const report = await restoreCompleteBackup(user, dryRunResult.verified, {
        mode: restoreMode,
      });
      setRestoreReport(report);
      setRestoreConfirmOpen(false);
      setRestorePreviewExpired(false);
      setDryRunResult(null);
      setRestoreRawText(null);
      setRestoreFileName(null);
      resetRestoreFileInput();
      setStatusBanner(
        `اكتملت الاستعادة الكاملة بنجاح: Firestore (${report.createdCount} إنشاء، ${report.mergedCount} دمج، ${report.skippedExistingCount} تخطي، ${report.usersRestored} مستخدمين، ${report.invitesRestored} دعوات) + المرفقات الثنائية (${report.attachmentsReport.importedCount} مستعادة، ${report.attachmentsReport.skippedExistingCount} موجودة).`
      );
      await Promise.all([onRefresh(ALL_OFFICE_DATA_SLICES), refreshVaultCoverage(), refreshLocalBackupState()]);
    } catch (err) {
      setRestoreConfirmOpen(false);
      setRestorePreviewExpired(false);
      if (err instanceof BackupRestorePartialError) {
        setPartialRestoreReport(err.partialReport);
        setErrorBanner(sanitizeBackupErrorMessage(err, 'انقطعت عملية الاستعادة في منتصف التنفيذ.'));
      } else if (err instanceof AttachmentsVaultPartialImportError) {
        setVaultPartialImportReport(err.partialReport);
        setErrorBanner(
          sanitizeBackupErrorMessage(err, 'تمت استعادة سجلات Firestore ولكن انقطعت استعادة المرفقات الثنائية.')
        );
      } else {
        setErrorBanner(
          sanitizeBackupErrorMessage(err, 'تعذّرت عملية الاستعادة — لم يتم تنفيذ استعادة تلقائية.')
        );
      }
    } finally {
      setRestorePassphrase('');
      setRestoreBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Settings className="w-5 h-5 text-[#9E4735] dark:text-[#DF8671]" />
            {isOwner ? 'الإعدادات، الخصوصية، وسلة المحذوفات' : 'النسخ الاحتياطي المشفّر للمكتب'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {isOwner
              ? 'إدارة بيانات مكتب المحامي حمزه الشرعة، سياسات الاحتفاظ الأردنية (PDPL)، استعادة المحذوفات، والنسخ الاحتياطي المشفّر AES-256.'
              : 'إنشاء وتنزيل واستعادة النسخ الاحتياطية المشفّرة AES-256 والنسخ اليومي التلقائي وخزنة المرفقات (وفق صلاحية النسخ الاحتياطي الممنوحة).'}
          </p>
        </div>

        <div className="flex items-center gap-1.5 clay-card-sm p-1 self-start">
          {isOwner && (
            <button
              type="button"
              onClick={() => setTab('general')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                tab === 'general'
                  ? 'clay-btn-primary'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              المكتب والامتثال
            </button>
          )}
          {isOwner && (
            <button
              type="button"
              onClick={() => setTab('trash')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                tab === 'trash'
                  ? 'clay-btn-primary'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              سلة المحذوفات ({trashItems.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab('backup')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              tab === 'backup'
                ? 'clay-btn-primary'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            النسخ الاحتياطي
          </button>
        </div>
      </div>

      {statusBanner && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusBanner}</span>
        </div>
      )}

      {errorBanner && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorBanner}</span>
        </div>
      )}

      {/* TAB 1: GENERAL & PDPL */}
      {tab === 'general' && isOwner && (
        <form onSubmit={handleSaveSettings} className="space-y-5">
          <div className="clay-card p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white border-b border-slate-100 dark:border-slate-800 pb-2.5">
              بيانات مكتب المحاماة الرسمية
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label className={labelClass}>اسم المكتب *</label>
                <input required value={officeName} onChange={(e) => setOfficeName(e.target.value)} className={inputClass} />
              </div>
              <div>
                <label className={labelClass}>رقم الانتساب في نقابة المحامين الأردنيين</label>
                <input value={barNumber} onChange={(e) => setBarNumber(e.target.value)} className={inputClass} />
              </div>
              <div>
                <label className={labelClass}>الرقم الضريبي (اختياري)</label>
                <input value={taxNumber} onChange={(e) => setTaxNumber(e.target.value)} className={inputClass} />
              </div>
              <div>
                <label className={labelClass}>هاتف المكتب</label>
                <input value={phone} onChange={(e) => setPhone(e.target.value)} className={inputClass} dir="ltr" />
              </div>
              <div>
                <label className={labelClass}>البريد الإلكتروني الرسمي</label>
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} dir="ltr" />
              </div>
              <div>
                <label className={labelClass}>المدينة</label>
                <select value={city} onChange={(e) => setCity(e.target.value)} className={inputClass}>
                  {JORDAN_CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <label className={labelClass}>العنوان التفصيلي</label>
                <input value={address} onChange={(e) => setAddress(e.target.value)} className={inputClass} />
              </div>
            </div>
          </div>

          <div className="clay-card p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white border-b border-slate-100 dark:border-slate-800 pb-2.5">
              سياسات الاحتفاظ بالبيانات والامتثال لقانون حماية البيانات الشخصية الأردني (24 لسنة 2023)
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className={labelClass}>مدة بقاء المحذوفات في السلة (أيام)</label>
                <input
                  type="number"
                  min={7}
                  max={365}
                  value={trashRetentionDays}
                  onChange={(e) => setTrashRetentionDays(Number(e.target.value))}
                  className={`${inputClass} tabular-nums`}
                />
              </div>
              <div>
                <label className={labelClass}>الاحتفاظ بملفات القضايا المنتهية (سنوات)</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={closedCaseArchiveYears}
                  onChange={(e) => setClosedCaseArchiveYears(Number(e.target.value))}
                  className={`${inputClass} tabular-nums`}
                />
              </div>
              <div>
                <label className={labelClass}>الاحتفاظ بسجل التدقيق (سنوات)</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={auditLogRetentionYears}
                  onChange={(e) => setAuditLogRetentionYears(Number(e.target.value))}
                  className={`${inputClass} tabular-nums`}
                />
              </div>
            </div>

            <div className="pt-2 space-y-3 border-t border-slate-100 dark:border-slate-800">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                ضوابط المساعد القانوني الذكي ونقل البيانات عبر الحدود
              </div>
              <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input type="checkbox" checked={aiEnabled} onChange={(e) => setAiEnabled(e.target.checked)} />
                تفعيل وحدة المساعد القانوني الذكي لأعضاء المكتب المصرح لهم
              </label>
              <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={aiRequirePiiRedaction}
                  onChange={(e) => setAiRequirePiiRedaction(e.target.checked)}
                />
                إلزام إخفاء الهوية والبيانات الشخصية (PII Redaction) تلقائياً قبل أي إرسال للذكاء الاصطناعي (موصى به بشدة)
              </label>
              <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={aiAllowLegislationWebSearch}
                  onChange={(e) => setAiAllowLegislationWebSearch(e.target.checked)}
                />
                السماح بالبحث المدعوم بالمصادر الرسمية للتشريعات الأردنية (ديوان التشريع والرأي)
              </label>
              <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={aiCrossBorderNoticeAccepted}
                  onChange={(e) => setAiCrossBorderNoticeAccepted(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  أُقرّ بمراجعة تقييم مخاطر نقل البيانات خارج الأردن (المادة 15 من قانون حماية البيانات الشخصية الأردني)، مع الالتزام بعدم إرسال وثائق الهوية أو بيانات الموكلين السرية للغاية إلى أي مزود خارجي.
                </span>
              </label>
            </div>

            <div className="p-3.5 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 flex items-center justify-between gap-4 text-xs">
              <div>
                <div className="font-semibold text-slate-800 dark:text-slate-200">وضع التخزين السحابي الحالي</div>
                <div className="text-slate-500 mt-0.5">
                  وضع Spark المجاني (Zero-Blaze): لا يتم تفعيل Firebase Storage المدفوع إلا بموافقة مسبقة منك.
                </div>
              </div>
              <StatusLabel tone="success" text="Spark مجاني (Zero-Blaze)" />
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={savingSettings}
                className="px-5 py-2.5 text-xs font-semibold rounded-lg clay-btn-primary cursor-pointer disabled:opacity-50"
              >
                {savingSettings ? 'جارٍ الحفظ...' : 'حفظ الإعدادات'}
              </button>
            </div>
          </div>

          {/* Production Readiness Checklist */}
          <div className="clay-card p-5 space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#9E4735] dark:text-[#DF8671]" />
                قائمة جاهزية الإطلاق الإنتاجي للمكتب
              </h2>
              <span className="text-[11px] text-slate-500">مراجعة أمنية وتشغيلية سريعة</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/60 flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-emerald-900 dark:text-emerald-200">حساب التجربة المؤقت (Admin)</div>
                  <div className="text-[11px] text-emerald-800/90 dark:text-emerald-300 mt-0.5">
                    تم إلغاء حساب التجربة نهائياً والاعتماد على تسجيل الدخول الموثّق عبر Google.
                  </div>
                </div>
                <StatusLabel tone="success" text="ملغى ومؤمّن" />
              </div>

              <div className="p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-white">إقرار نقل البيانات (PDPL م.15)</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {aiCrossBorderNoticeAccepted
                      ? 'تم توثيق مراجعة ضوابط حماية البيانات الشخصية الأردنية.'
                      : 'فعّل خيار الإقرار أعلاه واحفظ الإعدادات لتوثيق الامتثال.'}
                  </div>
                </div>
                <StatusLabel
                  tone={aiCrossBorderNoticeAccepted ? 'success' : 'warning'}
                  text={aiCrossBorderNoticeAccepted ? 'موثّق' : 'بانتظار التأكيد'}
                />
              </div>

              <div className="p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-white">النسخة الاحتياطية المشفّرة</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {backupRecent
                      ? `آخر نسخة خلال 7 أيام (${formatTimestamp(effectiveLastBackupAt, calendarMode)})`
                      : 'يُوصى بأخذ نسخة مشفّرة AES-256 أسبوعياً من تبويب النسخ الاحتياطي.'}
                  </div>
                </div>
                <StatusLabel tone={backupRecent ? 'success' : 'warning'} text={backupRecent ? 'محدّثة' : 'مطلوبة'} />
              </div>

              <div className="p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-white">وضع الاستضافة (Zero-Blaze)</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    قاعدة البيانات تعمل على خطة Spark المجانية دون تفعيل تخزين مدفوع.
                  </div>
                </div>
                <StatusLabel tone="success" text="آمن ومجاني" />
              </div>
            </div>
          </div>
        </form>
      )}

      {/* TAB 2: TRASH RECOVERY */}
      {tab === 'trash' && isOwner && (
        <div className="clay-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                سلة المحذوفات الآمنة ({trashItems.length})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                جميع عمليات الحذف من النظام هي حذف ناعم (Soft Delete) لحماية ملفات المكتب من الفقدان العرضي. الحذف النهائي محصور بالمالك فقط.
              </p>
            </div>
          </div>
          {trashItems.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">سلة المحذوفات فارغة حالياً.</div>
          ) : (
            <div className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
              {trashItems.map((item) => {
                const overdue = isTrashRetentionOverdue(item.deletedAt);
                return (
                <div key={`${item.collectionName}-${item.id}`} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-slate-900 dark:text-white">{item.label}</span>
                      {overdue && <StatusLabel tone="danger" text="تجاوز مدة الاحتفاظ" />}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      النوع: {item.collectionLabel}
                      {item.deletedAt ? ` • تاريخ الحذف: ${formatTimestamp(item.deletedAt, calendarMode)}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleRestoreTrashItem(item)}
                      disabled={trashBusy}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      استعادة
                    </button>
                    <button
                      type="button"
                      onClick={() => setPurgeTarget(item)}
                      disabled={trashBusy}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      حذف نهائي
                    </button>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: ENCRYPTED BACKUP, AUTOMATED DAILY STATUS & GUIDED RESTORE */}
      {tab === 'backup' && (
        !hasBackupAccess ? (
          <div className="bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900 rounded-xl p-6 text-center space-y-2">
            <AlertTriangle className="w-7 h-7 text-red-600 mx-auto" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">صلاحية محصورة بمدير النظام أو المخوّل بالنسخ الاحتياطي</h2>
            <p className="text-xs text-slate-500">
              عمليات إنشاء النسخ الاحتياطية واستعادة قاعدة البيانات محصورة بحساب مدير الصيانة (Admin) أو المحامي الأول الممنوح له صلاحية النسخ الاحتياطي.
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* CARD 1: Manual Complete Encrypted Backup (V3: ALL Firestore + IndexedDB Attachments) */}
              <div className="clay-card p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <HardDriveDownload className="w-5 h-5 text-[#9E4735] dark:text-[#DF8671]" />
                    <div>
                      <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                        حفظ نسخة احتياطية كاملة للمكتب
                      </h2>
                      <p className="text-xs text-slate-500">
                        ملف واحد مشفّر وآمن يشمل جميع القضايا والموكلين والجلسات والمالية والمرفقات
                      </p>
                    </div>
                  </div>
                  {backupStatus?.approvedBackupId ? (
                    <StatusLabel tone="success" text="نسخة معتمدة محقّقة" />
                  ) : backupStatus?.lastBackupStatus ? (
                    <StatusLabel
                      tone={
                        backupStatus.lastBackupStatus === 'success'
                          ? 'success'
                          : backupStatus.lastBackupStatus === 'partial_success'
                            ? 'warning'
                            : 'danger'
                      }
                      text={
                        backupStatus.lastBackupStatus === 'success'
                          ? 'آخر نسخة ناجحة'
                          : backupStatus.lastBackupStatus === 'partial_success'
                            ? 'نجاح جزئي'
                            : 'فشل آخر محاولة'
                      }
                    />
                  ) : null}
                </div>

                <div className="text-xs text-slate-600 dark:text-slate-300 p-3.5 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span>آخر نسخة معتمدة (توقيت الأردن):</span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {backupStatus?.approvedBackupDateAmman
                        ? `${backupStatus.approvedBackupDateAmman} (${formatTimestamp(backupStatus.approvedCompletedAtIso || effectiveLastBackupAt, calendarMode)})`
                        : effectiveLastBackupAt
                          ? formatTimestamp(effectiveLastBackupAt, calendarMode)
                          : 'لم يتم اعتماد نسخة بعد'}
                    </span>
                  </div>
                  {(backupStatus?.approvedBackupId || backupStatus?.lastBackupFileName) && (
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span>معرّف النسخة المعتمدة:</span>
                      <span className="font-mono text-slate-700 dark:text-slate-300 truncate max-w-[230px]" dir="ltr">
                        {backupStatus.approvedBackupId || backupStatus.lastBackupFileName}
                      </span>
                    </div>
                  )}
                  {(typeof backupStatus?.approvedRecordCount === 'number' ||
                    typeof backupStatus?.lastBackupRecordCount === 'number') && (
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span>محتوى النسخة المعتمدة:</span>
                      <span className="font-semibold tabular-nums">
                        {backupStatus.approvedRecordCount ?? backupStatus.lastBackupRecordCount} سجل Firestore
                        {typeof backupStatus.approvedAttachmentCount === 'number'
                          ? ` + ${backupStatus.approvedAttachmentCount} مرفق ثنائي`
                          : ''}
                      </span>
                    </div>
                  )}
                  {backupStatus?.lastBackupError && backupStatus.lastAttemptStatus === 'failed' && (
                    <div className="text-[11px] text-red-600 dark:text-red-400 pt-1 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                      فشل آخر محاولة (مع الإبقاء على النسخة المعتمدة السابقة سليمة): {backupStatus.lastBackupError}
                    </div>
                  )}
                </div>

                <div className="space-y-3">
                  <div>
                    <label className={labelClass}>
                      كلمة مرور التشفير AES-256 (إلزامية — {MIN_BACKUP_PASSPHRASE_LENGTH} حرفاً على الأقل) *
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={backupPassphrase}
                        onChange={(e) => setBackupPassphrase(e.target.value)}
                        placeholder="أدخل كلمة مرور قوية من 12 حرفاً فأكثر..."
                        className={`${inputClass} pr-9`}
                      />
                    </div>
                  </div>
                  <div>
                    <label className={labelClass}>تأكيد كلمة مرور التشفير *</label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={backupPassphraseConfirm}
                        onChange={(e) => setBackupPassphraseConfirm(e.target.value)}
                        placeholder="أعد إدخال كلمة مرور التشفير للتأكيد..."
                        className={`${inputClass} pr-9`}
                      />
                    </div>
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-amber-50/80 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/60 text-[11px] text-amber-900 dark:text-amber-200 space-y-1">
                  <div className="font-bold">نطاق النسخة الكاملة وحسابات Firebase Authentication:</div>
                  <p>
                    تشمل النسخة الكاملة جميع مجموعات Firestore (القضايا، الموكلين، الخصوم، الوكالات، سجلات الإسناد، الجلسات، الإجراءات، المستندات، الأحكام، الملاحظات، المهام، المالية، المستخدمين، الدعوات، الذكاء الاصطناعي، سجل التدقيق، الإعدادات) مع جميع المرفقات الثنائية من IndexedDB في ملف واحد مشفّر. لا تُحفظ كلمة المرور في الملف أو في Firestore.
                  </p>
                  <p className="text-[10px] opacity-90">{FIREBASE_AUTH_BACKUP_SCOPE_NOTICE_AR}</p>
                </div>

                {lastBackupArtifact && (
                  <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-[11px] space-y-1 text-emerald-800 dark:text-emerald-300">
                    <div className="font-semibold flex items-center gap-1.5">
                      <FileCheck2 className="w-4 h-4" />
                      تم التحقق الذاتي واعتماد النسخة الكاملة ({lastBackupArtifact.totalRecords} سجل + {lastBackupArtifact.attachmentsCount} مرفق ثنائي — {formatFileSize(lastBackupArtifact.attachmentsTotalBytes)})
                    </div>
                    <div className="font-mono break-all" dir="ltr">
                      ID: {lastBackupArtifact.backupId} | Amman: {lastBackupArtifact.backupDateAmman}
                    </div>
                    <div className="font-mono break-all" dir="ltr">
                      File: {lastBackupArtifact.fileName}
                    </div>
                    <div className="font-mono break-all" dir="ltr">
                      SHA-256: {lastBackupArtifact.checksum}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => void handleCreateBackup()}
                  disabled={backupBusy}
                  className="w-full py-2.5 px-4 text-xs font-semibold rounded-lg clay-btn-primary cursor-pointer disabled:opacity-50"
                >
                  {backupBusy
                    ? 'جارٍ تصدير Firestore والمرفقات والتشفير والتحقق الكامل...'
                    : 'إنشاء نسخة احتياطية كاملة'}
                </button>
              </div>

              {/* CARD 2: Activity-Triggered Automatic Daily Backup (Asia/Amman — Zero-Blaze) */}
              <div className="clay-card p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <CalendarClock className="w-5 h-5 text-[#9E4735] dark:text-[#DF8671]" />
                    <div>
                      <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                        النسخ الاحتياطي التلقائي اليومي (الساعة 3:00 عصراً بتوقيت الأردن)
                      </h2>
                      <p className="text-xs text-slate-500">
                        يُشغَّل تلقائياً مرة واحدة يومياً بتمام الساعة 3:00 عصراً (Asia/Amman) أو عند أول دخول للأدمن بعدها — Spark مجاني
                      </p>
                    </div>
                  </div>
                  <StatusLabel
                    tone={autoDeviceEnabled ? 'success' : 'warning'}
                    text={autoDeviceEnabled ? 'مفعّل على هذا الجهاز' : 'بانتظار التفعيل المحلي'}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                    <div className="text-[11px] text-slate-500">آخر يوم أردني معتمد</div>
                    <div className="font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                      {backupStatus?.approvedBackupDateAmman || 'لم يُعتمد يوم بعد'}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                    <div className="text-[11px] text-slate-500">النسخ المشفّرة المحفوظة محلياً</div>
                    <div className="font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                      {localEncryptedBackups.filter((b) => b.approved).length} / 7
                    </div>
                  </div>
                </div>

                {backupStatus?.lastAttemptStatus === 'failed' && (
                  <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-800 dark:text-red-200 space-y-2">
                    <div className="font-bold flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      تنبيه فشل آخر محاولة نسخ احتياطي ({backupStatus.lastAttemptDateAmman || 'غير محدد'})
                    </div>
                    <p className="text-[11px]">
                      {backupStatus.lastBackupError || 'تعذّر إكمال النسخة.'} — <strong>النسخة المعتمدة السابقة ({backupStatus.approvedBackupId || 'غير متوفرة'}) ما زالت محفوظة وسليمة.</strong>
                    </p>
                    {autoDeviceEnabled && (
                      <button
                        type="button"
                        onClick={() => void handleRetryAutoDailyNow()}
                        disabled={autoDeviceBusy}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-700 text-white text-[11px] font-semibold hover:bg-red-800 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${autoDeviceBusy ? 'animate-spin' : ''}`} />
                        {autoDeviceBusy ? 'جارٍ إعادة المحاولة...' : 'إعادة المحاولة الآن'}
                      </button>
                    )}
                  </div>
                )}

                {/* Device-bound non-extractable WebCrypto auto-daily setup */}
                <div className="p-3.5 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 space-y-2.5 text-xs">
                  <div className="font-bold text-slate-900 dark:text-white flex items-center justify-between gap-2">
                    <span>إعداد النسخ التلقائي على هذا الجهاز (بدون تخزين نص صريح)</span>
                    {autoDeviceEnabled && (
                      <button
                        type="button"
                        onClick={() => void handleDisableAutoDailyDevice()}
                        disabled={autoDeviceBusy}
                        className="text-[11px] text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                      >
                        إلغاء التفعيل على هذا الجهاز
                      </button>
                    )}
                  </div>
                  {autoDeviceEnabled ? (
                    <div className="space-y-2 text-[11px] text-slate-600 dark:text-slate-300">
                      <p>
                        النسخ التلقائي مفعّل على هذا المتصفح باستخدام مفتاح WebCrypto غير قابل للاستخراج (<code dir="ltr">extractable: false</code>). تُنشأ نسخة كاملة مشفّرة تلقائياً <strong>مرة واحدة يومياً بتمام الساعة 3:00 عصراً بتوقيت الأردن (من السيرفر)</strong> أو عند أول دخول للأدمن بعدها في ذلك اليوم، دون تعطيل العمل ودون تكرار في نفس اليوم.
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleRetryAutoDailyNow()}
                        disabled={autoDeviceBusy}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#9E4735] text-[#9E4735] dark:text-[#DF8671] dark:border-[#DF8671] font-semibold hover:bg-white dark:hover:bg-slate-900 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${autoDeviceBusy ? 'animate-spin' : ''}`} />
                        {autoDeviceBusy ? 'جارٍ الفحص والتشغيل...' : 'فحص وتشغيل النسخة اليومية التلقائية الآن'}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-[11px] text-slate-500">
                        أدخل كلمة مرور النسخ الاحتياطي مرة واحدة لتغليفها بمفتاح جهاز غير قابل للاستخراج في المتصفح (لا تُخزّن أبداً في localStorage أو Firestore):
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="password"
                          autoComplete="new-password"
                          value={autoDevicePassphrase}
                          onChange={(e) => setAutoDevicePassphrase(e.target.value)}
                          placeholder="كلمة مرور التشفير (12 حرفاً+)..."
                          className={inputClass}
                        />
                        <input
                          type="password"
                          autoComplete="new-password"
                          value={autoDevicePassphraseConfirm}
                          onChange={(e) => setAutoDevicePassphraseConfirm(e.target.value)}
                          placeholder="تأكيد كلمة المرور..."
                          className={inputClass}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleEnableAutoDailyDevice()}
                        disabled={autoDeviceBusy}
                        className="px-4 py-1.5 text-[11px] font-semibold rounded-lg clay-btn-primary cursor-pointer disabled:opacity-50"
                      >
                        {autoDeviceBusy ? 'جارٍ التفعيل...' : 'تفعيل النسخ اليومي التلقائي على هذا الجهاز'}
                      </button>
                    </div>
                  )}
                </div>

                {/* Local Encrypted Complete Backups Available for 1-Click Off-Device Download */}
                {localEncryptedBackups.filter((b) => b.approved).length > 0 && (
                  <div className="p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 space-y-2 text-xs">
                    <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <HardDrive className="w-4 h-4 text-[#9E4735] dark:text-[#DF8671]" />
                      النسخ الكاملة المعتمدة المحفوظة محلياً (قابلة للتنزيل على قرص خارجي):
                    </div>
                    <div className="divide-y divide-[#8E5C4A]/15 dark:divide-[#EBD0C0]/10">
                      {localEncryptedBackups
                        .filter((b) => b.approved)
                        .slice(0, 4)
                        .map((item) => (
                          <div
                            key={item.backupId}
                            className="py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-800 dark:text-slate-200">
                                {item.ammanDate} • {item.mode === 'daily_auto_activity' ? 'تلقائي يومي' : 'يدوي كامل'}
                              </div>
                              <div className="text-slate-500 tabular-nums">
                                {item.recordCount} سجل + {item.attachmentCount} مرفق ({formatFileSize(item.contentBytes)})
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => triggerFileDownload(item.fileName, item.content)}
                              className="px-2.5 py-1 rounded-md border border-[#9E4735] text-[#9E4735] dark:text-[#DF8671] dark:border-[#DF8671] font-semibold hover:bg-white dark:hover:bg-slate-900 cursor-pointer shrink-0"
                            >
                              تنزيل (.enc.json)
                            </button>
                          </div>
                        ))}
                    </div>
                  </div>
                )}

                {recentBackupRuns.length > 0 && (
                  <div className="text-[11px] text-slate-500 space-y-1">
                    <div className="font-semibold text-slate-700 dark:text-slate-300">
                      آخر عمليات التنفيذ المسجّلة ({recentBackupRuns.length}):
                    </div>
                    {recentBackupRuns.slice(0, 3).map((run) => (
                      <div key={run.backupId} className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono" dir="ltr">
                          {run.ammanDate} ({run.backupId})
                        </span>
                        <span
                          className={
                            run.status === 'verified_approved'
                              ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                              : run.status === 'failed'
                                ? 'text-red-600 dark:text-red-400 font-semibold'
                                : 'text-amber-700 dark:text-amber-400'
                          }
                        >
                          {run.status === 'verified_approved'
                            ? 'معتمدة ومحقّقة'
                            : run.status === 'verified_superseded'
                              ? 'مُستبدلة بأحدث'
                              : run.status === 'failed'
                                ? 'فشلت'
                                : run.status === 'running'
                                  ? 'قيد التنفيذ'
                                  : 'متعارضة'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-start">
              <button
                type="button"
                onClick={() => setShowAdvancedBackup((v) => !v)}
                className="text-xs font-semibold text-[#9E4735] dark:text-[#DF8671] hover:underline cursor-pointer"
              >
                {showAdvancedBackup ? 'إخفاء الخيارات المتقدمة (خزنة المرفقات المحلية)' : 'إظهار الخيارات المتقدمة (خزنة المرفقات المحلية)'}
              </button>
            </div>

            {/* CARD 3: Owner-Only Encrypted IndexedDB Binary Attachments Vault */}
            {showAdvancedBackup && (
            <>
            <div className="clay-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div className="flex items-center gap-2.5">
                  <FolderArchive className="w-5 h-5 text-[#9E4735] dark:text-[#DF8671]" />
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      خزنة المرفقات المحلية المشفّرة (IndexedDB Vault)
                    </h2>
                    <p className="text-xs text-slate-500">
                      نسخ واستعادة آمن ومشفّر (AES-256-GCM + SHA-256 لكل ملف) للمرفقات الثنائية المخزّنة على هذا المتصفح
                    </p>
                  </div>
                </div>
                <StatusLabel
                  tone={
                    vaultCoverage && !vaultCoverage.firestoreBackupCompleteWithoutVault
                      ? 'warning'
                      : 'success'
                  }
                  text={
                    vaultCoverageLoading
                      ? 'جارٍ الفحص...'
                      : vaultCoverage && !vaultCoverage.firestoreBackupCompleteWithoutVault
                        ? 'مطلوبة لاكتمال النسخة'
                        : 'لا توجد مرفقات محلية غير منسوخة'
                  }
                />
              </div>

              {vaultCoverage && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                    <div className="text-[11px] text-slate-500">ملفات مخزّنة على هذا الجهاز</div>
                    <div className="font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                      {vaultCoverage.localStoredCount} ({formatFileSize(vaultCoverage.localStoredTotalBytes)})
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                    <div className="text-[11px] text-slate-500">مراجع local_device في Firestore</div>
                    <div className="font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                      {vaultCoverage.referencedInFirestoreCount}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                    <div className="text-[11px] text-slate-500">متوفرة محلياً الآن</div>
                    <div className="font-bold text-emerald-700 dark:text-emerald-400 mt-1 tabular-nums">
                      {vaultCoverage.matchedLocallyCount}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                    <div className="text-[11px] text-slate-500">مفقودة على هذا الجهاز</div>
                    <div
                      className={`font-bold mt-1 tabular-nums ${
                        vaultCoverage.missingLocallyCount > 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {vaultCoverage.missingLocallyCount}
                    </div>
                  </div>
                </div>
              )}

              {vaultCoverage && !vaultCoverage.firestoreBackupCompleteWithoutVault && (
                <div className="p-3 rounded-lg bg-amber-50/80 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/60 text-xs text-amber-900 dark:text-amber-200">
                  <strong>ملاحظة حول المرفقات الثنائية المحلية:</strong> توجد مرفقات ثنائية مخزّنة في المتصفح (<code dir="ltr">IndexedDB</code>). النسخة الاحتياطية الكاملة الموحّدة في المتصفح (سواء التلقائية اليومية أو زر «إنشاء نسخة احتياطية كاملة») <strong>تشمل جميع هذه المرفقات تلقائياً</strong> داخل ملف واحد مشفّر؛ وتبقى هذه البطاقة متاحة إذا رغبت بتصدير أو استيراد خزنة المرفقات بشكل مستقل.
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Export Vault */}
                <div className="p-4 rounded-xl bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 space-y-3">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    تصدير خزنة المرفقات المحلية المشفّرة
                  </div>
                  <div>
                    <label className={labelClass}>
                      كلمة مرور تشفير الخزنة ({MIN_BACKUP_PASSPHRASE_LENGTH} حرفاً على الأقل) *
                    </label>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={vaultPassphrase}
                      onChange={(e) => setVaultPassphrase(e.target.value)}
                      placeholder="أدخل كلمة مرور قوية لتشفير المرفقات..."
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>تأكيد كلمة المرور *</label>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={vaultPassphraseConfirm}
                      onChange={(e) => setVaultPassphraseConfirm(e.target.value)}
                      placeholder="أعد إدخال كلمة المرور للتأكيد..."
                      className={inputClass}
                    />
                  </div>
                  {lastVaultArtifact && (
                    <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-[11px] text-emerald-800 dark:text-emerald-300 space-y-0.5">
                      <div className="font-semibold">
                        تم التحقق وتصدير {lastVaultArtifact.totalFiles} ملف ({formatFileSize(lastVaultArtifact.totalBytes)})
                      </div>
                      <div className="font-mono break-all" dir="ltr">
                        SHA-256: {lastVaultArtifact.payloadSha256}
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleExportAttachmentsVault()}
                    disabled={vaultExportBusy}
                    className="w-full py-2 px-4 text-xs font-semibold rounded-lg clay-btn-primary cursor-pointer disabled:opacity-50"
                  >
                    {vaultExportBusy ? 'جارٍ التشفير وفحص كل مرفق...' : 'تصدير خزنة المرفقات المشفّرة الآن'}
                  </button>
                </div>

                {/* Import Vault */}
                <div className="p-4 rounded-xl bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 space-y-3">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    استيراد خزنة مرفقات مشفّرة (بدون حذف الموجود)
                  </div>
                  <div>
                    <label className={labelClass}>اختر ملف خزنة المرفقات (.enc.json)</label>
                    <input
                      ref={vaultImportFileInputRef}
                      type="file"
                      accept="application/json,.json,.enc.json"
                      onChange={handleSelectVaultImportFile}
                      className="block w-full text-xs text-slate-600 dark:text-slate-300 file:ml-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-200 dark:file:bg-slate-800 file:text-slate-900 dark:file:text-slate-100 cursor-pointer"
                    />
                    {vaultImportFileName && (
                      <div className="text-[11px] text-slate-500 mt-1">الملف المحدد: {vaultImportFileName}</div>
                    )}
                  </div>
                  <div>
                    <label className={labelClass}>كلمة مرور فك تشفير الخزنة *</label>
                    <input
                      type="password"
                      autoComplete="off"
                      value={vaultImportPassphrase}
                      onChange={(e) => setVaultImportPassphrase(e.target.value)}
                      placeholder="أدخل كلمة المرور المستخدمة عند تصدير الخزنة..."
                      className={inputClass}
                    />
                  </div>
                  {vaultImportReport && (
                    <div className="space-y-2">
                      <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-[11px] text-emerald-800 dark:text-emerald-300">
                        تم استيراد <strong>{vaultImportReport.importedCount}</strong> ملف جديد (
                        {formatFileSize(vaultImportReport.verifiedBytesTotal)}) وتخطي{' '}
                        <strong>{vaultImportReport.identicalSkippedCount}</strong> ملف مطابق و
                        <strong>{vaultImportReport.conflictingCount}</strong> ملف مختلف المحتوى دون استبدال أي ملف قائم.
                      </div>
                      {vaultImportReport.conflictingIds.length > 0 && (
                        <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200 space-y-1">
                          <div className="font-bold">
                            تحذير تعارض بصمة SHA-256 ({vaultImportReport.conflictingIds.length} ملف):
                          </div>
                          <p>
                            الملفات التالية موجودة محلياً بمحتوى مختلف أو تالف مقارنة بالخزنة، ولم يتم استبدالها تلقائياً:
                          </p>
                          <div className="font-mono break-all text-[10px]" dir="ltr">
                            {vaultImportReport.conflictingIds.slice(0, 10).join(', ')}
                            {vaultImportReport.conflictingIds.length > 10 ? ' ...' : ''}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  {vaultPartialImportReport && (
                    <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-[11px] text-red-800 dark:text-red-300 space-y-1">
                      <div className="font-bold">
                        توقف استيراد جزئي عند المرفق (<span dir="ltr">{vaultPartialImportReport.failedId}</span>)
                      </div>
                      <div>
                        تم استيراد <strong>{vaultPartialImportReport.importedCount}</strong>، تخطي{' '}
                        <strong>{vaultPartialImportReport.skippedExistingCount}</strong>، وتبقّى{' '}
                        <strong>{vaultPartialImportReport.remainingIds.length}</strong> ملف — يمكنك إعادة الاستيراد بأمان لاستئناف الباقي دون تكرار.
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleImportAttachmentsVault()}
                    disabled={!vaultImportRawText || !vaultImportPassphrase || vaultImportBusy}
                    className="w-full py-2 px-4 text-xs font-semibold rounded-lg border border-emerald-700 text-emerald-800 dark:text-emerald-300 dark:border-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer disabled:opacity-40"
                  >
                    {vaultImportBusy ? 'جارٍ التحقق والاستيراد...' : 'التحقق واستيراد المرفقات الناقصة'}
                  </button>
                </div>
              </div>
            </div>

            {/* CARD 3B: Owner-Only Encrypted Offboarding Archive Decryptor */}
            <div className="clay-card p-5 space-y-4">
              <div className="flex items-center gap-2.5 border-b border-slate-100 dark:border-slate-800 pb-3">
                <FolderArchive className="w-5 h-5 text-[#9E4735] dark:text-[#DF8671]" />
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    فتح وفك تشفير أرشيف عضو سابق (.enc.json)
                  </h2>
                  <p className="text-xs text-slate-500">
                    لفحص واستخراج بيانات أرشيف عضو تم حذفه سابقاً باستخدام نفس كلمة مرور التشفير
                  </p>
                </div>
              </div>

              {offboardArchiveError && (
                <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  {offboardArchiveError}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className={labelClass}>ملف أرشيف العضو المشفّر (.enc.json)</label>
                  <input
                    type="file"
                    accept="application/json,.json,.enc.json"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      setOffboardArchiveError(null);
                      setOffboardArchiveDecrypted(null);
                      if (!file) {
                        setOffboardArchiveRaw(null);
                        setOffboardArchiveFileName(null);
                        return;
                      }
                      setOffboardArchiveFileName(file.name);
                      void file.text().then(setOffboardArchiveRaw);
                    }}
                    className="block w-full text-xs text-slate-600 dark:text-slate-300 file:ml-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-200 dark:file:bg-slate-800 file:text-slate-900 dark:file:text-slate-100 cursor-pointer"
                  />
                  {offboardArchiveFileName && (
                    <div className="text-[11px] text-slate-500 mt-1">الملف: {offboardArchiveFileName}</div>
                  )}
                </div>
                <div>
                  <label className={labelClass}>كلمة مرور فك التشفير</label>
                  <input
                    type="password"
                    autoComplete="off"
                    value={offboardArchivePass}
                    onChange={(e) => setOffboardArchivePass(e.target.value)}
                    placeholder="أدخل كلمة مرور الأرشيف (12 حرفاً فأكثر)..."
                    className={inputClass}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!offboardArchiveRaw || offboardArchivePass.trim().length < 12 || offboardArchiveBusy}
                  onClick={async () => {
                    if (!offboardArchiveRaw) return;
                    setOffboardArchiveBusy(true);
                    setOffboardArchiveError(null);
                    try {
                      const res = await decryptUserOffboardingArchive(offboardArchiveRaw, offboardArchivePass);
                      setOffboardArchiveDecrypted({
                        departingUserName: res.departingUserName,
                        exportedAt: res.exportedAt,
                        totalRecords: res.totalRecords,
                        attachmentsCount: res.attachmentsCount,
                        prettyJson: res.prettyJson,
                      });
                    } catch (err) {
                      setOffboardArchiveError(
                        err instanceof Error ? err.message : 'تعذّر فك تشفير أرشيف العضو.'
                      );
                    } finally {
                      setOffboardArchiveBusy(false);
                    }
                  }}
                  className="px-4 py-2 text-xs font-semibold clay-btn-primary rounded-lg cursor-pointer disabled:opacity-40"
                >
                  {offboardArchiveBusy ? 'جارٍ فك التشفير...' : 'فك التشفير ومعاينة الأرشيف'}
                </button>

                {offboardArchiveDecrypted && (
                  <button
                    type="button"
                    onClick={() => {
                      const blob = new Blob([offboardArchiveDecrypted.prettyJson], {
                        type: 'application/json;charset=utf-8',
                      });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `decrypted_${offboardArchiveFileName?.replace(/\.enc\.json$/i, '.json') || 'archive.json'}`;
                      a.click();
                      setTimeout(() => URL.revokeObjectURL(url), 5000);
                    }}
                    className="px-4 py-2 text-xs font-semibold rounded-lg border border-emerald-700 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                  >
                    تنزيل النسخة المقروءة (.json)
                  </button>
                )}
              </div>

              {offboardArchiveDecrypted && (
                <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-900 text-xs space-y-1">
                  <div className="font-bold text-emerald-900 dark:text-emerald-200">
                    تم فك التشفير بنجاح — أرشيف العضو: {offboardArchiveDecrypted.departingUserName}
                  </div>
                  <div className="text-[11px] text-emerald-800 dark:text-emerald-300">
                    إجمالي السجلات: <strong>{offboardArchiveDecrypted.totalRecords}</strong> · المرفقات المحلية:{' '}
                    <strong>{offboardArchiveDecrypted.attachmentsCount}</strong> · تاريخ التصدير:{' '}
                    <span className="font-mono">{offboardArchiveDecrypted.exportedAt.slice(0, 10)}</span>
                  </div>
                </div>
              )}
            </div>
            </>
            )}

            {/* CARD 4: Separate Owner-Only Guided Restore */}
            <div className="clay-card p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div className="flex items-center gap-2.5">
                  <Upload className="w-5 h-5 text-[#9E4735] dark:text-[#DF8671]" />
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">استعادة نسخة احتياطية</h2>
                    <p className="text-xs text-slate-500">
                      فحص آمن ومعاينة كاملة للبيانات قبل الاستعادة — محصورة بمدير المكتب
                    </p>
                  </div>
                </div>
                <StatusLabel tone="warning" text="تتطلب معاينة وتأكيد صريح" />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelClass}>اختر ملف النسخة الاحتياطية المشفّرة (.enc.json أو .json)</label>
                  <input
                    ref={restoreFileInputRef}
                    type="file"
                    accept="application/json,.json,.enc.json"
                    onChange={handleSelectRestoreFile}
                    className="block w-full text-xs text-slate-600 dark:text-slate-300 file:ml-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-200 dark:file:bg-slate-800 file:text-slate-900 dark:file:text-slate-100 cursor-pointer"
                  />
                  {restoreFileName && <div className="text-[11px] text-slate-500 mt-1">الملف المحدد: {restoreFileName}</div>}
                </div>

                <div>
                  <label className={labelClass}>كلمة مرور فك التشفير</label>
                  <input
                    type="password"
                    autoComplete="off"
                    value={restorePassphrase}
                    onChange={(e) => setRestorePassphrase(e.target.value)}
                    placeholder="أدخل كلمة المرور المستخدمة عند إنشاء النسخة..."
                    className={inputClass}
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleDryRunVerify()}
                disabled={!restoreRawText || verifyingBackup}
                className="px-5 py-2 text-xs font-semibold rounded-lg border border-[#9E4735] text-[#9E4735] dark:text-[#DF8671] dark:border-[#DF8671] hover:bg-[#EFE4D8]/65 dark:hover:bg-[#2F2731]/75 cursor-pointer disabled:opacity-40"
              >
                {verifyingBackup ? 'جارٍ فحص التشفير ومعاينة قاعدة البيانات...' : 'فحص السلامة ومعاينة النسخة'}
              </button>

              {dryRunResult && (
                <div className="p-4 rounded-xl bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 space-y-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-emerald-600" />
                      معاينة النسخة الاحتياطية قبل الاستعادة
                    </span>
                    <div className="flex items-center gap-2">
                      <StatusLabel
                        tone={dryRunResult.verified.checksumValid ? 'success' : 'danger'}
                        text={dryRunResult.verified.checksumValid ? 'تشفير وبصمة SHA-256 سليمة' : 'تلف في البصمة'}
                      />
                      <StatusLabel
                        tone={dryRunResult.preview.valid ? 'success' : 'danger'}
                        text={dryRunResult.preview.valid ? `مخطط متوافق (v${dryRunResult.verified.schemaVersion})` : 'خطأ توافق'}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-slate-600 dark:text-slate-300">
                    <div>المكتب: <strong className="text-slate-900 dark:text-white">{dryRunResult.verified.payload.officeName}</strong></div>
                    <div>تاريخ التصدير: <strong className="text-slate-900 dark:text-white">{formatTimestamp(dryRunResult.verified.payload.exportedAt, calendarMode)}</strong></div>
                    <div>بواسطة: <strong className="text-slate-900 dark:text-white" dir="ltr">{dryRunResult.verified.payload.exportedBy}</strong></div>
                    <div className="tabular-nums">إجمالي السجلات بالنسخة: <strong>{dryRunResult.preview.totalInBackup}</strong></div>
                    <div className="tabular-nums text-emerald-700 dark:text-emerald-400">سجلات ناقصة ستُنشأ: <strong>{dryRunResult.preview.missingCount}</strong></div>
                    <div className="tabular-nums text-slate-700 dark:text-slate-300">موجودة ومطابقة تماماً: <strong>{dryRunResult.preview.identicalExistingCount}</strong></div>
                    <div className={`tabular-nums sm:col-span-3 ${dryRunResult.preview.divergentExistingCount > 0 ? 'text-amber-700 dark:text-amber-400 font-semibold' : 'text-slate-600 dark:text-slate-400'}`}>
                      سجلات موجودة بمحتوى مختلف عن النسخة: <strong>{dryRunResult.preview.divergentExistingCount}</strong>
                      {dryRunResult.preview.officeSettingsDivergent && ' (بالإضافة إلى اختلاف في إعدادات المكتب)'}
                    </div>
                  </div>

                  {dryRunResult.preview.divergentExistingCount > 0 && (
                    <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-[11px] space-y-1.5">
                      <div className="font-bold flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        تحذير تعارض محتوى ({dryRunResult.preview.divergentExistingCount} سجل حي يختلف عن النسخة الاحتياطية):
                      </div>
                      <p>
                        في وضع <strong>«حماية البيانات الحالية — skip_existing»</strong> لن يتم استبدال هذه السجلات وستبقى التعديلات الحية الحالية كما هي، بينما في وضع <strong>«دمج — merge_existing»</strong> ستُستبدل حقولها ببيانات النسخة الاحتياطية.
                      </p>
                      <div className="text-[10px]">
                        <span className="font-semibold">المعرّفات المتعارضة: </span>
                        <span className="font-mono break-all" dir="ltr">
                          {dryRunResult.preview.conflictingDocumentIds.slice(0, 12).join(', ')}
                          {dryRunResult.preview.conflictingDocumentIds.length > 12 ? ' ...' : ''}
                        </span>
                      </div>
                      <div className="text-[10px]">
                        <span className="font-semibold">أسماء الحقول المختلفة (دون عرض القيم السرية): </span>
                        <span className="font-mono break-all" dir="ltr">
                          {dryRunResult.preview.differingFieldNames.join(', ')}
                        </span>
                      </div>
                    </div>
                  )}

                  {dryRunResult.preview.attachments.includesBinaryAttachments ? (
                    <div className="p-3 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 text-[11px] space-y-1">
                      <div className="font-bold">
                        نسخة كاملة موحّدة (V3) — تشمل المرفقات الثنائية (IndexedDB) + بيانات الفريق والتدقيق:
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 tabular-nums">
                        <div>
                          المرفقات الثنائية: <strong>{dryRunResult.preview.attachments.totalInBackup}</strong> (
                          {formatFileSize(dryRunResult.preview.attachments.totalBytesInBackup)})
                        </div>
                        <div>
                          مرفقات جديدة ستُستعاد: <strong>{dryRunResult.preview.attachments.newCount}</strong>
                        </div>
                        <div>
                          مرفقات موجودة/متعارضة:{' '}
                          <strong>
                            {dryRunResult.preview.attachments.identicalExistingCount} مطابق /{' '}
                            {dryRunResult.preview.attachments.conflictingExistingCount} مختلف
                          </strong>
                        </div>
                        <div>
                          ملفات المستخدمين والدعوات:{' '}
                          <strong>
                            {dryRunResult.preview.extraCollections.usersInBackup} مستخدم،{' '}
                            {dryRunResult.preview.extraCollections.invitesInBackup} دعوة
                          </strong>
                        </div>
                        <div>
                          الذكاء الاصطناعي وسجل التدقيق:{' '}
                          <strong>
                            {dryRunResult.preview.extraCollections.aiInteractionsInBackup} ذكاء،{' '}
                            {dryRunResult.preview.extraCollections.auditLogsInBackup} تدقيق
                          </strong>
                        </div>
                        <div>
                          سجلات إسناد الأطراف (SEC-02):{' '}
                          <strong>{dryRunResult.preview.extraCollections.partyLedgersInBackup}</strong>
                        </div>
                      </div>
                    </div>
                  ) : dryRunResult.preview.localAttachmentRefsCount > 0 ? (
                    <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200 text-[11px]">
                      هذه نسخة قديمة (V2/V1) تحتوي على <strong>{dryRunResult.preview.localAttachmentRefsCount}</strong> إشارة لمرفقات محلية دون الملفات الثنائية. لاستعادة الملفات الثنائية، استخدم ملف «خزنة المرفقات المشفّرة» أعلاه.
                    </div>
                  ) : null}

                  <div className="p-2.5 rounded-lg bg-sky-50/70 dark:bg-[#2E1E1D]/20 border border-sky-200 dark:border-sky-900 text-sky-900 dark:text-sky-200 text-[11px]">
                    <strong>نطاق حسابات تسجيل الدخول (Firebase Auth):</strong> {dryRunResult.preview.authScopeNoticeAr}
                  </div>

                  <div className="text-[11px] font-mono text-slate-500 break-all" dir="ltr">
                    SHA-256: {dryRunResult.verified.payloadSha256}
                  </div>

                  {!dryRunResult.preview.valid && (
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 space-y-1">
                      <div className="font-bold">تم إيقاف الاستعادة لعدم توافق البيانات (لم يُكتَب أي سجل):</div>
                      {dryRunResult.preview.validationErrors.slice(0, 5).map((e, i) => (
                        <div key={i}>• {e}</div>
                      ))}
                    </div>
                  )}

                  <div className="overflow-x-auto border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 rounded-lg">
                    <table className="w-full text-[11px] text-right">
                      <thead className="bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
                        <tr>
                          <th className="px-3 py-2 font-semibold">المجموعة</th>
                          <th className="px-3 py-2 font-semibold">في النسخة</th>
                          <th className="px-3 py-2 font-semibold">جديد / ناقص</th>
                          <th className="px-3 py-2 font-semibold">مطابق</th>
                          <th className="px-3 py-2 font-semibold">مختلف المحتوى</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#8E5C4A]/15 dark:divide-[#EBD0C0]/10">
                        {dryRunResult.preview.perCollection
                          .filter((row) => row.inBackup > 0)
                          .map((row) => (
                            <tr key={row.collection}>
                              <td className="px-3 py-1.5 font-medium text-slate-900 dark:text-white">
                                {COLLECTION_LABELS_AR[row.collection] || row.collection}
                              </td>
                              <td className="px-3 py-1.5 tabular-nums">{row.inBackup}</td>
                              <td className="px-3 py-1.5 tabular-nums text-emerald-700 dark:text-emerald-400">{row.missingCount}</td>
                              <td className="px-3 py-1.5 tabular-nums text-slate-600 dark:text-slate-300">{row.identicalExistingCount}</td>
                              <td className={`px-3 py-1.5 tabular-nums ${row.divergentExistingCount > 0 ? 'font-bold text-amber-700 dark:text-amber-400' : 'text-slate-400'}`}>
                                {row.divergentExistingCount}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="space-y-2 pt-2 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                    <div className="font-bold text-slate-900 dark:text-white">سياسة التعامل مع السجلات الموجودة مسبقاً:</div>
                    <label className="flex items-start gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="restoreMode"
                        checked={restoreMode === 'skip_existing'}
                        onChange={() => setRestoreMode('skip_existing')}
                        className="mt-0.5"
                      />
                      <span>
                        <strong>حماية البيانات الحالية — تخطي السجلات الموجودة مسبقاً (موصى به):</strong> يتم استعادة السجلات الناقصة فقط دون الكتابة فوق أي سجل حي موجود، ويمكن استخدامه لاستئناف أي استعادة منقطعة بأمان.
                      </span>
                    </label>
                    <label className="flex items-start gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="restoreMode"
                        checked={restoreMode === 'merge_existing'}
                        onChange={() => setRestoreMode('merge_existing')}
                        className="mt-0.5"
                      />
                      <span>
                        <strong>دمج وتحديث السجلات المتطابقة:</strong> يتم إنشاء السجلات الجديدة وتحديث السجلات الموجودة ببيانات النسخة الاحتياطية (مع بقاء الخط الزمني محمياً ضد التعديل والحفاظ على المؤلف الأصلي).
                      </span>
                    </label>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setRestorePreviewExpired(false);
                      setRestoreConfirmOpen(true);
                    }}
                    disabled={restoreBusy || !dryRunResult.verified.checksumValid || !dryRunResult.preview.valid}
                    className="w-full py-2.5 px-4 text-xs font-semibold rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
                  >
                    {restoreBusy ? 'جارٍ تنفيذ الاستعادة...' : 'متابعة إلى تأكيد استعادة النسخة الاحتياطية'}
                  </button>
                </div>
              )}

              {partialRestoreReport && (
                <div className="p-4 rounded-xl bg-red-50/80 dark:bg-red-950/30 border border-red-200 dark:border-red-900 space-y-2 text-xs text-red-900 dark:text-red-200">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    تقرير انقطاع الاستعادة (تم تسجيل الحدث في سجل التدقيق المحمي)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 tabular-nums">
                    <div>المرحلة المتوقفة: <strong>{PHASE_LABELS_AR[partialRestoreReport.phaseFailed]}</strong></div>
                    {partialRestoreReport.failedCollection && (
                      <div>المجموعة: <strong>{COLLECTION_LABELS_AR[partialRestoreReport.failedCollection] || partialRestoreReport.failedCollection}</strong></div>
                    )}
                    {partialRestoreReport.failedDocId && (
                      <div>معرّف السجل: <strong dir="ltr">{partialRestoreReport.failedDocId}</strong></div>
                    )}
                    {!partialRestoreReport.failedDocId &&
                      partialRestoreReport.failedBatchDocIds &&
                      partialRestoreReport.failedBatchDocIds.length > 0 && (
                        <div>
                          دفعة فاشلة ({partialRestoreReport.failedBatchDocIds.length} سجل)
                        </div>
                      )}
                    <div>سجلات أُنشئت قبل التوقف: <strong>{partialRestoreReport.createdCount}</strong></div>
                    <div>سجلات دُمجت: <strong>{partialRestoreReport.mergedCount}</strong></div>
                    <div>سجلات تُم تخطيها: <strong>{partialRestoreReport.skippedExistingCount}</strong></div>
                  </div>
                  <p className="text-[11px]">
                    لم تُكتَب أي سجلات فرعية يتيمة قبل اكتمال القضايا وسجلات تنسيق الأطراف. يمكنك استئناف الاستعادة بأمان الآن عبر إعادة التشغيل بوضع <strong>«حماية البيانات الحالية — skip_existing»</strong>.
                  </p>
                </div>
              )}

              {restoreReport && (
                <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800 space-y-2.5 text-xs">
                  <div className="font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    تقرير نتيجة الاستعادة ({formatTimestamp(restoreReport.restoredAt, calendarMode)})
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-emerald-900 dark:text-emerald-300 tabular-nums">
                    <div>الوضع: <strong>{restoreReport.mode === 'skip_existing' ? 'حماية البيانات الحالية' : 'دمج'}</strong></div>
                    <div>سجلات أُنشئت: <strong>{restoreReport.createdCount}</strong></div>
                    <div>سجلات دُمجت: <strong>{restoreReport.mergedCount}</strong></div>
                    <div>سجلات تُم تخطيها: <strong>{restoreReport.skippedExistingCount}</strong></div>
                    <div>مستخدمون ودعوات: <strong>{restoreReport.usersRestored} / {restoreReport.invitesRestored}</strong></div>
                    <div>ذكاء وتدقيق: <strong>{restoreReport.aiInteractionsRestored} / {restoreReport.auditLogsRestored}</strong></div>
                    <div>مرفقات ثنائية مستعادة: <strong>{restoreReport.attachmentsReport.importedCount}</strong></div>
                    <div>مرفقات موجودة/متعارضة: <strong>{restoreReport.attachmentsReport.identicalSkippedCount} / {restoreReport.attachmentsReport.conflictingCount}</strong></div>
                    {restoreReport.reconciledPartyCount > 0 && (
                      <div className="sm:col-span-4">
                        أطراف أُعيدت مزامنة صلاحياتها ذرياً (SEC-02): <strong>{restoreReport.reconciledPartyCount}</strong>
                      </div>
                    )}
                  </div>
                  {restoreReport.divergentExistingCount > 0 && (
                    <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200 space-y-1">
                      <div className="font-bold">
                        ملاحظة تعارض محتوى ({restoreReport.divergentExistingCount} سجل):
                      </div>
                      <div className="font-mono text-[10px] break-all" dir="ltr">
                        IDs: {restoreReport.conflictingDocumentIds.slice(0, 12).join(', ')}
                        {restoreReport.conflictingDocumentIds.length > 12 ? ' ...' : ''}
                      </div>
                      <div className="font-mono text-[10px] break-all" dir="ltr">
                        Fields: {restoreReport.differingFieldNames.join(', ')}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )
      )}

      <ConfirmActionModal
        open={Boolean(purgeTarget)}
        onClose={() => setPurgeTarget(null)}
        onConfirm={handleConfirmPurge}
        title="تأكيد الحذف النهائي الدائم"
        description={`سيتم حذف السجل «${purgeTarget?.label ?? ''}» نهائياً من قاعدة البيانات ولا يمكن التراجع عن هذه العملية. هل أنت متأكد؟`}
        confirmLabel="حذف نهائي دائم"
        danger
        busy={trashBusy}
      />

      <ConfirmActionModal
        open={restoreConfirmOpen}
        onClose={() => {
          setRestoreConfirmOpen(false);
          setRestorePreviewExpired(false);
          setDryRunResult(null);
          setRestoreRawText(null);
          setRestoreFileName(null);
          setRestorePassphrase('');
          resetRestoreFileInput();
        }}
        onConfirm={handleExecuteRestore}
        title="تأكيد استعادة النسخة الاحتياطية"
        description={
          restorePreviewExpired
            ? 'انتهت صلاحية معاينة النسخة الاحتياطية بعد مرور 5 دقائق وتم مسح البيانات المفكوكة وكلمة المرور من الذاكرة تلقائياً حفاظاً على السرية. يرجى إغلاق هذه النافذة وإعادة اختيار ملف النسخة وفحصه لإنشاء معاينة جديدة قبل تنفيذ الاستعادة.'
            : dryRunResult
              ? `سيتم تنفيذ الاستعادة من النسخة المؤرخة (${formatTimestamp(dryRunResult.verified.payload.exportedAt, calendarMode)}) بوضع «${
                  restoreMode === 'skip_existing'
                    ? 'حماية البيانات الحالية وتخطي الموجود مسبقاً'
                    : 'دمج وتحديث السجلات الموجودة'
                }» — السجلات الناقصة: ${dryRunResult.preview.missingCount}، السجلات المطابقة: ${
                  dryRunResult.preview.identicalExistingCount
                }، السجلات المختلفة المحتوى: ${dryRunResult.preview.divergentExistingCount}. هل تريد المتابعة؟`
              : ''
        }
        confirmLabel="تأكيد الاستعادة الآن"
        cancelLabel={restorePreviewExpired ? 'إغلاق' : 'إلغاء'}
        confirmDisabled={restorePreviewExpired || !dryRunResult || !dryRunResult.preview.valid}
        danger={restoreMode === 'merge_existing' && !restorePreviewExpired}
        busy={restoreBusy}
      />
    </div>
  );
};

