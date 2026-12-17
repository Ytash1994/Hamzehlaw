import React, { useMemo, useState } from 'react';
import { deleteDoc, deleteField, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Plus, UserCheck, Shield, Trash2, Edit2, AlertCircle, Lock } from 'lucide-react';
import type {
  AccessScope,
  OfficeDataBundle,
  UserInvite,
  UserProfile,
  UserRole,
} from '../types/legal';
import { db } from '../lib/firebase';
import { cleanText, formatUserFriendlyError, logAudit } from '../lib/firestoreService';
import { USER_ROLE_LABELS } from '../lib/jordanCatalog';
import {
  canAssignRoleAndPermissions,
  canInviteTeamMembers,
  canManagePendingInvite,
  canManageTeamMember,
  getAssignableRolesForActor,
  getDefaultPermissionsForRole,
} from '../lib/permissions';
import { inputClass, labelClass, Modal, StatusLabel } from '../components/UiPrimitives';

interface UsersViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
  onRefresh: () => Promise<void>;
}

const MAX_OFFICE_USERS = 5;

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

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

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

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">المستخدمون والصلاحيات</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            نظام موحد للرتب والصلاحيات في مكتب المحامي حمزه الشرعة (من 1 إلى 5 مستخدمين). يتولى Admin إدارة جميع الرتب، ويتولى المحامي الأول إدارة الرتب الأدنى منه فقط.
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
                        {canEditThisMember ? (
                          <button
                            type="button"
                            onClick={() => openEditUser(u)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            title="تعديل الرتبة والصلاحيات"
                            aria-label={`تعديل صلاحيات ${u.fullName}`}
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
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
                    onClick={() => void handleRevokeInvite(inv)}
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
    </div>
  );
};
