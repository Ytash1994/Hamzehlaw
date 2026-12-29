import React, { useMemo, useState } from 'react';
import { Plus, Trash2, Edit2, AlertCircle } from 'lucide-react';
import type {
  ModuleNavigationOptions,
  OfficeDataBundle,
  PoaStatus,
  PoaType,
  PowerOfAttorney,
  UserProfile,
} from '../types/legal';
import { formatIsoDate, POA_STATUS_LABELS, POA_TYPE_LABELS, todayIso } from '../lib/jordanCatalog';
import { useCalendarMode } from '../hooks/useCalendarMode';
import {
  cleanText,
  formatUserFriendlyError,
  makeSafeId,
  saveEntity,
  softDeleteEntity,
  type OfficeDataSlice,
} from '../lib/firestoreService';
import { canCreateClient, canManagePoas, canSoftDelete } from '../lib/permissions';
import { ConfirmActionModal, EmptyState, inputClass, labelClass, Modal, StatusLabel } from '../components/UiPrimitives';
import { FileAutofillPanel } from '../components/FileAutofillPanel';
import { QuickAddClientModal } from '../components/QuickAddPartyModals';
import { parsePoaAutofill } from '../lib/localDocParser';

interface PoaViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
  onRefresh: (slices?: readonly OfficeDataSlice[]) => Promise<void>;
  navIntent?: ModuleNavigationOptions | null;
  navIntentNonce?: number;
}

