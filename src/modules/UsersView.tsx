import React, { useMemo, useRef, useState } from 'react';
import { deleteDoc, deleteField, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  Plus,
  UserCheck,
  Shield,
  Trash2,
  Edit2,
  AlertCircle,
  Lock,
  Download,
  ArrowRightLeft,
  CheckCircle2,
  FolderArchive,
} from 'lucide-react';
import type {
  AccessScope,
  OfficeDataBundle,
  UserInvite,
  UserProfile,
  UserRole,
} from '../types/legal';
import { db } from '../lib/firebase';
import {
  cleanText,
  DEFAULT_TRANSFER_SCOPES,
  executeUserOffboarding,
  exportUserOffboardingArchive,
  formatUserFriendlyError,
  loadUserOffboardingInventory,
  logAudit,
  type OffboardingMode,
  type OfficeDataSlice,
  type TransferScopes,
  type UserOffboardingInventory,
} from '../lib/firestoreService';
import { USER_ROLE_LABELS } from '../lib/jordanCatalog';
import {
  canAssignRoleAndPermissions,
  canDeleteTeamMember,
  canInviteTeamMembers,
  canManagePendingInvite,
  canManageTeamMember,
  getAssignableRolesForActor,
  getDefaultPermissionsForRole,
} from '../lib/permissions';
import { ConfirmActionModal, inputClass, labelClass, Modal, StatusLabel } from '../components/UiPrimitives';

interface UsersViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
  onRefresh: (customSlices?: readonly OfficeDataSlice[]) => Promise<void>;
}

const MAX_OFFICE_USERS = 10;

