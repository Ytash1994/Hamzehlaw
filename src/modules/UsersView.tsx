import React, { useMemo, useState } from 'react';
import { deleteDoc, deleteField, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Plus, UserCheck, Shield, Trash2, Edit2, AlertCircle } from 'lucide-react';
import type {
  AccessScope,
  OfficeDataBundle,
  ProfessionalRank,
  UserInvite,
  UserProfile,
  UserRole,
} from '../types/legal';
import { db } from '../lib/firebase';
import { cleanText, formatUserFriendlyError, logAudit } from '../lib/firestoreService';
import {
  PROFESSIONAL_RANK_LABELS,
  PROFESSIONAL_RANK_OPTIONS,
  USER_ROLE_LABELS,
} from '../lib/jordanCatalog';
import { canManageUsers } from '../lib/permissions';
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
    admin: 'مدير الصيانة والنظام (Admin): إدارة الفريق، التدقيق، الإعدادات، الحذف النهائي، النسخ الاحتياطي',
  },
  {
    role: 'senior_lawyer',
    cases: 'قضايا المكتب (عدا السرية للـ Admin)',
    documents: 'عادي ومقيّد',
    finances: 'اطلاع على الملخصات',
    ai: 'جميع المهام الثماني',
    admin: 'حذف ناعم فقط (+ صلاحية النسخ الاحتياطي اختيارياً لمالك المكتب)',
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

export const UsersView: React.FC<UsersViewProps> = ({ user, data, onRefresh }) => {
  const isOwner = canManageUsers(user);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [invEmail, setInvEmail] = useState('');
  const [invName, setInvName] = useState('');
  const [invRole, setInvRole] = useState<UserRole>('associate_lawyer');
  const [invRank, setInvRank] = useState<ProfessionalRank | ''>('');
  const [invScope, setInvScope] = useState<AccessScope>('assigned_only');
  const [invCanManageBackups, setInvCanManageBackups] = useState(false);

  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('associate_lawyer');
  const [editRank, setEditRank] = useState<ProfessionalRank | ''>('');
  const [editScope, setEditScope] = useState<AccessScope>('assigned_only');
  const [editActive, setEditActive] = useState(true);
  const [editCanExport, setEditCanExport] = useState(false);
  const [editCanUseAi, setEditCanUseAi] = useState(true);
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

    setBusy(true);
    try {
      const scope: AccessScope =
        invRole === 'associate_lawyer' ? 'assigned_only' : invScope;
      const allowBackup = invRole === 'senior_lawyer' && scope === 'all_office' && invCanManageBackups;
      await setDoc(doc(db, 'user_invites', normalizedEmail), {
        email: cleanText(normalizedEmail, 160),
        fullName: cleanText(invName, 120),
        role: invRole,
        ...(invRank ? { professionalRank: invRank } : {}),
        scope,
        isActive: true,
        ...(allowBackup ? { canManageBackups: true } : {}),
        invitedBy: user.uid,
        createdAt: serverTimestamp(),
      });
      const rankNote = invRank ? ` — الرتبة المهنية: ${PROFESSIONAL_RANK_LABELS[invRank]}` : '';
      const backupNote = allowBackup ? ' — مع صلاحية النسخ الاحتياطي' : '';
      await logAudit(
        user,
        'permission_change',
        'user_invites',
        normalizedEmail,
        `دعوة عضو جديد (${invName}) بدور ${USER_ROLE_LABELS[invRole]}${rankNote}${backupNote}`
      );
      setInviteOpen(false);
      setInvEmail('');
      setInvName('');
      setInvRank('');
      setInvCanManageBackups(false);
      await onRefresh();
    } catch (err) {
      setErrorMsg(formatUserFriendlyError(err, 'تعذّر حفظ الدعوة. يُرجى المحاولة مجدداً.'));
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeInvite = async (invite: UserInvite) => {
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
    setEditError(null);
    setEditingUser(u);
    setEditFullName(u.fullName);
    setEditRole(u.role);
    setEditRank(u.professionalRank ?? '');
    setEditScope(u.scope);
    setEditActive(u.isActive);
    setEditCanExport(Boolean(u.canExport));
    setEditCanUseAi(u.canUseAi !== false);
    setEditCanManageBackups(u.role === 'owner' ? true : Boolean(u.canManageBackups));
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setBusy(true);
    setEditError(null);
    try {
      const effectiveRole = editingUser.uid === user.uid ? 'owner' : editRole;
      const effectiveScope: AccessScope =
        effectiveRole === 'owner'
          ? 'all_office'
          : effectiveRole === 'associate_lawyer'
            ? 'assigned_only'
            : editScope;
      const effectiveCanManageBackups =
        effectiveRole === 'owner' ||
        (effectiveRole === 'senior_lawyer' && effectiveScope === 'all_office' && editCanManageBackups);
      const nextFullName = cleanText(editFullName.trim() || editingUser.fullName, 120);
      await updateDoc(doc(db, 'users', editingUser.uid), {
        fullName: nextFullName,
        role: effectiveRole,
        professionalRank: editRank ? editRank : deleteField(),
        scope: effectiveScope,
        isActive: editingUser.uid === user.uid ? true : editActive,
        canExport: editCanExport,
        canUseAi: effectiveRole === 'accountant' ? false : editCanUseAi,
        canViewFinancials: ['owner', 'senior_lawyer', 'accountant'].includes(effectiveRole) && effectiveScope === 'all_office',
        canManageBackups: effectiveCanManageBackups,
        updatedAt: serverTimestamp(),
      });
      const rankSummary = editRank ? ` — الرتبة المهنية: ${PROFESSIONAL_RANK_LABELS[editRank]}` : '';
      const backupSummary = effectiveCanManageBackups ? ' — نسخ احتياطي' : '';
      await logAudit(
        user,
        'permission_change',
        'users',
        editingUser.uid,
        `تعديل صلاحيات ${nextFullName} إلى دور ${USER_ROLE_LABELS[effectiveRole]}${rankSummary}${backupSummary} (${editActive ? 'فعّال' : 'معطّل'})`
      );
      setEditingUser(null);
      await onRefresh();
    } catch (err) {
      setEditError(formatUserFriendlyError(err, 'تعذّر حفظ تعديلات الصلاحيات. يُرجى المحاولة مجدداً.'));
    } finally {
      setBusy(false);
    }
  };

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
            إدارة فريق مكتب المحامي حمزه الشرعة (من 1 إلى 5 مستخدمين) عبر قائمة الدعوات المعتمدة (Allowlist).
          </p>
        </div>
        {isOwner && (
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setInviteOpen(true);
            }}
            disabled={totalSeatsUsed >= MAX_OFFICE_USERS}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#1E3A5F] text-white hover:bg-[#162C49] cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            دعوة عضو جديد ({totalSeatsUsed}/{MAX_OFFICE_USERS})
          </button>
        )}
      </div>

      {/* Team Members */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-[#1E3A5F] dark:text-sky-400" />
            أعضاء المكتب المسجّلون ({data.users.length})
          </h2>
          <span className="text-xs text-slate-500 tabular-nums">
            المقاعد المستخدمة: {totalSeatsUsed} من {MAX_OFFICE_USERS}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
              <tr>
                <th className="py-3 px-4 font-medium">الاسم والبريد الإلكتروني</th>
                <th className="py-3 px-4 font-medium">الدور الأمني</th>
                <th className="py-3 px-4 font-medium">الرتبة المهنية</th>
                <th className="py-3 px-4 font-medium">نطاق القضايا</th>
                <th className="py-3 px-4 font-medium">المساعد الذكي</th>
                <th className="py-3 px-4 font-medium">الحالة</th>
                {isOwner && <th className="py-3 px-4 font-medium">إدارة</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.users.map((u) => (
                <tr key={u.uid}>
                  <td className="py-3 px-4">
                    <div className="font-semibold text-slate-900 dark:text-white">{u.fullName}</div>
                    <div className="text-xs text-slate-500 font-mono">{u.email}</div>
                  </td>
                  <td className="py-3 px-4 text-xs font-medium text-slate-700 dark:text-slate-300">
                    <div>{USER_ROLE_LABELS[u.role]}</div>
                    {(u.role === 'owner' || (u.role === 'senior_lawyer' && u.scope === 'all_office' && u.canManageBackups)) && (
                      <div className="mt-1">
                        <StatusLabel tone="info" text="صلاحية النسخ الاحتياطي" />
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300">
                    {u.professionalRank ? PROFESSIONAL_RANK_LABELS[u.professionalRank] : '—'}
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
                  {isOwner && (
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => openEditUser(u)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        title="تعديل الصلاحيات"
                        aria-label={`تعديل صلاحيات ${u.fullName}`}
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pending Invites (Owner only) */}
      {isOwner && pendingInvites.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              الدعوات المعلّقة بانتظار تسجيل الدخول ({pendingInvites.length})
            </h2>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {pendingInvites.map((inv) => (
              <div key={inv.id} className="px-5 py-3 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">{inv.fullName}</div>
                  <div className="text-xs text-slate-500 font-mono">
                    {inv.email} • {USER_ROLE_LABELS[inv.role]}
                    {inv.professionalRank ? ` • ${PROFESSIONAL_RANK_LABELS[inv.professionalRank]}` : ''}
                    {inv.canManageBackups ? ' • نسخ احتياطي' : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRevokeInvite(inv)}
                  disabled={busy}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  إلغاء الدعوة
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* RBAC Matrix Reference */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
          <Shield className="w-4 h-4 text-[#1E3A5F] dark:text-sky-400" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            مصفوفة الصلاحيات المطبّقة في قواعد Firestore Security Rules
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="py-2.5 px-4 font-medium">الدور</th>
                <th className="py-2.5 px-4 font-medium">القضايا</th>
                <th className="py-2.5 px-4 font-medium">المستندات</th>
                <th className="py-2.5 px-4 font-medium">المالية</th>
                <th className="py-2.5 px-4 font-medium">الذكاء الاصطناعي</th>
                <th className="py-2.5 px-4 font-medium">الحوكمة والإدارة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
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

      {/* Professional Ranks Hierarchy Reference (Organizational Only) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            التدرّج المهني للرتب داخل المكتب (تصنيف تنظيمي مستقل عن الأدوار الأمنية)
          </h2>
        </div>
        <div className="p-5 space-y-3 text-xs text-slate-600 dark:text-slate-300">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {PROFESSIONAL_RANK_OPTIONS.map((rankKey, idx) => (
              <div
                key={rankKey}
                className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
              >
                <div className="text-[11px] text-slate-500">المستوى {idx + 1}</div>
                <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                  {PROFESSIONAL_RANK_LABELS[rankKey]}
                </div>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            الرتبة المهنية تصنيف تنظيمي لبيان التدرّج المهني داخل المكتب فقط، ولا تمنح صلاحيات أمنية إضافية ولا تتجاوز الدور الأمني المعتمد في قواعد Firestore Security Rules.
          </p>
        </div>
      </div>

      {/* Invite Modal */}
      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title="دعوة عضو جديد لفريق المكتب"
        subtitle="بمجرد تسجيل دخول العضو بحساب Google المطابق سيُفعّل حسابه تلقائياً بالصلاحية المحددة"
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
              <label className={labelClass}>الدور الأمني</label>
              <select
                value={invRole}
                onChange={(e) => {
                  const r = e.target.value as UserRole;
                  setInvRole(r);
                  const nextScope: AccessScope = r === 'associate_lawyer' ? 'assigned_only' : 'all_office';
                  setInvScope(nextScope);
                  if (r !== 'senior_lawyer' || nextScope !== 'all_office') {
                    setInvCanManageBackups(false);
                  }
                }}
                className={inputClass}
              >
                <option value="senior_lawyer">{USER_ROLE_LABELS.senior_lawyer}</option>
                <option value="associate_lawyer">{USER_ROLE_LABELS.associate_lawyer}</option>
                <option value="secretary">{USER_ROLE_LABELS.secretary}</option>
                <option value="accountant">{USER_ROLE_LABELS.accountant}</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>نطاق الوصول</label>
              <select
                value={invScope}
                onChange={(e) => {
                  const nextScope = e.target.value as AccessScope;
                  setInvScope(nextScope);
                  if (nextScope !== 'all_office') {
                    setInvCanManageBackups(false);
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
          <div>
            <label className={labelClass}>الرتبة المهنية (تصنيف مهني اختياري مستقل عن الدور الأمني)</label>
            <select
              value={invRank}
              onChange={(e) => setInvRank(e.target.value as ProfessionalRank | '')}
              className={inputClass}
            >
              <option value="">بدون رتبة محددة</option>
              {PROFESSIONAL_RANK_OPTIONS.map((rankKey) => (
                <option key={rankKey} value={rankKey}>
                  {PROFESSIONAL_RANK_LABELS[rankKey]}
                </option>
              ))}
            </select>
          </div>
          {invRole === 'senior_lawyer' && invScope === 'all_office' && (
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={invCanManageBackups}
                onChange={(e) => setInvCanManageBackups(e.target.checked)}
              />
              منح صلاحية النسخ الاحتياطي واستعادة البيانات (مخصّص لمالك المكتب المحامي الأول)
            </label>
          )}
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setInviteOpen(false)}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#1E3A5F] text-white hover:bg-[#162C49] cursor-pointer disabled:opacity-50"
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
        title={`تعديل صلاحيات: ${editingUser?.fullName ?? ''}`}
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
                <label className={labelClass}>الدور الأمني</label>
                <select
                  value={editRole}
                  onChange={(e) => {
                    const nextRole = e.target.value as UserRole;
                    setEditRole(nextRole);
                    if (nextRole === 'associate_lawyer') {
                      setEditScope('assigned_only');
                      setEditCanManageBackups(false);
                    } else if (nextRole === 'owner') {
                      setEditScope('all_office');
                      setEditCanManageBackups(true);
                    } else if (nextRole !== 'senior_lawyer') {
                      setEditCanManageBackups(false);
                    }
                  }}
                  disabled={editingUser.uid === user.uid}
                  className={inputClass}
                >
                  {(Object.keys(USER_ROLE_LABELS) as UserRole[]).map((r) => (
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

            <div>
              <label className={labelClass}>الرتبة المهنية (تصنيف مهني اختياري مستقل عن الدور الأمني)</label>
              <select
                value={editRank}
                onChange={(e) => setEditRank(e.target.value as ProfessionalRank | '')}
                className={inputClass}
              >
                <option value="">بدون رتبة محددة</option>
                {PROFESSIONAL_RANK_OPTIONS.map((rankKey) => (
                  <option key={rankKey} value={rankKey}>
                    {PROFESSIONAL_RANK_LABELS[rankKey]}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2.5 pt-2">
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
                  checked={editCanUseAi}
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
              {(editRole === 'owner' || (editRole === 'senior_lawyer' && editScope === 'all_office')) && (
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
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#1E3A5F] text-white hover:bg-[#162C49] cursor-pointer disabled:opacity-50"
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