export const PoaView: React.FC<PoaViewProps> = ({
  user,
  data,
  onRefresh,
  navIntent,
  navIntentNonce = 0,
}) => {
  const [calendarMode] = useCalendarMode();
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [quickClientOpen, setQuickClientOpen] = useState(false);
  const [editing, setEditing] = useState<PowerOfAttorney | null>(null);
  const [poaNumber, setPoaNumber] = useState('');
  const [poaType, setPoaType] = useState<PoaType>('special_case');
  const [clientId, setClientId] = useState('');
  const [notaryOffice, setNotaryOffice] = useState('كاتب عدل عمان');
  const [issueDate, setIssueDate] = useState(todayIso());
  const [expiryDate, setExpiryDate] = useState('');
  const [status, setStatus] = useState<PoaStatus>('active');
  const [scopeSummary, setScopeSummary] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<PowerOfAttorney | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const canCreateOrEdit = canManagePoas(user);
  const activeClients = useMemo(() => data.clients.filter((c) => !c.isDeleted), [data.clients]);
  const poas = useMemo(() => {
    const today = todayIso();
    return data.poas
      .filter((p) => !p.isDeleted)
      .filter((p) => {
        if (statusFilter === 'all') return true;
        if (statusFilter === 'expired') {
          return p.status === 'expired' || (p.status === 'active' && Boolean(p.expiryDate) && p.expiryDate! < today);
        }
        return p.status === statusFilter;
      });
  }, [data.poas, statusFilter]);

  const openNew = () => {
    setFormError(null);
    setActionError(null);
    setEditing(null);
    setPoaNumber('');
    setPoaType('special_case');
    setClientId(activeClients[0]?.id ?? '');
    setNotaryOffice('كاتب عدل عمان');
    setIssueDate(todayIso());
    setExpiryDate('');
    setStatus('active');
    setScopeSummary('');
    setModalOpen(true);
  };

  const openNewRef = React.useRef(openNew);
  openNewRef.current = openNew;
  const lastHandledNonceRef = React.useRef(0);

  React.useEffect(() => {
    if (!navIntentNonce || !navIntent || navIntentNonce === lastHandledNonceRef.current) return;
    lastHandledNonceRef.current = navIntentNonce;
    if (navIntent.poasStatus !== undefined) {
      setStatusFilter(navIntent.poasStatus);
    }
    if (navIntent.openCreate && canCreateOrEdit) {
      openNewRef.current();
    }
  }, [navIntentNonce, navIntent, canCreateOrEdit]);

  const openEdit = (p: PowerOfAttorney) => {
    setFormError(null);
    setActionError(null);
    setEditing(p);
    setPoaNumber(p.poaNumber);
    setPoaType(p.poaType);
    setClientId(p.clientId);
    setNotaryOffice(p.notaryOffice);
    setIssueDate(p.issueDate);
    setExpiryDate(p.expiryDate ?? '');
    setStatus(p.status);
    setScopeSummary(p.scopeSummary ?? '');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const client = activeClients.find((c) => c.id === clientId);
    if (!poaNumber.trim() || !client || !notaryOffice.trim() || !issueDate) {
      setFormError('يُرجى إدخال رقم الوكالة والموكل ودائرة كاتب العدل وتاريخ الإصدار بشكل صحيح.');
      return;
    }
    if (expiryDate && expiryDate < issueDate) {
      setFormError('تاريخ انتهاء الوكالة لا يمكن أن يكون قبل تاريخ إصدارها.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const isNew = !editing;
      const id = editing?.id ?? makeSafeId('poa');
      await saveEntity(
        user,
        'power_of_attorneys',
        id,
        {
          poaNumber: cleanText(poaNumber, 60),
          poaType,
          clientId: client.id,
          clientNameSnapshot: cleanText(client.fullName, 160),
          notaryOffice: cleanText(notaryOffice, 160),
          issueDate,
          expiryDate: cleanText(expiryDate, 32),
          status,
          scopeSummary: cleanText(scopeSummary, 1000),
          linkedCaseIds: editing?.linkedCaseIds ?? [],
          isDeleted: false,
          createdBy: editing?.createdBy ?? user.uid,
        },
        isNew,
        isNew ? `تسجيل وكالة رقم ${poaNumber} للموكل ${client.fullName}` : `تحديث الوكالة رقم ${poaNumber}`
      );
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFormError(formatUserFriendlyError(err, 'تعذّر حفظ بيانات الوكالة. يُرجى المحاولة مجدداً.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {actionError && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {actionError}
          </span>
          <button type="button" onClick={() => setActionError(null)} className="underline cursor-pointer shrink-0">
            إغلاق
          </button>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className={`${inputClass} sm:w-52`}
          aria-label="تصفية الوكالات حسب الحالة"
        >
          <option value="all">جميع حالات الوكالات</option>
          <option value="active">سارية</option>
          <option value="expired">منتهية الصلاحية</option>
          <option value="revoked">ملغاة / معزولة</option>
        </select>

        {canCreateOrEdit && (
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium clay-btn-primary rounded-xl cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            تسجيل وكالة جديدة
          </button>
        )}
      </div>

      {poas.length === 0 ? (
        <EmptyState
          title="لا توجد وكالات مسجّلة"
          description="وثّق الوكالات العامة والخاصة الصادرة عن كاتب العدل لربطها مباشرة بملفات القضايا ومتابعة سريانها."
          actionLabel={canCreateOrEdit && activeClients.length > 0 ? 'تسجيل أول وكالة' : undefined}
          onAction={canCreateOrEdit && activeClients.length > 0 ? openNew : undefined}
        />
      ) : (
        <div className="clay-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 bg-[#EFE4D8]/65 dark:bg-[#1A161C]/75 text-xs text-[#574843] dark:text-[#C7B8B0]">
                  <th className="py-3 px-4 font-medium">رقم الوكالة</th>
                  <th className="py-3 px-4 font-medium">الموكل</th>
                  <th className="py-3 px-4 font-medium">النوع</th>
                  <th className="py-3 px-4 font-medium">كاتب العدل</th>
                  <th className="py-3 px-4 font-medium">تاريخ الإصدار</th>
                  <th className="py-3 px-4 font-medium">تاريخ الانتهاء</th>
                  <th className="py-3 px-4 font-medium">الحالة</th>
                  <th className="py-3 px-4 font-medium">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10 text-sm">
                {poas.map((p) => {
                  const expiredSoon = Boolean(p.expiryDate && p.expiryDate < todayIso() && p.status === 'active');
                  return (
                    <tr key={p.id} className="hover:bg-[#EFE4D8]/50 dark:hover:bg-[#2F2731]/50">
                      <td className="py-3 px-4 font-mono text-xs font-semibold">{p.poaNumber}</td>
                      <td className="py-3 px-4 font-medium text-slate-900 dark:text-white">{p.clientNameSnapshot}</td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">{POA_TYPE_LABELS[p.poaType]}</td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">{p.notaryOffice}</td>
                      <td className="py-3 px-4 text-xs tabular-nums">{formatIsoDate(p.issueDate, calendarMode)}</td>
                      <td className="py-3 px-4 text-xs tabular-nums">{p.expiryDate ? formatIsoDate(p.expiryDate, calendarMode) : 'غير محدد'}</td>
                      <td className="py-3 px-4">
                        <StatusLabel
                          tone={expiredSoon || p.status === 'revoked' ? 'danger' : p.status === 'expired' ? 'warning' : 'success'}
                          text={expiredSoon ? 'منتهية التاريخ' : POA_STATUS_LABELS[p.status]}
                        />
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5">
                          {canCreateOrEdit && (
                            <button
                              type="button"
                              onClick={() => openEdit(p)}
                              className="p-1.5 rounded-md text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              title="تعديل"
                              aria-label={`تعديل الوكالة رقم ${p.poaNumber}`}
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                          )}
                          {canSoftDelete(user) && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(p)}
                              className="p-1.5 rounded-md text-red-600 hover:bg-red-50 cursor-pointer"
                              title="حذف ناعم"
                              aria-label={`نقل الوكالة رقم ${p.poaNumber} إلى سلة المحذوفات`}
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
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setQuickClientOpen(false);
        }}
        closeDisabled={saving || quickClientOpen}
        title={editing ? 'تعديل الوكالة' : 'تسجيل وكالة قانونية جديدة'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {formError}
            </div>
          )}
          <FileAutofillPanel
            hint="اقرأ صورة أو PDF الوكالة العدلية لتعبئة رقم الوكالة والنوع والموكل ودائرة كاتب العدل والتواريخ تلقائياً."
            parseText={(text) => parsePoaAutofill({ text, clients: activeClients })}
            onApply={(approved) => {
              if (typeof approved.poaNumber === 'string') setPoaNumber(approved.poaNumber);
              if (typeof approved.poaType === 'string') setPoaType(approved.poaType as PoaType);
              if (typeof approved.clientId === 'string') setClientId(approved.clientId);
              if (typeof approved.notaryOffice === 'string') setNotaryOffice(approved.notaryOffice);
              if (typeof approved.issueDate === 'string') setIssueDate(approved.issueDate);
              if (typeof approved.expiryDate === 'string') setExpiryDate(approved.expiryDate);
              if (typeof approved.scopeSummary === 'string') setScopeSummary(approved.scopeSummary);
            }}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>رقم الوكالة *</label>
              <input type="text" required maxLength={60} value={poaNumber} onChange={(e) => setPoaNumber(e.target.value)} className={`${inputClass} font-mono`} />
            </div>
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="block text-xs font-semibold text-[#4E3F3B] dark:text-[#DFD1C8]">الموكل *</label>
                {canCreateClient(user) && (
                  <button
                    type="button"
                    onClick={() => setQuickClientOpen(true)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#9E4735] dark:text-[#E5937F] hover:underline cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    موكل جديد
                  </button>
                )}
              </div>
              <select
                required
                value={clientId}
                onChange={(e) => {
                  if (e.target.value === '__quick_add_client__') {
                    setQuickClientOpen(true);
                    return;
                  }
                  setClientId(e.target.value);
                }}
                className={inputClass}
              >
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
              <label className={labelClass}>نوع الوكالة</label>
              <select value={poaType} onChange={(e) => setPoaType(e.target.value as PoaType)} className={inputClass}>
                <option value="special_case">وكالة خاصة بقضية</option>
                <option value="general">وكالة عامة</option>
                <option value="private_transaction">وكالة خاصة بمعاملة</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>دائرة كاتب العدل *</label>
              <input type="text" required maxLength={160} value={notaryOffice} onChange={(e) => setNotaryOffice(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>تاريخ الإصدار *</label>
              <input type="date" required value={issueDate} onChange={(e) => setIssueDate(e.target.value)} className={`${inputClass} font-mono`} />
            </div>
            <div>
              <label className={labelClass}>تاريخ الانتهاء (إن وجد)</label>
              <input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} className={`${inputClass} font-mono`} />
            </div>
            <div>
              <label className={labelClass}>الحالة</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as PoaStatus)} className={inputClass}>
                <option value="active">سارية</option>
                <option value="expired">منتهية الصلاحية</option>
                <option value="revoked">ملغاة / معزولة</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className={labelClass}>نطاق الصلاحيات والملخص</label>
              <textarea rows={3} maxLength={1000} value={scopeSummary} onChange={(e) => setScopeSummary(e.target.value)} className={inputClass} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button type="button" onClick={() => setModalOpen(false)} disabled={saving} className="px-4 py-2 text-xs rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer">
              إلغاء
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium clay-btn-primary rounded-lg cursor-pointer disabled:opacity-50">
              {saving ? 'جارٍ الحفظ...' : 'حفظ الوكالة'}
            </button>
          </div>
        </form>
      </Modal>

      <QuickAddClientModal
        open={modalOpen && quickClientOpen}
        onClose={() => setQuickClientOpen(false)}
        user={user}
        clients={data.clients}
        opponents={data.opponents}
        onCreated={async (newClientId) => {
          await onRefresh(['clients']);
          setClientId(newClientId);
        }}
      />

      <ConfirmActionModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          setSaving(true);
          setActionError(null);
          try {
            await softDeleteEntity(user, 'power_of_attorneys', deleteTarget.id, `وكالة ${deleteTarget.poaNumber}`);
            setDeleteTarget(null);
            await onRefresh();
          } catch (err) {
            setDeleteTarget(null);
            setActionError(formatUserFriendlyError(err, 'تعذّر نقل الوكالة إلى سلة المحذوفات.'));
          } finally {
            setSaving(false);
          }
        }}
        title="نقل الوكالة إلى سلة المحذوفات"
        description={`هل تريد نقل الوكالة رقم ${deleteTarget?.poaNumber} إلى سلة المحذوفات؟`}
        confirmLabel="نقل للسلة"
        danger
        busy={saving}
      />
    </div>
  );
};