function triggerJsonDownload(fileName: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const ROLE_MATRIX: Array<{
  role: UserRole;
  cases: string;
  documents: string;
  finances: string;
  ai: string;
  admin: string;
}> = [
  {
    role: 'owner',
    cases: 'كامل قضايا المكتب (بما فيها السرية)',
    documents: 'كامل المستندات والسرية',
    finances: 'كامل الأتعاب والمصاريف',
    ai: 'جميع المهام الثماني',
    admin: 'مدير الصيانة والنظام: إدارة جميع الرتب العليا والدنيا، التدقيق، الإعدادات، الحذف النهائي، النسخ الاحتياطي',
  },
  {
    role: 'senior_lawyer',
    cases: 'قضايا المكتب (عدا السرية للـ Admin)',
    documents: 'عادي ومقيّد',
    finances: 'اطلاع على الملخصات (قابل للتخصيص)',
    ai: 'جميع المهام الثماني',
    admin: 'حذف ناعم + دعوة وتعديل رتب الفئة الأدنى فقط (دون مساس بـ Admin أو محامٍ أول آخر)',
  },
  {
    role: 'second_lawyer',
    cases: 'حسب النطاق المختار (المكتب أو المعينة)',
    documents: 'عادي ومقيّد عند نطاق المكتب',
    finances: 'حسب اختيار الصلاحية عند الدعوة/التعديل',
    ai: 'جميع المهام الثماني (قابل للتخصيص)',
    admin: 'صلاحيات قانونية متقدمة دون إدارة الفريق أو الحذف النهائي أو النسخ الاحتياطي',
  },
  {
    role: 'associate_lawyer',
    cases: 'القضايا المعيّنة له فقط',
    documents: 'مستندات قضاياه (عادي)',
    finances: 'بدون وصول',
    ai: 'ضمن القضايا المعيّنة له',
    admin: 'بدون صلاحيات إدارية',
  },
  {
    role: 'secretary',
    cases: 'متابعة وجدولة (عدا السرية)',
    documents: 'عادي فقط',
    finances: 'إدخال رسوم المحاكم فقط',
    ai: 'التقارير الإدارية فقط',
    admin: 'بدون حذف أو إعدادات',
  },
  {
    role: 'accountant',
    cases: 'اطلاع أساسي لربط الفواتير',
    documents: 'الإيصالات المالية فقط',
    finances: 'إدارة الأتعاب والمصاريف',
    ai: 'بدون وصول',
    admin: 'بدون صلاحيات إدارية',
  },
];

function supportsFinancialPermission(role: UserRole, scope: AccessScope): boolean {
  return scope === 'all_office' && ['owner', 'senior_lawyer', 'second_lawyer', 'accountant'].includes(role);
}

export const UsersView: React.FC<UsersViewProps> = ({ user, data, onRefresh }) => {
  const isOwner = user.role === 'owner' && user.isActive;
  const canInvite = canInviteTeamMembers(user);
  const assignableRoles = useMemo(() => getAssignableRolesForActor(user), [user]);

  const initialDefaultRole: UserRole = assignableRoles.includes('second_lawyer')
    ? 'second_lawyer'
    : assignableRoles[0] ?? 'associate_lawyer';
  const initialDefaults = getDefaultPermissionsForRole(initialDefaultRole);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [invEmail, setInvEmail] = useState('');
  const [invName, setInvName] = useState('');
  const [invRole, setInvRole] = useState<UserRole>(initialDefaultRole);
  const [invScope, setInvScope] = useState<AccessScope>(initialDefaults.scope);
  const [invCanUseAi, setInvCanUseAi] = useState<boolean>(initialDefaults.canUseAi);
  const [invCanExport, setInvCanExport] = useState<boolean>(initialDefaults.canExport);
  const [invCanViewFinancials, setInvCanViewFinancials] = useState<boolean>(initialDefaults.canViewFinancials);
  const [invCanManageBackups, setInvCanManageBackups] = useState<boolean>(false);

  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('associate_lawyer');
  const [editScope, setEditScope] = useState<AccessScope>('assigned_only');
  const [editActive, setEditActive] = useState(true);
  const [editCanExport, setEditCanExport] = useState(false);
  const [editCanUseAi, setEditCanUseAi] = useState(true);
  const [editCanViewFinancials, setEditCanViewFinancials] = useState(false);
  const [editCanManageBackups, setEditCanManageBackups] = useState(false);

  const [deletingUser, setDeletingUser] = useState<UserProfile | null>(null);
  const [revokeInviteTarget, setRevokeInviteTarget] = useState<UserInvite | null>(null);
  const deleteRequestSeqRef = useRef(0);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [offboardingLoading, setOffboardingLoading] = useState(false);
  const [offboardingInventory, setOffboardingInventory] = useState<UserOffboardingInventory | null>(null);
  const [offboardingMode, setOffboardingMode] = useState<OffboardingMode>('transfer');
  const [recipientUid, setRecipientUid] = useState('');
  const [transferScopes, setTransferScopes] = useState<TransferScopes>({ ...DEFAULT_TRANSFER_SCOPES });
  const [autoBackupBeforeDelete, setAutoBackupBeforeDelete] = useState(false);
  const [archivePassphrase, setArchivePassphrase] = useState('');
  const [backupDownloadedName, setBackupDownloadedName] = useState<string | null>(null);
  const [backupDownloading, setBackupDownloading] = useState(false);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageSuccess, setPageSuccess] = useState<string | null>(null);

  const activeUsersCount = useMemo(() => data.users.filter((u) => u.isActive).length, [data.users]);
  const pendingInvites = useMemo(() => {
    const existingEmails = new Set(data.users.map((u) => u.email.toLowerCase()));
    return data.invites.filter((i) => !existingEmails.has(i.email.toLowerCase()));
  }, [data.invites, data.users]);

  const totalSeatsUsed = activeUsersCount + pendingInvites.filter((i) => i.isActive).length;

  const openInviteModal = () => {
    const roleChoice: UserRole = assignableRoles[0] ?? 'associate_lawyer';
    const d = getDefaultPermissionsForRole(roleChoice);
    setErrorMsg(null);
    setInvEmail('');
    setInvName('');
    setInvRole(roleChoice);
    setInvScope(d.scope);
    setInvCanUseAi(d.canUseAi);
    setInvCanExport(d.canExport);
    setInvCanViewFinancials(d.canViewFinancials);
    setInvCanManageBackups(false);
    setInviteOpen(true);
  };

  const handleInviteRoleChange = (nextRole: UserRole) => {
    const d = getDefaultPermissionsForRole(nextRole);
    setInvRole(nextRole);
    setInvScope(d.scope);
    setInvCanUseAi(d.canUseAi);
    setInvCanExport(d.canExport);
    setInvCanViewFinancials(d.canViewFinancials);
    setInvCanManageBackups(false);
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const normalizedEmail = invEmail.trim().toLowerCase();
    if (!normalizedEmail || !normalizedEmail.includes('@') || !invName.trim()) return;
    if (data.users.some((u) => u.email.toLowerCase() === normalizedEmail)) {
      setErrorMsg('هذا البريد الإلكتروني مسجّل فعلياً ضمن أعضاء المكتب. يمكنك تعديل صلاحياته من جدول الأعضاء.');
      return;
    }
    if (totalSeatsUsed >= MAX_OFFICE_USERS) {
      setErrorMsg(`الحد الأقصى المصمّم للمكتب هو ${MAX_OFFICE_USERS} مستخدمين فعّالين.`);
      return;
    }

    const effectiveScope: AccessScope =
      invRole === 'associate_lawyer' ? 'assigned_only' : invScope;
    const allowBackup =
      isOwner && invRole === 'senior_lawyer' && effectiveScope === 'all_office' && invCanManageBackups;

    if (!canAssignRoleAndPermissions(user, invRole, effectiveScope, allowBackup)) {
      setErrorMsg('لا تملك الصلاحية لدعوة عضو بهذه الرتبة أو الصلاحيات.');
      return;
    }

    const effectiveCanUseAi = invRole === 'accountant' ? false : invCanUseAi;
    const effectiveCanViewFinancials = supportsFinancialPermission(invRole, effectiveScope)
      ? invCanViewFinancials
      : false;

    setBusy(true);
    try {
      await setDoc(doc(db, 'user_invites', normalizedEmail), {
        email: cleanText(normalizedEmail, 160),
        fullName: cleanText(invName, 120),
        role: invRole,
        scope: effectiveScope,
        isActive: true,
        canUseAi: effectiveCanUseAi,
        canExport: invCanExport,
        canViewFinancials: effectiveCanViewFinancials,
        ...(allowBackup ? { canManageBackups: true } : {}),
        invitedBy: user.uid,
        createdAt: serverTimestamp(),
      });
      const backupNote = allowBackup ? ' — مع صلاحية النسخ الاحتياطي' : '';
      await logAudit(
        user,
        'permission_change',
        'user_invites',
        normalizedEmail,
        `دعوة عضو جديد (${invName}) برتبة ${USER_ROLE_LABELS[invRole]}${backupNote}`
      );
      setInviteOpen(false);
      await onRefresh();
    } catch (err) {
      setErrorMsg(formatUserFriendlyError(err, 'تعذّر حفظ الدعوة. يُرجى المحاولة مجدداً.'));
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeInvite = async (invite: UserInvite) => {
    if (!canManagePendingInvite(user, invite.role)) return;
    setBusy(true);
    setPageError(null);
    try {
      await deleteDoc(doc(db, 'user_invites', invite.id));
      await logAudit(user, 'permission_change', 'user_invites', invite.id, `إلغاء دعوة البريد ${invite.email}`);
      setRevokeInviteTarget(null);
      await onRefresh();
    } catch (err) {
      setPageError(formatUserFriendlyError(err, 'تعذّر إلغاء الدعوة حالياً.'));
    } finally {
      setBusy(false);
    }
  };

  const openEditUser = (u: UserProfile) => {
    if (!canManageTeamMember(user, u)) return;
    setEditError(null);
    setEditingUser(u);
    setEditFullName(u.fullName);
    setEditRole(u.role);
    setEditScope(u.scope);
    setEditActive(u.isActive);
    setEditCanExport(Boolean(u.canExport));
    setEditCanUseAi(u.role === 'accountant' ? false : u.canUseAi !== false);
    const defaultFin = getDefaultPermissionsForRole(u.role).canViewFinancials;
    setEditCanViewFinancials(
      supportsFinancialPermission(u.role, u.scope)
        ? typeof u.canViewFinancials === 'boolean'
          ? u.canViewFinancials
          : defaultFin
        : false
    );
    setEditCanManageBackups(u.role === 'owner' ? true : Boolean(u.canManageBackups));
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser || !canManageTeamMember(user, editingUser)) return;
    setEditError(null);

    const effectiveRole: UserRole = editingUser.uid === user.uid ? 'owner' : editRole;
    const effectiveScope: AccessScope =
      effectiveRole === 'owner'
        ? 'all_office'
        : effectiveRole === 'associate_lawyer'
          ? 'assigned_only'
          : editScope;
    const effectiveCanManageBackups =
      effectiveRole === 'owner' ||
      (isOwner &&
        effectiveRole === 'senior_lawyer' &&
        effectiveScope === 'all_office' &&
        editCanManageBackups);

    if (
      !(isOwner && editingUser.uid === user.uid) &&
      !canAssignRoleAndPermissions(user, effectiveRole, effectiveScope, effectiveCanManageBackups)
    ) {
      setEditError('لا تملك الصلاحية لتعيين هذه الرتبة أو الصلاحيات.');
      return;
    }

    const effectiveCanUseAi = effectiveRole === 'accountant' ? false : editCanUseAi;
    const effectiveCanViewFinancials = supportsFinancialPermission(effectiveRole, effectiveScope)
      ? editCanViewFinancials
      : false;
    const nextFullName = cleanText(editFullName.trim() || editingUser.fullName, 120);

    setBusy(true);
    try {
      await updateDoc(doc(db, 'users', editingUser.uid), {
        fullName: nextFullName,
        role: effectiveRole,
        professionalRank: deleteField(),
        scope: effectiveScope,
        isActive: editingUser.uid === user.uid ? true : editActive,
        canExport: editCanExport,
        canUseAi: effectiveCanUseAi,
        canViewFinancials: effectiveCanViewFinancials,
        canManageBackups: effectiveCanManageBackups,
        updatedAt: serverTimestamp(),
      });
      const backupSummary = effectiveCanManageBackups ? ' — نسخ احتياطي' : '';
      await logAudit(
        user,
        'permission_change',
        'users',
        editingUser.uid,
        `تعديل صلاحيات ${nextFullName} إلى رتبة ${USER_ROLE_LABELS[effectiveRole]}${backupSummary} (${editActive ? 'فعّال' : 'معطّل'})`
      );
      setEditingUser(null);
      await onRefresh();
    } catch (err) {
      setEditError(formatUserFriendlyError(err, 'تعذّر حفظ تعديلات الصلاحيات. يُرجى المحاولة مجدداً.'));
    } finally {
      setBusy(false);
    }
  };

  const eligibleTransferRecipients = useMemo(
    () =>
      data.users.filter((candidate) => candidate.isActive && candidate.uid !== deletingUser?.uid),
    [data.users, deletingUser?.uid]
  );

  const openDeleteUser = async (u: UserProfile) => {
    if (!canDeleteTeamMember(user, u)) return;
    const reqSeq = ++deleteRequestSeqRef.current;
    setDeleteError(null);
    setPageSuccess(null);
    setDeletingUser(u);
    setOffboardingInventory(null);
    setOffboardingLoading(true);
    setOffboardingMode('transfer');
    setTransferScopes({ ...DEFAULT_TRANSFER_SCOPES });
    setAutoBackupBeforeDelete(true);
    setBackupDownloadedName(null);

    const candidates = data.users.filter((c) => c.isActive && c.uid !== u.uid);
    const defaultRecipient =
      candidates.find((c) => c.role === 'senior_lawyer' && c.scope === 'all_office') ??
      candidates.find((c) => c.uid === user.uid) ??
      candidates[0];
    setRecipientUid(defaultRecipient?.uid ?? '');

    try {
      const inv = await loadUserOffboardingInventory(user, u.uid, undefined, data);
      if (deleteRequestSeqRef.current !== reqSeq) return;
      setOffboardingInventory(inv);
    } catch (err) {
      if (deleteRequestSeqRef.current !== reqSeq) return;
      setDeleteError(
        formatUserFriendlyError(err, 'تعذّر فحص سجلات العضو من قاعدة البيانات. يُرجى المحاولة مجدداً.')
      );
    } finally {
      if (deleteRequestSeqRef.current === reqSeq) {
        setOffboardingLoading(false);
      }
    }
  };

  const handleDownloadUserBackup = async (): Promise<boolean> => {
    if (!deletingUser || !offboardingInventory) return false;
    if (archivePassphrase.trim().length < 12) {
      setDeleteError('لحماية سرية بيانات الموكلين، يُرجى إدخال كلمة مرور للتشفير لا تقل عن 12 حرفاً قبل تنزيل الأرشيف.');
      return false;
    }
    setDeleteError(null);
    setBackupDownloading(true);
    try {
      const archive = await exportUserOffboardingArchive(
        user,
        deletingUser,
        offboardingInventory,
        archivePassphrase
      );
      triggerJsonDownload(archive.fileName, archive.content);
      setBackupDownloadedName(archive.fileName);
      return true;
    } catch (err) {
      setDeleteError(
        formatUserFriendlyError(err, 'تعذّر إنشاء وتنزيل النسخة الاحتياطية المشفّرة لبيانات العضو.')
      );
      return false;
    } finally {
      setBackupDownloading(false);
    }
  };

  const handleDeleteUser = async () => {
    if (!deletingUser || !canDeleteTeamMember(user, deletingUser) || !offboardingInventory) return;
    setDeleteError(null);

    const hasData = offboardingInventory.totalRecords > 0;
    const effectiveMode: OffboardingMode = hasData ? offboardingMode : 'delete_data';
    const recipient =
      effectiveMode === 'transfer'
        ? eligibleTransferRecipients.find((c) => c.uid === recipientUid) ?? null
        : null;

    if (effectiveMode === 'transfer') {
      if (!recipient) {
        setDeleteError('يُرجى اختيار العضو البديل الذي ستُنقل إليه القضايا والبيانات.');
        return;
      }
      const hasAnyScope = Object.values(transferScopes).some(Boolean);
      if (!hasAnyScope) {
        setDeleteError('يُرجى تحديد نوع واحد على الأقل من البيانات المراد نقل ملكيتها، أو اختيار وضع الحذف النهائي.');
        return;
      }
    }

    if (hasData && autoBackupBeforeDelete && !backupDownloadedName && archivePassphrase.trim().length < 12) {
      setDeleteError('يُرجى إدخال كلمة مرور لتشفير أرشيف العضو (12 حرفاً على الأقل) أو إلغاء خيار تنزيل الأرشيف.');
      return;
    }

    setBusy(true);
    try {
      if (hasData && autoBackupBeforeDelete && !backupDownloadedName) {
        const archive = await exportUserOffboardingArchive(
          user,
          deletingUser,
          offboardingInventory,
          archivePassphrase
        );
        triggerJsonDownload(archive.fileName, archive.content);
        setBackupDownloadedName(archive.fileName);
      }

      const result = await executeUserOffboarding({
        actor: user,
        targetUser: deletingUser,
        mode: effectiveMode,
        recipient,
        transferScopes,
        inventory: offboardingInventory,
      });

      const removedName = deletingUser.fullName;
      setDeletingUser(null);
      setOffboardingInventory(null);

      await onRefresh(
        hasData
          ? [
              'users',
              'invites',
              'cases',
              'clients',
              'opponents',
              'poas',
              'documents',
              'hearings',
              'procedures',
              'judgments',
              'caseNotes',
              'tasks',
              'financialEntries',
            ]
          : ['users', 'invites']
      );

      if (!hasData) {
        setPageSuccess(`تم حذف حساب العضو (${removedName}) وإزالة دعوته بنجاح.`);
      } else if (result.mode === 'transfer') {
        setPageSuccess(
          `تم حذف حساب (${removedName}) ونقل الملكية إلى (${result.recipientName}): ${result.transferredCases} قضايا، ${result.transferredDocuments} مستندات، ${result.transferredParties} موكلين/وكالات/خصوم، ${result.transferredCaseRecords} جلسات/إجراءات/أحكام، ${result.transferredTasksAndFinances} مهام/قيود.`
        );
      } else {
        const sharedNote =
          result.preservedSharedRecords > 0
            ? ` (تم الحفاظ على ${result.preservedSharedRecords} سجلات مشتركة مرتبطة بمحامين آخرين)`
            : '';
        setPageSuccess(
          `تم حذف حساب (${removedName}) وحذف بياناته الحصرية (${result.purgedCases} قضايا، ${result.purgedDocuments} مستندات، ${result.purgedOtherRecords} سجلات أخرى)${sharedNote}.`
        );
      }
    } catch (err) {
      setDeleteError(formatUserFriendlyError(err, 'تعذّر إتمام العملية حالياً. يُرجى المحاولة مجدداً.'));
    } finally {
      setBusy(false);
    }
  };

  const editRoleOptions: UserRole[] = useMemo(() => {
    if (!editingUser) return [];
    if (editingUser.uid === user.uid) return ['owner'];
    return assignableRoles;
  }, [editingUser, user.uid, assignableRoles]);

  return (
    <div className="space-y-5">
      {pageError && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {pageError}
          </span>
          <button type="button" onClick={() => setPageError(null)} className="underline cursor-pointer shrink-0">
            إغلاق
          </button>
        </div>
      )}

      {pageSuccess && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {pageSuccess}
          </span>
          <button type="button" onClick={() => setPageSuccess(null)} className="underline cursor-pointer shrink-0">
            إغلاق
          </button>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">المستخدمون والصلاحيات</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            نظام موحد للرتب والصلاحيات في مكتب المحامي حمزه الشرعة (من 1 إلى {MAX_OFFICE_USERS} مستخدمين). يتولى Admin إدارة جميع الرتب، ويتولى المحامي الأول إدارة الرتب الأدنى منه فقط.
          </p>
        </div>
        {canInvite && (
          <button
            type="button"
            onClick={openInviteModal}
            disabled={totalSeatsUsed >= MAX_OFFICE_USERS}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg clay-btn-primary cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            دعوة عضو جديد ({totalSeatsUsed}/{MAX_OFFICE_USERS})
          </button>
        )}
      </div>

      {/* Team Members */}
      <div className="clay-card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-[#9E4735] dark:text-[#DF8671]" />
            أعضاء المكتب المسجّلون ({data.users.length})
          </h2>
          <span className="text-xs text-slate-500 tabular-nums">
            المقاعد المستخدمة: {totalSeatsUsed} من {MAX_OFFICE_USERS}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="bg-[#EFE4D8]/65 dark:bg-[#1A161C] border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-xs text-slate-500">
              <tr>
                <th className="py-3 px-4 font-medium">الاسم والبريد الإلكتروني</th>
                <th className="py-3 px-4 font-medium">الرتبة والصلاحيات</th>
                <th className="py-3 px-4 font-medium">نطاق القضايا</th>
                <th className="py-3 px-4 font-medium">المساعد الذكي</th>
                <th className="py-3 px-4 font-medium">الحالة</th>
                {canInvite && <th className="py-3 px-4 font-medium">إدارة</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
              {data.users.map((u) => {
                const canEditThisMember = canManageTeamMember(user, u);
                const canDeleteThisMember = canDeleteTeamMember(user, u);
                const hasFinancialAccess =
                  u.role === 'owner' ||
                  (u.scope === 'all_office' &&
                    ((u.role === 'senior_lawyer' && u.canViewFinancials !== false) ||
                      (u.role === 'accountant' && u.canViewFinancials !== false) ||
                      (u.role === 'second_lawyer' && u.canViewFinancials === true)));
                return (
                  <tr key={u.uid}>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 dark:text-white">{u.fullName}</div>
                      <div className="text-xs text-slate-500 font-mono">{u.email}</div>
                    </td>
                    <td className="py-3 px-4 text-xs font-medium text-slate-700 dark:text-slate-300">
                      <div className="font-semibold text-slate-900 dark:text-white">{USER_ROLE_LABELS[u.role]}</div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {(u.role === 'owner' ||
                          (u.role === 'senior_lawyer' && u.scope === 'all_office' && u.canManageBackups)) && (
                          <StatusLabel tone="info" text="نسخ احتياطي" />
                        )}
                        {hasFinancialAccess && <StatusLabel tone="neutral" text="اطلاع مالي" />}
                        {u.canExport && <StatusLabel tone="neutral" text="تصدير CSV" />}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400">
                      {u.scope === 'all_office' ? 'كامل المكتب' : 'القضايا المعيّنة فقط'}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <StatusLabel
                        tone={u.role !== 'accountant' && u.canUseAi !== false ? 'success' : 'neutral'}
                        text={u.role !== 'accountant' && u.canUseAi !== false ? 'مسموح' : 'محجوب'}
                      />
                    </td>
                    <td className="py-3 px-4">
                      <StatusLabel tone={u.isActive ? 'success' : 'danger'} text={u.isActive ? 'فعّال' : 'معطّل'} />
                    </td>
                    {canInvite && (
                      <td className="py-3 px-4">
                        {canEditThisMember || canDeleteThisMember ? (
                          <div className="inline-flex items-center gap-1">
                            {canEditThisMember && (
                              <button
                                type="button"
                                onClick={() => openEditUser(u)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                title="تعديل الرتبة والصلاحيات"
                                aria-label={`تعديل صلاحيات ${u.fullName}`}
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                            )}
                            {canDeleteThisMember && (
                              <button
                                type="button"
                                onClick={() => void openDeleteUser(u)}
                                className="p-1.5 rounded-lg text-red-600 hover:text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30 cursor-pointer"
                                title="حذف العضو أو نقل ملكية بياناته"
                                aria-label={`حذف ${u.fullName}`}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1 text-[11px] text-slate-400"
                            title="لا يمكن تعديل رتبة مساوية أو أعلى"
                          >
                            <Lock className="w-3.5 h-3.5" />
                            محمي
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pending Invites */}
      {canInvite && pendingInvites.length > 0 && (
        <div className="clay-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              الدعوات المعلّقة بانتظار تسجيل الدخول ({pendingInvites.length})
            </h2>
          </div>
          <div className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
            {pendingInvites.map((inv) => (
              <div key={inv.id} className="px-5 py-3 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">{inv.fullName}</div>
                  <div className="text-xs text-slate-500">
                    <span className="font-mono">{inv.email}</span> • {USER_ROLE_LABELS[inv.role]} •{' '}
                    {inv.scope === 'all_office' ? 'كامل المكتب' : 'القضايا المعيّنة'}
                    {inv.canUseAi !== false && inv.role !== 'accountant' ? ' • مساعد ذكي' : ''}
                    {inv.canExport ? ' • تصدير CSV' : ''}
                    {inv.canViewFinancials ? ' • اطلاع مالي' : ''}
                    {inv.canManageBackups ? ' • نسخ احتياطي' : ''}
                  </div>
                </div>
                {canManagePendingInvite(user, inv.role) && (
                  <button
                    type="button"
                    onClick={() => setRevokeInviteTarget(inv)}
                    disabled={busy}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    إلغاء الدعوة
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Unified RBAC Matrix Reference */}
      <div className="clay-card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 flex items-center gap-2">
          <Shield className="w-4 h-4 text-[#9E4735] dark:text-[#DF8671]" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            السلم الموحّد للرتب والصلاحيات في قواعد Firestore Security Rules
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-[#EFE4D8]/65 dark:bg-[#1A161C] border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-slate-500">
              <tr>
                <th className="py-2.5 px-4 font-medium">الرتبة</th>
                <th className="py-2.5 px-4 font-medium">القضايا</th>
                <th className="py-2.5 px-4 font-medium">المستندات</th>
                <th className="py-2.5 px-4 font-medium">المالية</th>
                <th className="py-2.5 px-4 font-medium">الذكاء الاصطناعي</th>
                <th className="py-2.5 px-4 font-medium">الحوكمة والإدارة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
              {ROLE_MATRIX.map((row) => (
                <tr key={row.role}>
                  <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-white">
                    {USER_ROLE_LABELS[row.role]}
                  </td>
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{row.cases}</td>
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{row.documents}</td>
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{row.finances}</td>
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{row.ai}</td>
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{row.admin}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Invite Modal */}
      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        closeDisabled={busy}
        title="دعوة عضو جديد لفريق المكتب"
        subtitle="اختر الرتبة ونظام الصلاحيات عند الدعوة — ولا يستطيع العضو تغييرها بعد الإضافة"
      >
        <form onSubmit={handleCreateInvite} className="space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {errorMsg}
            </div>
          )}
          <div>
            <label className={labelClass}>الاسم الكامل *</label>
            <input
              required
              value={invName}
              onChange={(e) => setInvName(e.target.value)}
              placeholder="مثال: الأستاذة سارة العلي"
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>البريد الإلكتروني (Google) *</label>
            <input
              type="email"
              required
              value={invEmail}
              onChange={(e) => setInvEmail(e.target.value)}
              placeholder="lawyer@gmail.com"
              className={`${inputClass} font-mono text-left`}
              dir="ltr"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>الرتبة في المكتب</label>
              <select
                value={invRole}
                onChange={(e) => handleInviteRoleChange(e.target.value as UserRole)}
                className={inputClass}
              >
                {assignableRoles.map((r) => (
                  <option key={r} value={r}>
                    {USER_ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>نطاق القضايا</label>
              <select
                value={invScope}
                onChange={(e) => {
                  const nextScope = e.target.value as AccessScope;
                  setInvScope(nextScope);
                  if (nextScope !== 'all_office') {
                    setInvCanManageBackups(false);
                    setInvCanViewFinancials(false);
                  }
                }}
                disabled={invRole === 'associate_lawyer'}
                className={inputClass}
              >
                <option value="all_office">كامل المكتب</option>
                <option value="assigned_only">القضايا المعيّنة له فقط</option>
              </select>
            </div>
          </div>

          <div className="p-3.5 rounded-xl clay-recessed space-y-2.5">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              نظام الصلاحيات الممنوحة عند التفعيل:
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={invRole === 'accountant' ? false : invCanUseAi}
                disabled={invRole === 'accountant'}
                onChange={(e) => setInvCanUseAi(e.target.checked)}
              />
              السماح باستخدام المساعد القانوني الذكي
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={invCanExport}
                onChange={(e) => setInvCanExport(e.target.checked)}
              />
              السماح بتصدير التقارير (CSV)
            </label>
            {supportsFinancialPermission(invRole, invScope) && (
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={invCanViewFinancials}
                  onChange={(e) => setInvCanViewFinancials(e.target.checked)}
                />
                السماح بالاطلاع على الأتعاب والمصاريف المالية
              </label>
            )}
            {isOwner && invRole === 'senior_lawyer' && invScope === 'all_office' && (
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={invCanManageBackups}
                  onChange={(e) => setInvCanManageBackups(e.target.checked)}
                />
                منح صلاحية النسخ الاحتياطي واستعادة البيانات (خاص بـ Admin لمالك المكتب)
              </label>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setInviteOpen(false)}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 text-xs font-semibold rounded-lg clay-btn-primary cursor-pointer disabled:opacity-50"
            >
              {busy ? 'جارٍ الحفظ...' : 'إرسال الدعوة وحفظ الصلاحية'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit User Modal */}
      <Modal
        open={Boolean(editingUser)}
        onClose={() => setEditingUser(null)}
        closeDisabled={busy}
        title={`تعديل الرتبة والصلاحيات: ${editingUser?.fullName ?? ''}`}
      >
        {editingUser && (
          <form onSubmit={handleSaveUser} className="space-y-4">
            {editError && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {editError}
              </div>
            )}
            <div>
              <label className={labelClass}>الاسم المعروض *</label>
              <input
                required
                value={editFullName}
                onChange={(e) => setEditFullName(e.target.value)}
                className={inputClass}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelClass}>الرتبة في المكتب</label>
                <select
                  value={editRole}
                  onChange={(e) => {
                    const nextRole = e.target.value as UserRole;
                    const d = getDefaultPermissionsForRole(nextRole);
                    setEditRole(nextRole);
                    setEditScope(d.scope);
                    setEditCanUseAi(d.canUseAi);
                    setEditCanExport(d.canExport);
                    setEditCanViewFinancials(d.canViewFinancials);
                    if (nextRole === 'owner') {
                      setEditCanManageBackups(true);
                    } else if (nextRole !== 'senior_lawyer') {
                      setEditCanManageBackups(false);
                    }
                  }}
                  disabled={editingUser.uid === user.uid}
                  className={inputClass}
                >
                  {editRoleOptions.map((r) => (
                    <option key={r} value={r}>
                      {USER_ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelClass}>نطاق القضايا</label>
                <select
                  value={editScope}
                  onChange={(e) => {
                    const nextScope = e.target.value as AccessScope;
                    setEditScope(nextScope);
                    if (nextScope !== 'all_office' && editRole !== 'owner') {
                      setEditCanManageBackups(false);
                      setEditCanViewFinancials(false);
                    }
                  }}
                  disabled={editRole === 'associate_lawyer' || editingUser.uid === user.uid}
                  className={inputClass}
                >
                  <option value="all_office">كامل المكتب</option>
                  <option value="assigned_only">القضايا المعيّنة فقط</option>
                </select>
              </div>
            </div>

            <div className="p-3.5 rounded-xl clay-recessed space-y-2.5">
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editActive}
                  disabled={editingUser.uid === user.uid}
                  onChange={(e) => setEditActive(e.target.checked)}
                />
                الحساب فعّال ومصرّح له بالدخول
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editRole === 'accountant' ? false : editCanUseAi}
                  disabled={editRole === 'accountant'}
                  onChange={(e) => setEditCanUseAi(e.target.checked)}
                />
                السماح باستخدام المساعد القانوني الذكي
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editCanExport}
                  onChange={(e) => setEditCanExport(e.target.checked)}
                />
                السماح بتصدير التقارير (CSV)
              </label>
              {supportsFinancialPermission(editRole, editScope) && (
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editRole === 'owner' ? true : editCanViewFinancials}
                    disabled={editRole === 'owner'}
                    onChange={(e) => setEditCanViewFinancials(e.target.checked)}
                  />
                  السماح بالاطلاع على الأتعاب والمصاريف المالية
                </label>
              )}
              {(editRole === 'owner' ||
                (isOwner && editRole === 'senior_lawyer' && editScope === 'all_office')) && (
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editRole === 'owner' ? true : editCanManageBackups}
                    disabled={editRole === 'owner'}
                    onChange={(e) => setEditCanManageBackups(e.target.checked)}
                  />
                  السماح بإدارة واستعادة النسخ الاحتياطية المشفّرة
                </label>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold rounded-lg clay-btn-primary cursor-pointer disabled:opacity-50"
              >
                {busy ? 'جارٍ الحفظ...' : 'حفظ الصلاحيات'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Offboarding: Backup, Ownership Transfer & User Deletion Modal */}
      <Modal
        open={Boolean(deletingUser)}
        onClose={() => {
          if (!busy && !backupDownloading) setDeletingUser(null);
        }}
        closeDisabled={busy || backupDownloading}
        title="إنهاء خدمة عضو وحفظ أو نقل بياناته"
        subtitle="فحص السجلات المرتبطة بالعضو مع خيار النسخ الاحتياطي ونقل الملكية أو الحذف"
      >
        {deletingUser && (
          <div className="space-y-4">
            {deleteError && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {deleteError}
              </div>
            )}

            {/* Departing Member Summary */}
            <div className="p-3.5 rounded-xl clay-recessed flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-bold text-slate-900 dark:text-white">{deletingUser.fullName}</div>
                <div className="font-mono text-slate-600 dark:text-slate-300 mt-0.5" dir="ltr">
                  {deletingUser.email}
                </div>
              </div>
              <StatusLabel tone="neutral" text={USER_ROLE_LABELS[deletingUser.role]} />
            </div>

            {offboardingLoading && (
              <div className="py-8 flex flex-col items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <div className="w-6 h-6 border-2 border-[#9E4735] border-t-transparent rounded-full animate-spin" />
                <span>جارٍ فحص القضايا والمستندات والوكالات المرتبطة بهذا العضو...</span>
              </div>
            )}

            {!offboardingLoading && offboardingInventory && offboardingInventory.totalRecords === 0 && (
              <div className="space-y-3">
                <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/25 text-xs text-emerald-900 dark:text-emerald-200 leading-relaxed">
                  لا توجد أي قضايا أو مستندات أو وكالات أو مهام مسجّلة على هذا الحساب. يمكنك حذفه مباشرة مع إزالة دعوته من المكتب.
                </div>
                <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                  <button
                    type="button"
                    onClick={() => setDeletingUser(null)}
                    disabled={busy}
                    className="px-4 py-2 text-xs font-medium rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteUser()}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-700 text-white cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {busy ? 'جارٍ الحذف...' : 'تأكيد حذف العضو'}
                  </button>
                </div>
              </div>
            )}

            {!offboardingLoading && offboardingInventory && offboardingInventory.totalRecords > 0 && (
              <div className="space-y-4">
                {/* Live Inventory Breakdown */}
                <div className="p-3.5 rounded-xl border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 bg-[#EFE4D8]/45 dark:bg-[#231D24]/60 space-y-2.5">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    البيانات المرتبطة بهذا العضو ({offboardingInventory.totalRecords} سجل):
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
                    <div className="px-2.5 py-1.5 rounded-lg bg-white/75 dark:bg-[#19151B]/80 flex justify-between">
                      <span className="text-slate-600 dark:text-slate-400">القضايا</span>
                      <span className="font-bold tabular-nums">{offboardingInventory.counts.cases}</span>
                    </div>
                    <div className="px-2.5 py-1.5 rounded-lg bg-white/75 dark:bg-[#19151B]/80 flex justify-between">
                      <span className="text-slate-600 dark:text-slate-400">المستندات</span>
                      <span className="font-bold tabular-nums">{offboardingInventory.counts.documents}</span>
                    </div>
                    <div className="px-2.5 py-1.5 rounded-lg bg-white/75 dark:bg-[#19151B]/80 flex justify-between">
                      <span className="text-slate-600 dark:text-slate-400">الوكالات</span>
                      <span className="font-bold tabular-nums">{offboardingInventory.counts.poas}</span>
                    </div>
                    <div className="px-2.5 py-1.5 rounded-lg bg-white/75 dark:bg-[#19151B]/80 flex justify-between">
                      <span className="text-slate-600 dark:text-slate-400">الموكلون والخصوم</span>
                      <span className="font-bold tabular-nums">
                        {offboardingInventory.counts.clients + offboardingInventory.counts.opponents}
                      </span>
                    </div>
                    <div className="px-2.5 py-1.5 rounded-lg bg-white/75 dark:bg-[#19151B]/80 flex justify-between">
                      <span className="text-slate-600 dark:text-slate-400">الجلسات والإجراءات</span>
                      <span className="font-bold tabular-nums">
                        {offboardingInventory.counts.hearings +
                          offboardingInventory.counts.procedures +
                          offboardingInventory.counts.judgments +
                          offboardingInventory.counts.caseNotes}
                      </span>
                    </div>
                    <div className="px-2.5 py-1.5 rounded-lg bg-white/75 dark:bg-[#19151B]/80 flex justify-between">
                      <span className="text-slate-600 dark:text-slate-400">المهام والمالية والذكاء</span>
                      <span className="font-bold tabular-nums">
                        {offboardingInventory.counts.tasks +
                          offboardingInventory.counts.financialEntries +
                          offboardingInventory.counts.aiInteractions}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Step 1: Pre-delete Backup Copy */}
                <div className="p-3.5 rounded-xl border border-[#B6833A]/35 bg-[#B6833A]/8 dark:bg-[#B6833A]/10 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                      <FolderArchive className="w-4 h-4 text-[#B6833A]" />
                      1. حفظ نسخة احتياطية من بيانات العضو قبل الحذف
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDownloadUserBackup()}
                      disabled={backupDownloading || busy}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold clay-btn-secondary cursor-pointer disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {backupDownloading ? 'جارٍ التجهيز...' : 'تنزيل النسخة الآن (JSON)'}
                    </button>
                  </div>

                  {backupDownloadedName && (
                    <div className="text-[11px] text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>تم تنزيل النسخة الاحتياطية: {backupDownloadedName}</span>
                    </div>
                  )}

                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoBackupBeforeDelete}
                      onChange={(e) => setAutoBackupBeforeDelete(e.target.checked)}
                    />
                    حفظ وتنزيل نسخة احتياطية مشفّرة قبل تنفيذ النقل أو الحذف (يشمل المرفقات المحلية)
                  </label>
                  <div className="pt-1">
                    <label className={labelClass}>كلمة مرور تشفير الأرشيف (12 حرفاً على الأقل لحماية سرية الملفات)</label>
                    <input
                      type="password"
                      value={archivePassphrase}
                      onChange={(e) => setArchivePassphrase(e.target.value)}
                      placeholder="أدخل كلمة مرور قوية (12 حرفاً فأكثر) قبل تنزيل الأرشيف..."
                      className={inputClass}
                    />
                  </div>
                </div>

                {/* Step 2: Ownership Transfer vs Permanent Deletion */}
                <div className="space-y-2.5">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    2. ماذا تريد أن تفعل بالقضايا والمستندات والبيانات؟
                  </div>

                  {/* Option A: Transfer Ownership */}
                  <div
                    className={`p-3.5 rounded-xl border transition-all ${
                      offboardingMode === 'transfer'
                        ? 'border-[#9E4735] bg-[#9E4735]/6 dark:bg-[#9E4735]/12'
                        : 'border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15'
                    }`}
                  >
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="radio"
                        name="offboardingMode"
                        checked={offboardingMode === 'transfer'}
                        onChange={() => setOffboardingMode('transfer')}
                        className="mt-1"
                      />
                      <div className="flex-1 space-y-2">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                          <ArrowRightLeft className="w-3.5 h-3.5 text-[#9E4735] dark:text-[#DF8671]" />
                          نقل ملكية القضايا والبيانات إلى عضو آخر (موصى به لاستكمال العمل)
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                          مناسب عند مغادرة متدرب أو محامٍ وقدوم بديل له: تُنقل الملفات إلى العضو المختار (أو مؤقتاً لحسابك/المحامي الأول لحين انضمام المتدرب الجديد) دون فقدان أي عمل.
                        </p>

                        {offboardingMode === 'transfer' && (
                          <div className="pt-2 space-y-3 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                            <div>
                              <label className={labelClass}>اختر العضو المستلم للملكية *</label>
                              <select
                                value={recipientUid}
                                onChange={(e) => setRecipientUid(e.target.value)}
                                className={inputClass}
                              >
                                {eligibleTransferRecipients.map((candidate) => (
                                  <option key={candidate.uid} value={candidate.uid}>
                                    {candidate.fullName} — {USER_ROLE_LABELS[candidate.role]}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-700 dark:text-slate-300">
                              <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={transferScopes.cases}
                                  onChange={(e) =>
                                    setTransferScopes((prev) => ({ ...prev, cases: e.target.checked }))
                                  }
                                />
                                القضايا ({offboardingInventory.counts.cases})
                              </label>
                              <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={transferScopes.documents}
                                  onChange={(e) =>
                                    setTransferScopes((prev) => ({
                                      ...prev,
                                      documents: e.target.checked,
                                    }))
                                  }
                                />
                                المستندات والملفات ({offboardingInventory.counts.documents})
                              </label>
                              <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={transferScopes.parties}
                                  onChange={(e) =>
                                    setTransferScopes((prev) => ({ ...prev, parties: e.target.checked }))
                                  }
                                />
                                الموكلون والوكالات والخصوم (
                                {offboardingInventory.counts.clients +
                                  offboardingInventory.counts.poas +
                                  offboardingInventory.counts.opponents}
                                )
                              </label>
                              <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={transferScopes.caseRecords}
                                  onChange={(e) =>
                                    setTransferScopes((prev) => ({
                                      ...prev,
                                      caseRecords: e.target.checked,
                                    }))
                                  }
                                />
                                الجلسات والإجراءات والأحكام (
                                {offboardingInventory.counts.hearings +
                                  offboardingInventory.counts.procedures +
                                  offboardingInventory.counts.judgments +
                                  offboardingInventory.counts.caseNotes}
                                )
                              </label>
                              <label className="flex items-center gap-2 cursor-pointer sm:col-span-2">
                                <input
                                  type="checkbox"
                                  checked={transferScopes.tasksAndFinances}
                                  onChange={(e) =>
                                    setTransferScopes((prev) => ({
                                      ...prev,
                                      tasksAndFinances: e.target.checked,
                                    }))
                                  }
                                />
                                المهام والقيود المالية (
                                {offboardingInventory.counts.tasks +
                                  offboardingInventory.counts.financialEntries}
                                )
                              </label>
                            </div>
                          </div>
                        )}
                      </div>
                    </label>
                  </div>

                  {/* Option B: Delete User + Exclusive Data */}
                  <div
                    className={`p-3.5 rounded-xl border transition-all ${
                      offboardingMode === 'delete_data'
                        ? 'border-red-500 bg-red-50/70 dark:bg-red-950/25'
                        : 'border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15'
                    }`}
                  >
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="radio"
                        name="offboardingMode"
                        checked={offboardingMode === 'delete_data'}
                        onChange={() => setOffboardingMode('delete_data')}
                        className="mt-1"
                      />
                      <div className="flex-1 space-y-1">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-red-700 dark:text-red-300">
                          <Trash2 className="w-3.5 h-3.5" />
                          حذف حساب العضو وجميع بياناته الحصرية نهائياً (عدم الحاجة إليها)
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                          يحذف القضايا المعيّنة له، ومستنداته، ومرفقاته المحلية، ومهامه، وجلساته نهائياً. أما السجلات المشتركة المرتبطة بقضايا محامين آخرين في المكتب فتُحفظ تلقائياً ولا تتأثر.
                        </p>
                        {offboardingMode === 'delete_data' &&
                          offboardingInventory.counts.sharedClientsPreserved +
                            offboardingInventory.counts.sharedOpponentsPreserved +
                            offboardingInventory.counts.sharedPoasPreserved +
                            offboardingInventory.counts.casesCreatedOnly >
                            0 && (
                            <div className="mt-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                              ملاحظة حماية: سيتم الاحتفاظ بـ{' '}
                              {offboardingInventory.counts.casesCreatedOnly} قضايا مسندة لمحامين آخرين و
                              {offboardingInventory.counts.sharedClientsPreserved +
                                offboardingInventory.counts.sharedOpponentsPreserved +
                                offboardingInventory.counts.sharedPoasPreserved}{' '}
                              موكلين/وكالات/خصوم مشتركة دون حذف.
                            </div>
                          )}
                      </div>
                    </label>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
                  <button
                    type="button"
                    onClick={() => setDeletingUser(null)}
                    disabled={busy || backupDownloading}
                    className="px-4 py-2 text-xs font-medium rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteUser()}
                    disabled={busy || backupDownloading}
                    className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg text-white cursor-pointer disabled:opacity-50 ${
                      offboardingMode === 'transfer'
                        ? 'clay-btn-primary'
                        : 'bg-red-600 hover:bg-red-700'
                    }`}
                  >
                    {offboardingMode === 'transfer' ? (
                      <>
                        <ArrowRightLeft className="w-3.5 h-3.5" />
                        {busy ? 'جارٍ النقل والحذف...' : 'نقل الملكية وحذف الحساب'}
                      </>
                    ) : (
                      <>
                        <Trash2 className="w-3.5 h-3.5" />
                        {busy ? 'جارٍ الحذف النهائي...' : 'حذف الحساب وبياناته نهائياً'}
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmActionModal
        open={Boolean(revokeInviteTarget)}
        onClose={() => !busy && setRevokeInviteTarget(null)}
        onConfirm={() => {
          if (revokeInviteTarget) {
            void handleRevokeInvite(revokeInviteTarget);
          }
        }}
        title="تأكيد إلغاء الدعوة المعلّقة"
        description={
          revokeInviteTarget
            ? `هل أنت متأكد من إلغاء دعوة «${revokeInviteTarget.fullName}» (${revokeInviteTarget.email})؟ لن يتمكن من تسجيل الدخول إلا بعد إرسال دعوة جديدة.`
            : ''
        }
        confirmLabel="نعم، إلغاء الدعوة"
        danger
        busy={busy}
      />
    </div>
  );
};
