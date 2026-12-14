import React, { useMemo, useState } from 'react';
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
} from 'lucide-react';
import type { OfficeDataBundle, UserProfile } from '../types/legal';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  buildBackupFile,
  cleanText,
  logAudit,
  parseAndVerifyBackup,
  purgeCaseWithPartySync,
  purgeEntityPermanently,
  restoreBackupPayload,
  restoreCaseWithPartySync,
  restoreEntity,
  type BackupPayload,
} from '../lib/firestoreService';
import { formatTimestamp, JORDAN_CITIES } from '../lib/jordanCatalog';
import { ConfirmActionModal, inputClass, labelClass, StatusLabel } from '../components/UiPrimitives';

interface SettingsViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
  onRefresh: () => Promise<void>;
}

interface TrashItem {
  collectionName: string;
  collectionLabel: string;
  id: string;
  label: string;
  deletedAt?: string;
  attachmentsJson?: string;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ user, data, onRefresh }) => {
  const [tab, setTab] = useState<'general' | 'trash' | 'backup'>('general');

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

  const [savingSettings, setSavingSettings] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Trash actions
  const [purgeTarget, setPurgeTarget] = useState<TrashItem | null>(null);
  const [trashBusy, setTrashBusy] = useState(false);

  // Backup & Restore state
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [lastChecksum, setLastChecksum] = useState<string | null>(null);

  const [restoreRawText, setRestoreRawText] = useState<string | null>(null);
  const [restoreFileName, setRestoreFileName] = useState<string | null>(null);
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [dryRunResult, setDryRunResult] = useState<{
    payload: BackupPayload;
    checksumValid: boolean;
    totalRecords: number;
  } | null>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);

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
    return list;
  }, [data]);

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
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'office_settings/primary');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleRestoreTrashItem = async (item: TrashItem) => {
    setTrashBusy(true);
    setStatusBanner(null);
    setErrorBanner(null);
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
            await onRefresh();
            return;
          }
        } else {
          await restoreEntity(user, item.collectionName, item.id, item.label);
        }
      } else {
        await restoreEntity(user, item.collectionName, item.id, item.label);
      }
      setStatusBanner(`تمت استعادة (${item.collectionLabel}): ${item.label}`);
      await onRefresh();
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
            await onRefresh();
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
      await onRefresh();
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
    if (!s?.lastBackupAt) return false;
    const diffDays = (Date.now() - new Date(s.lastBackupAt).getTime()) / (1000 * 60 * 60 * 24);
    return diffDays <= 7;
  }, [s?.lastBackupAt]);

  const handleCreateBackup = async () => {
    setBackupBusy(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      if (backupPassphrase.trim() && backupPassphrase.trim().length < 6) {
        setErrorBanner('كلمة مرور التشفير يجب أن تكون 6 أحرف على الأقل (أو اتركها فارغة لنسخة موقعة فقط).');
        return;
      }
      const { fileName, content, checksum } = await buildBackupFile(user, data, backupPassphrase || undefined);
      const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
      setLastChecksum(checksum);
      setStatusBanner(`تم إنشاء وتنزيل النسخة الاحتياطية (${fileName}) بنجاح.`);
      await onRefresh();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذّر إنشاء النسخة الاحتياطية.');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleSelectRestoreFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    setDryRunResult(null);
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
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const verified = await parseAndVerifyBackup(restoreRawText, restorePassphrase || undefined);
      setDryRunResult(verified);
    } catch (err) {
      setDryRunResult(null);
      setErrorBanner(err instanceof Error ? err.message : 'فشل التحقق من ملف النسخة الاحتياطية أو كلمة المرور.');
    }
  };

  const handleExecuteRestore = async () => {
    if (!dryRunResult) return;
    setRestoreBusy(true);
    setErrorBanner(null);
    try {
      const count = await restoreBackupPayload(user, dryRunResult.payload);
      setStatusBanner(`تمت استعادة النسخة الاحتياطية بنجاح بإجمالي ${count} سجل.`);
      setDryRunResult(null);
      setRestoreRawText(null);
      setRestoreFileName(null);
      setRestorePassphrase('');
      await onRefresh();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'تعذّرت عملية الاستعادة.');
    } finally {
      setRestoreBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Settings className="w-5 h-5 text-[#1E3A5F] dark:text-sky-400" />
            الإعدادات، الخصوصية، وسلة المحذوفات
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            إدارة بيانات مكتب المحامي حمزه الشرعة، سياسات الاحتفاظ الأردنية (PDPL)، استعادة المحذوفات، والنسخ الاحتياطي المشفّر AES-256.
          </p>
        </div>

        <div className="flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-1 self-start">
          <button
            onClick={() => setTab('general')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              tab === 'general'
                ? 'bg-[#1E3A5F] text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            المكتب والامتثال
          </button>
          <button
            onClick={() => setTab('trash')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              tab === 'trash'
                ? 'bg-[#1E3A5F] text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            سلة المحذوفات ({trashItems.length})
          </button>
          <button
            onClick={() => setTab('backup')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              tab === 'backup'
                ? 'bg-[#1E3A5F] text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            النسخ الاحتياطي والاستعادة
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
      {tab === 'general' && (
        <form onSubmit={handleSaveSettings} className="space-y-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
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

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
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

            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 text-xs">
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
                className="px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#1E3A5F] text-white hover:bg-[#162C49] cursor-pointer disabled:opacity-50"
              >
                {savingSettings ? 'جارٍ الحفظ...' : 'حفظ الإعدادات'}
              </button>
            </div>
          </div>

          {/* Production Readiness Checklist */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#1E3A5F] dark:text-sky-400" />
                قائمة جاهزية الإطلاق الإنتاجي للمكتب
              </h2>
              <span className="text-[11px] text-slate-500">مراجعة أمنية وتشغيلية سريعة</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/60 flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-amber-900 dark:text-amber-200">حساب التجربة المؤقت (Admin)</div>
                  <div className="text-[11px] text-amber-800/90 dark:text-amber-300 mt-0.5">
                    يُنصح بإلغاء تفعيله أو حذفه بعد انتهاء التجربة والاعتماد على حسابك الرسمي عبر Google.
                  </div>
                </div>
                <StatusLabel tone="warning" text="مرحلة تجربة" />
              </div>

              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-2">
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

              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-white">النسخة الاحتياطية المشفّرة</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {backupRecent
                      ? `آخر نسخة خلال 7 أيام (${formatTimestamp(s?.lastBackupAt)})`
                      : 'يُوصى بأخذ نسخة مشفّرة AES-256 أسبوعياً من تبويب النسخ الاحتياطي.'}
                  </div>
                </div>
                <StatusLabel tone={backupRecent ? 'success' : 'warning'} text={backupRecent ? 'محدّثة' : 'مطلوبة'} />
              </div>

              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-2">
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
      {tab === 'trash' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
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
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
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
                      {item.deletedAt ? ` • تاريخ الحذف: ${formatTimestamp(item.deletedAt)}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => void handleRestoreTrashItem(item)}
                      disabled={trashBusy}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      استعادة
                    </button>
                    <button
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

      {/* TAB 3: ENCRYPTED BACKUP & DRY-RUN RESTORE */}
      {tab === 'backup' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Export Encrypted Backup */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2.5">
              <HardDriveDownload className="w-5 h-5 text-[#1E3A5F] dark:text-sky-400" />
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">إنشاء نسخة احتياطية مشفّرة</h2>
                <p className="text-xs text-slate-500">تشفير AES-256-GCM محلياً داخل المتصفح مع بصمة تحقق SHA-256</p>
              </div>
            </div>

            <div className="text-xs text-slate-600 dark:text-slate-300 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              آخر نسخة احتياطية مسجّلة:{' '}
              <span className="font-semibold text-slate-900 dark:text-white">
                {s?.lastBackupAt ? formatTimestamp(s.lastBackupAt) : 'لم يتم أخذ نسخة احتياطية بعد'}
              </span>
            </div>

            <div>
              <label className={labelClass}>كلمة مرور التشفير AES-256 (موصى به — 6 أحرف فأكثر)</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  value={backupPassphrase}
                  onChange={(e) => setBackupPassphrase(e.target.value)}
                  placeholder="أدخل كلمة مرور قوية واحتفظ بها بمكان آمن..."
                  className={`${inputClass} pr-9`}
                />
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                في حال فقدان كلمة المرور لا يمكن فك تشفير النسخة المشفّرة. اترك الحقل فارغاً لنسخة JSON موقّعة بـ SHA-256 فقط.
              </p>
            </div>

            {lastChecksum && (
              <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-[11px] break-all font-mono text-emerald-800 dark:text-emerald-300">
                SHA-256: {lastChecksum}
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleCreateBackup()}
              disabled={backupBusy}
              className="w-full py-2.5 px-4 text-xs font-semibold rounded-lg bg-[#1E3A5F] text-white hover:bg-[#162C49] cursor-pointer disabled:opacity-50"
            >
              {backupBusy ? 'جارٍ التشفير والتنزيل...' : 'تنزيل النسخة الاحتياطية الكاملة الآن'}
            </button>
          </div>

          {/* Guided Dry-Run Restore */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2.5">
              <Upload className="w-5 h-5 text-[#1E3A5F] dark:text-sky-400" />
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">التحقق والاستعادة الآمنة (Dry-Run)</h2>
                <p className="text-xs text-slate-500">فحص سلامة النسخة وبصمة SHA-256 ومعاينة عدد السجلات قبل الاستعادة</p>
              </div>
            </div>

            <div>
              <label className={labelClass}>اختر ملف النسخة الاحتياطية (JSON)</label>
              <input
                type="file"
                accept="application/json,.json"
                onChange={handleSelectRestoreFile}
                className="block w-full text-xs text-slate-600 dark:text-slate-300 file:ml-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-200 dark:file:bg-slate-800 file:text-slate-900 dark:file:text-slate-100 cursor-pointer"
              />
              {restoreFileName && <div className="text-[11px] text-slate-500 mt-1">الملف المحدد: {restoreFileName}</div>}
            </div>

            <div>
              <label className={labelClass}>كلمة مرور فك التشفير (إن كانت النسخة مشفّرة)</label>
              <input
                type="password"
                value={restorePassphrase}
                onChange={(e) => setRestorePassphrase(e.target.value)}
                placeholder="أدخل كلمة المرور المستخدمة عند التشفير..."
                className={inputClass}
              />
            </div>

            <button
              type="button"
              onClick={() => void handleDryRunVerify()}
              disabled={!restoreRawText}
              className="w-full py-2 px-4 text-xs font-semibold rounded-lg border border-[#1E3A5F] text-[#1E3A5F] dark:text-sky-400 dark:border-sky-500 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-40"
            >
              فحص السلامة ومعاينة السجلات (Dry-Run)
            </button>

            {dryRunResult && (
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    نتيجة الفحص المسبق
                  </span>
                  <StatusLabel
                    tone={dryRunResult.checksumValid ? 'success' : 'danger'}
                    text={dryRunResult.checksumValid ? 'بصمة SHA-256 مطابقة' : 'تنبيه: البصمة غير مطابقة'}
                  />
                </div>
                <div className="text-slate-600 dark:text-slate-300 space-y-1">
                  <div>المكتب: {dryRunResult.payload.officeName}</div>
                  <div>تاريخ التصدير: {formatTimestamp(dryRunResult.payload.exportedAt)}</div>
                  <div className="font-semibold tabular-nums">إجمالي السجلات الجاهزة للدمج والاستعادة: {dryRunResult.totalRecords}</div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleExecuteRestore()}
                  disabled={restoreBusy || !dryRunResult.checksumValid}
                  className="w-full py-2.5 px-4 text-xs font-semibold rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
                >
                  {restoreBusy ? 'جارٍ الاستعادة...' : 'تأكيد تنفيذ الاستعادة والدمج في قاعدة البيانات'}
                </button>
              </div>
            )}
          </div>
        </div>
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
    </div>
  );
};
