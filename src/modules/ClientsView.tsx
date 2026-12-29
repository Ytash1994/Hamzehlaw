import React, { useMemo, useState } from 'react';
import { Plus, Search, ShieldAlert, Trash2, Edit2, Eye, UserCheck, FileSpreadsheet } from 'lucide-react';
import type {
  Client,
  ClientStatus,
  ClientType,
  ModuleNavigationOptions,
  OfficeDataBundle,
  Opponent,
  UserProfile,
} from '../types/legal';
import {
  CLIENT_STATUS_LABELS,
  CLIENT_TYPE_LABELS,
  formatJod,
  JORDAN_CITIES,
  normalizeArabic,
} from '../lib/jordanCatalog';
import {
  checkConflictOfInterest,
  cleanText,
  computeNextSequentialCode,
  formatUserFriendlyError,
  logAudit,
  makeSafeId,
  saveEntity,
  softDeleteEntity,
  type ConflictMatch,
} from '../lib/firestoreService';
import { computeUnifiedFinancialTotals } from '../lib/exportUtils';
import { canCreateClient, canEditClient, canSoftDelete, canViewFinancials } from '../lib/permissions';
import { ClientStatementModal } from '../components/ClientStatementModal';
import { FileAutofillPanel } from '../components/FileAutofillPanel';
import { parseClientOrOpponentAutofill } from '../lib/localDocParser';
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

import type { OfficeDataSlice } from '../lib/firestoreService';

interface ClientsViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
  onRefresh: (slices?: readonly OfficeDataSlice[]) => Promise<void>;
  onOpenCase: (caseId: string) => void;
  navIntent?: ModuleNavigationOptions | null;
  navIntentNonce?: number;
}

export const ClientsView: React.FC<ClientsViewProps> = ({
  user,
  data,
  onRefresh,
  onOpenCase,
  navIntent,
  navIntentNonce = 0,
}) => {
  const [tab, setTab] = useState<'clients' | 'opponents' | 'conflict'>('clients');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('all');

  // Client Modal State
  const [clientModalOpen, setClientModalOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [fullName, setFullName] = useState('');
  const [clientType, setClientType] = useState<ClientType>('individual');
  const [nationalOrCommercialId, setNationalOrCommercialId] = useState('');
  const [phone, setPhone] = useState('');
  const [secondaryPhone, setSecondaryPhone] = useState('');
  const [email, setEmail] = useState('');
  const [city, setCity] = useState('عمّان');
  const [address, setAddress] = useState('');
  const [representativeName, setRepresentativeName] = useState('');
  const [notes, setNotes] = useState('');
  const [status, setStatus] = useState<ClientStatus>('active');
  const [saving, setSaving] = useState(false);
  const [formConflicts, setFormConflicts] = useState<ConflictMatch[]>([]);
  const [clientFormError, setClientFormError] = useState<string | null>(null);
  const [oppFormError, setOppFormError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  // Opponent Modal State
  const [oppModalOpen, setOppModalOpen] = useState(false);
  const [editingOpponent, setEditingOpponent] = useState<Opponent | null>(null);
  const [oppName, setOppName] = useState('');
  const [oppType, setOppType] = useState<ClientType>('individual');
  const [oppNatId, setOppNatId] = useState('');
  const [oppPhone, setOppPhone] = useState('');
  const [oppLawyer, setOppLawyer] = useState('');
  const [oppLawyerPhone, setOppLawyerPhone] = useState('');

  // Profile Drawer, Account Statement & Delete Confirm
  const [selectedClient, setSelectedClient] = useState<Client | null>(null);
  const [statementClient, setStatementClient] = useState<Client | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Client | null>(null);
  const [deleteOpponentTarget, setDeleteOpponentTarget] = useState<Opponent | null>(null);

  // Standalone Conflict Check Tool
  const [conflictQueryName, setConflictQueryName] = useState('');
  const [conflictQueryId, setConflictQueryId] = useState('');
  const [conflictResults, setConflictResults] = useState<ConflictMatch[] | null>(null);
  const [conflictError, setConflictError] = useState<string | null>(null);

  const activeClients = useMemo(
    () =>
      data.clients
        .filter((c) => !c.isDeleted)
        .filter((c) => (typeFilter === 'all' ? true : c.clientType === typeFilter))
        .filter((c) => {
          if (!search.trim()) return true;
          const q = normalizeArabic(search);
          return (
            normalizeArabic(c.fullName).includes(q) ||
            (c.nationalOrCommercialId ?? '').includes(search.trim()) ||
            (c.phone ?? '').includes(search.trim()) ||
            c.clientCode.toLowerCase().includes(search.trim().toLowerCase())
          );
        }),
    [data.clients, search, typeFilter]
  );

  const activeOpponents = useMemo(
    () =>
      data.opponents
        .filter((o) => !o.isDeleted)
        .filter((o) => {
          if (!search.trim()) return true;
          const q = normalizeArabic(search);
          return (
            normalizeArabic(o.fullName).includes(q) ||
            (o.nationalOrCommercialId ?? '').includes(search.trim())
          );
        }),
    [data.opponents, search]
  );

  const clientsPagination = usePagination(activeClients, 20, `${search}|${typeFilter}`);
  const opponentsPagination = usePagination(activeOpponents, 20, search);

  const openNewClientModal = () => {
    setEditingClient(null);
    setFullName('');
    setClientType('individual');
    setNationalOrCommercialId('');
    setPhone('');
    setSecondaryPhone('');
    setEmail('');
    setCity('عمّان');
    setAddress('');
    setRepresentativeName('');
    setNotes('');
    setStatus('active');
    setFormConflicts([]);
    setClientFormError(null);
    setClientModalOpen(true);
  };

  const openNewClientRef = React.useRef(openNewClientModal);
  openNewClientRef.current = openNewClientModal;
  const lastHandledNonceRef = React.useRef(0);

  React.useEffect(() => {
    if (!navIntentNonce || !navIntent || navIntentNonce === lastHandledNonceRef.current) return;
    lastHandledNonceRef.current = navIntentNonce;
    if (navIntent.clientsTab) {
      if (user.role === 'accountant' && navIntent.clientsTab !== 'clients') {
        setTab('clients');
      } else {
        setTab(navIntent.clientsTab);
      }
    }
    if (navIntent.openCreate && canCreateClient(user)) {
      openNewClientRef.current();
    }
  }, [navIntentNonce, navIntent, user]);

  const openEditClientModal = (c: Client) => {
    setEditingClient(c);
    setFullName(c.fullName);
    setClientType(c.clientType);
    setNationalOrCommercialId(c.nationalOrCommercialId ?? '');
    setPhone(c.phone ?? '');
    setSecondaryPhone(c.secondaryPhone ?? '');
    setEmail(c.email ?? '');
    setCity(c.city ?? 'عمّان');
    setAddress(c.address ?? '');
    setRepresentativeName(c.representativeName ?? '');
    setNotes(c.notes ?? '');
    setStatus(c.status);
    setFormConflicts([]);
    setClientFormError(null);
    setClientModalOpen(true);
  };

  const runLiveConflictPreview = (nameVal: string, idVal: string) => {
    const matches = checkConflictOfInterest(
      nameVal,
      idVal,
      data.clients.filter((c) => c.id !== editingClient?.id),
      data.opponents
    );
    setFormConflicts(matches);
  };

  const handleSaveClient = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedFullName =
      fullName.trim() ||
      (nationalOrCommercialId.trim() ? `موكل (${nationalOrCommercialId.trim()})` : '') ||
      (phone.trim() ? `موكل (${phone.trim()})` : '');
    if (!resolvedFullName) {
      setClientFormError('يُرجى إدخال الاسم أو الرقم الوطني أو رقم الهاتف على الأقل للموكل.');
      return;
    }
    setSaving(true);
    setClientFormError(null);
    try {
      const isNew = !editingClient;
      const id = editingClient?.id ?? makeSafeId('cl');
      const clientCode =
        editingClient?.clientCode ??
        computeNextSequentialCode(
          'CL',
          data.clients.map((c) => c.clientCode),
          3
        );

      await saveEntity(
        user,
        'clients',
        id,
        {
          clientCode,
          clientType,
          fullName: cleanText(resolvedFullName, 160),
          nationalOrCommercialId: cleanText(nationalOrCommercialId, 60),
          phone: cleanText(phone, 40),
          secondaryPhone: cleanText(secondaryPhone, 40),
          email: cleanText(email, 160),
          city: cleanText(city, 80),
          address: cleanText(address, 300),
          representativeName: cleanText(representativeName, 120),
          notes: cleanText(notes, 2000),
          status,
          isDeleted: editingClient?.isDeleted ?? false,
          createdBy: editingClient?.createdBy ?? user.uid,
        },
        isNew,
        isNew ? `إضافة موكل جديد: ${resolvedFullName}` : `تحديث بيانات الموكل: ${resolvedFullName}`
      );
      setClientModalOpen(false);
      await onRefresh(['clients']);
    } catch (err) {
      setClientFormError(formatUserFriendlyError(err, 'تعذّر حفظ بيانات الموكل. يرجى المحاولة مجدداً.'));
    } finally {
      setSaving(false);
    }
  };

  const openNewOpponentModal = () => {
    setEditingOpponent(null);
    setOppName('');
    setOppType('individual');
    setOppNatId('');
    setOppPhone('');
    setOppLawyer('');
    setOppLawyerPhone('');
    setOppFormError(null);
    setOppModalOpen(true);
  };

  const openEditOpponentModal = (o: Opponent) => {
    setEditingOpponent(o);
    setOppName(o.fullName);
    setOppType(o.opponentType);
    setOppNatId(o.nationalOrCommercialId ?? '');
    setOppPhone(o.phone ?? '');
    setOppLawyer(o.opposingLawyerName ?? '');
    setOppLawyerPhone(o.opposingLawyerPhone ?? '');
    setOppFormError(null);
    setOppModalOpen(true);
  };

  const handleSaveOpponent = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedOppName =
      oppName.trim() ||
      (oppNatId.trim() ? `خصم (${oppNatId.trim()})` : '') ||
      (oppPhone.trim() ? `خصم (${oppPhone.trim()})` : '');
    if (!resolvedOppName) {
      setOppFormError('يُرجى إدخال اسم الخصم أو الرقم الوطني أو رقم الهاتف على الأقل.');
      return;
    }
    setSaving(true);
    setOppFormError(null);
    try {
      const isNew = !editingOpponent;
      const id = editingOpponent?.id ?? makeSafeId('opp');
      await saveEntity(
        user,
        'opponents',
        id,
        {
          fullName: cleanText(resolvedOppName, 160),
          opponentType: oppType,
          nationalOrCommercialId: cleanText(oppNatId, 60),
          phone: cleanText(oppPhone, 40),
          opposingLawyerName: cleanText(oppLawyer, 160),
          opposingLawyerPhone: cleanText(oppLawyerPhone, 40),
          ...(isNew && (user.role === 'associate_lawyer' || user.scope === 'assigned_only')
            ? { assignedLawyerIds: [user.uid] }
            : {}),
          isDeleted: editingOpponent?.isDeleted ?? false,
          createdBy: editingOpponent?.createdBy ?? user.uid,
        },
        isNew,
        isNew ? `تسجيل خصم جديد: ${resolvedOppName}` : `تحديث بيانات الخصم: ${resolvedOppName}`
      );
      setOppModalOpen(false);
      setEditingOpponent(null);
      await onRefresh(['opponents']);
    } catch (err) {
      setOppFormError(formatUserFriendlyError(err, 'تعذّر حفظ بيانات الخصم. يرجى المحاولة مجدداً.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteOpponent = async () => {
    if (!deleteOpponentTarget) return;
    setSaving(true);
    setPageError(null);
    try {
      await softDeleteEntity(user, 'opponents', deleteOpponentTarget.id, deleteOpponentTarget.fullName);
      setDeleteOpponentTarget(null);
      await onRefresh(['opponents']);
    } catch (err) {
      setDeleteOpponentTarget(null);
      setPageError(formatUserFriendlyError(err, 'تعذّر نقل الخصم إلى سلة المحذوفات.'));
    } finally {
      setSaving(false);
    }
  };

  const handleRunConflictCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    const normName = normalizeArabic(conflictQueryName);
    const normId = conflictQueryId.trim();
    if (normName.length < 3 && normId.length < 4) {
      setConflictError('يُرجى إدخال اسم لا يقل عن 3 أحرف أو رقم وطني/تجاري لا يقل عن 4 خانات لإجراء الفحص.');
      setConflictResults(null);
      return;
    }
    setConflictError(null);
    const matches = checkConflictOfInterest(conflictQueryName, conflictQueryId, data.clients, data.opponents);
    setConflictResults(matches);
    try {
      await logAudit(
        user,
        'conflict_check',
        'clients',
        'conflict_engine',
        `فحص تضارب مصالح للاسم "${conflictQueryName}" — النتيجة: ${matches.length} تطابق`
      );
    } catch {
      // Non-fatal: conflict check result is already displayed to the lawyer
    }
  };

  const handleDeleteClient = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    setPageError(null);
    try {
      await softDeleteEntity(user, 'clients', deleteTarget.id, deleteTarget.fullName);
      setDeleteTarget(null);
      await onRefresh(['clients']);
    } catch (err) {
      setDeleteTarget(null);
      setPageError(formatUserFriendlyError(err, 'تعذّر نقل الموكل إلى سلة المحذوفات.'));
    } finally {
      setSaving(false);
    }
  };

  const clientDetailsStats = useMemo(() => {
    if (!selectedClient) return null;
    const cases = data.cases.filter(
      (c) => !c.isDeleted && (c.clientId === selectedClient.id || (c.additionalClientIds ?? []).includes(selectedClient.id))
    );
    const poas = data.poas.filter((p) => !p.isDeleted && p.clientId === selectedClient.id);
    const totals = computeUnifiedFinancialTotals(data.financialEntries, data.cases, selectedClient.id);
    return {
      cases,
      poas,
      agreed: totals.agreed,
      paid: totals.netCollected,
      expenses: totals.reimbursableExpenses,
      balance: totals.outstanding,
    };
  }, [selectedClient, data]);

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-900 rounded-lg border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 w-fit">
          <button
            type="button"
            onClick={() => setTab('clients')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              tab === 'clients' ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            الموكلون ({data.clients.filter((c) => !c.isDeleted).length})
          </button>
          {user.role !== 'accountant' && (
            <button
              type="button"
              onClick={() => setTab('opponents')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                tab === 'opponents' ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              سجل الخصوم ({data.opponents.filter((o) => !o.isDeleted).length})
            </button>
          )}
          {user.role !== 'accountant' && (
            <button
              type="button"
              onClick={() => setTab('conflict')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                tab === 'conflict' ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              فحص تضارب المصالح
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {tab === 'clients' && canCreateClient(user) && (
            <button
              type="button"
              onClick={openNewClientModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium clay-btn-primary rounded-xl cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              إضافة موكل
            </button>
          )}
          {tab === 'opponents' && user.role !== 'accountant' && (
            <button
              type="button"
              onClick={openNewOpponentModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium clay-btn-primary rounded-xl cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              تسجيل خصم
            </button>
          )}
        </div>
      </div>

      {pageError && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{pageError}</span>
          <button
            type="button"
            onClick={() => setPageError(null)}
            className="underline cursor-pointer shrink-0"
          >
            إغلاق
          </button>
        </div>
      )}

      {/* Search & Filters */}
      {tab !== 'conflict' && (
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tab === 'clients' ? 'بحث بالاسم، الرقم الوطني، الهاتف، أو الرمز...' : 'بحث باسم الخصم أو الرقم الوطني...'}
              className={`${inputClass} pr-9`}
            />
          </div>
          {tab === 'clients' && (
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className={`${inputClass} sm:w-48`}
            >
              <option value="all">جميع أنواع الموكلين</option>
              <option value="individual">أفراد</option>
              <option value="company">شركات ومؤسسات</option>
              <option value="government">جهات رسمية</option>
            </select>
          )}
        </div>
      )}

      {/* Clients Table */}
      {tab === 'clients' && (
        activeClients.length === 0 ? (
          <EmptyState
            title="لا يوجد موكلون مطابقون"
            description="أضف بيانات الموكلين (أفراداً أو شركات) لربطهم تلقائياً بالقضايا والوكالات وكشوف الأتعاب."
            actionLabel={canCreateClient(user) ? 'إضافة أول موكل' : undefined}
            onAction={canCreateClient(user) ? openNewClientModal : undefined}
          />
        ) : (
          <div className="clay-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 bg-[#EFE4D8]/65 dark:bg-[#1A161C]/75 text-xs text-[#574843] dark:text-[#C7B8B0]">
                    <th className="py-3 px-4 font-medium">الرمز</th>
                    <th className="py-3 px-4 font-medium">اسم الموكل</th>
                    <th className="py-3 px-4 font-medium">التصنيف</th>
                    <th className="py-3 px-4 font-medium">الرقم الوطني / التجاري</th>
                    <th className="py-3 px-4 font-medium">الهاتف</th>
                    <th className="py-3 px-4 font-medium">المدينة</th>
                    <th className="py-3 px-4 font-medium">الحالة</th>
                    <th className="py-3 px-4 font-medium">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10 text-sm">
                  {clientsPagination.pageItems.map((c) => (
                    <tr key={c.id} className="hover:bg-[#EFE4D8]/50 dark:hover:bg-[#2F2731]/50">
                      <td className="py-3 px-4 font-mono text-xs text-[#574843] dark:text-[#C7B8B0]">{c.clientCode}</td>
                      <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">{c.fullName}</td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">{CLIENT_TYPE_LABELS[c.clientType]}</td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                        {c.nationalOrCommercialId || '—'}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-700 dark:text-slate-200">{c.phone || '—'}</td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">{c.city || '—'}</td>
                      <td className="py-3 px-4">
                        <StatusLabel
                          tone={c.status === 'active' ? 'success' : c.status === 'archived' ? 'neutral' : 'warning'}
                          text={CLIENT_STATUS_LABELS[c.status]}
                        />
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedClient(c)}
                            className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            title="ملف الموكل"
                            aria-label="عرض ملف الموكل"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {canEditClient(user) && (
                            <button
                              type="button"
                              onClick={() => openEditClientModal(c)}
                              className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              title="تعديل"
                              aria-label="تعديل بيانات الموكل"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                          )}
                          {canSoftDelete(user) && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(c)}
                              className="p-1.5 rounded-md text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                              title="نقل إلى سلة المحذوفات"
                              aria-label="نقل الموكل إلى سلة المحذوفات"
                            >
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
              page={clientsPagination.page}
              totalPages={clientsPagination.totalPages}
              totalItems={clientsPagination.totalItems}
              pageSize={clientsPagination.pageSize}
              onPageChange={clientsPagination.setPage}
            />
          </div>
        )
      )}

      {/* Opponents Table */}
      {tab === 'opponents' && (
        activeOpponents.length === 0 ? (
          <EmptyState
            title="سجل الخصوم فارغ"
            description="يُستخدم سجل الخصوم لربط القضايا بالطرف المقابل وإجراء فحص تضارب المصالح التلقائي قبل قبول أي موكل جديد."
            actionLabel={user.role !== 'accountant' ? 'تسجيل أول خصم' : undefined}
            onAction={user.role !== 'accountant' ? openNewOpponentModal : undefined}
          />
        ) : (
          <div className="clay-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 bg-[#EFE4D8]/65 dark:bg-[#1A161C]/75 text-xs text-[#574843] dark:text-[#C7B8B0]">
                    <th className="py-3 px-4 font-medium">اسم الخصم</th>
                    <th className="py-3 px-4 font-medium">التصنيف</th>
                    <th className="py-3 px-4 font-medium">الرقم الوطني / التجاري</th>
                    <th className="py-3 px-4 font-medium">محامي الخصم</th>
                    <th className="py-3 px-4 font-medium">هاتف محامي الخصم</th>
                    <th className="py-3 px-4 font-medium">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10 text-sm">
                  {opponentsPagination.pageItems.map((o) => (
                    <tr key={o.id} className="hover:bg-[#EFE4D8]/50 dark:hover:bg-[#2F2731]/50">
                      <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">{o.fullName}</td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">{CLIENT_TYPE_LABELS[o.opponentType]}</td>
                      <td className="py-3 px-4 font-mono text-xs">{o.nationalOrCommercialId || '—'}</td>
                      <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-200">{o.opposingLawyerName || '—'}</td>
                      <td className="py-3 px-4 font-mono text-xs">{o.opposingLawyerPhone || '—'}</td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5">
                          {canEditClient(user) && (
                            <button
                              type="button"
                              onClick={() => openEditOpponentModal(o)}
                              className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              title="تعديل بيانات الخصم"
                              aria-label="تعديل بيانات الخصم"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                          )}
                          {canSoftDelete(user) && (
                            <button
                              type="button"
                              onClick={() => setDeleteOpponentTarget(o)}
                              className="p-1.5 rounded-md text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                              title="نقل إلى سلة المحذوفات"
                              aria-label="نقل الخصم إلى سلة المحذوفات"
                            >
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
              page={opponentsPagination.page}
              totalPages={opponentsPagination.totalPages}
              totalItems={opponentsPagination.totalItems}
              pageSize={opponentsPagination.pageSize}
              onPageChange={opponentsPagination.setPage}
            />
          </div>
        )
      )}

      {/* Conflict of Interest Engine */}
      {tab === 'conflict' && (
        <div className="clay-card p-6 space-y-5 max-w-2xl">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">محرك فحص تضارب المصالح (Conflict Check)</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
              قبل قبول أي توكيل جديد، افحص الاسم أو الرقم الوطني/التجاري للتأكد من عدم وجوده كخصم في قضية حالية أو سابقة لدى مكتب المحامي حمزه الشرعة. يتم توثيق كل عملية فحص تلقائياً في سجل التدقيق.
            </p>
          </div>

          <form onSubmit={handleRunConflictCheck} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>الاسم الكامل أو اسم الشركة *</label>
              <input
                type="text"
                required
                maxLength={160}
                value={conflictQueryName}
                onChange={(e) => setConflictQueryName(e.target.value)}
                placeholder="مثال: شركة الأفق للتجارة"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>الرقم الوطني أو الرقم التجاري (اختياري)</label>
              <input
                type="text"
                maxLength={60}
                value={conflictQueryId}
                onChange={(e) => setConflictQueryId(e.target.value)}
                placeholder="10 خانات أو رقم المنشأة"
                className={`${inputClass} font-mono`}
              />
            </div>
            {conflictError && (
              <div className="sm:col-span-2 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">
                {conflictError}
              </div>
            )}
            <div className="sm:col-span-2">
              <button
                type="submit"
                className="px-5 py-2 text-xs font-medium clay-btn-primary rounded-xl cursor-pointer"
              >
                إجراء الفحص وتوثيقه
              </button>
            </div>
          </form>

          {conflictResults !== null && (
            <div className="pt-4 border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
              {conflictResults.length === 0 ? (
                <div className="p-4 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 flex items-center gap-3 text-xs text-emerald-800 dark:text-emerald-300">
                  <UserCheck className="w-5 h-5 shrink-0" />
                  <span>لم يتم العثور على أي تضارب مصالح مسجّل في سجلات الموكلين أو الخصوم بالمكتب.</span>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 flex items-center gap-2.5 text-xs font-semibold text-red-700 dark:text-red-300">
                    <ShieldAlert className="w-5 h-5 shrink-0" />
                    <span>تنبيه تضارب محتمل: تم العثور على {conflictResults.length} تطابق في سجلات المكتب!</span>
                  </div>
                  {conflictResults.map((m) => (
                    <div
                      key={`${m.source}-${m.id}`}
                      className="p-3.5 rounded-lg border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 flex items-center justify-between text-xs"
                    >
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-white">{m.name}</div>
                        <div className="text-slate-500 mt-0.5">{m.reason}</div>
                      </div>
                      <StatusLabel
                        tone={m.source === 'opponent' ? 'danger' : 'warning'}
                        text={m.source === 'opponent' ? 'خصم مسجّل' : 'موكل مسجّل'}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Client Add/Edit Modal */}
      <Modal
        open={clientModalOpen}
        onClose={() => setClientModalOpen(false)}
        closeDisabled={saving}
        title={editingClient ? 'تعديل بيانات الموكل' : 'إضافة موكل جديد'}
        subtitle="يتم فحص تضارب المصالح تلقائياً أثناء الإدخال"
      >
        <form onSubmit={handleSaveClient} className="space-y-4">
          {clientFormError && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {clientFormError}
            </div>
          )}
          {formConflicts.length > 0 && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4" /> تنبيه تضارب مصالح محتمل:
              </div>
              {formConflicts.map((m) => (
                <div key={`${m.source}-${m.id}`}>• {m.name} — {m.reason}</div>
              ))}
            </div>
          )}

          <FileAutofillPanel
            hint="اقرأ صورة الهوية أو السجل التجاري أو العقد (PDF أو صور) لتعبئة بيانات الموكل تلقائياً."
            parseText={(text) => parseClientOrOpponentAutofill({ text, mode: 'client' })}
            onApply={(approved) => {
              const nextName = typeof approved.fullName === 'string' ? approved.fullName : fullName;
              const nextId =
                typeof approved.nationalOrCommercialId === 'string'
                  ? approved.nationalOrCommercialId
                  : nationalOrCommercialId;
              if (typeof approved.clientType === 'string') setClientType(approved.clientType as ClientType);
              if (typeof approved.fullName === 'string') setFullName(approved.fullName);
              if (typeof approved.nationalOrCommercialId === 'string') {
                setNationalOrCommercialId(approved.nationalOrCommercialId);
              }
              if (typeof approved.phone === 'string') setPhone(approved.phone);
              if (typeof approved.email === 'string') setEmail(approved.email);
              if (typeof approved.city === 'string') setCity(approved.city);
              if (typeof approved.address === 'string') setAddress(approved.address);
              if (typeof approved.fullName === 'string' || typeof approved.nationalOrCommercialId === 'string') {
                runLiveConflictPreview(nextName, nextId);
              }
            }}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className={labelClass}>الاسم الكامل / اسم الشركة</label>
              <input
                type="text"
                maxLength={160}
                value={fullName}
                onChange={(e) => {
                  setFullName(e.target.value);
                  runLiveConflictPreview(e.target.value, nationalOrCommercialId);
                }}
                placeholder="الاسم الرباعي أو اسم الشركة"
                className={inputClass}
              />
            </div>

            <div>
              <label className={labelClass}>الرقم الوطني / الرقم الوطني للمنشأة</label>
              <input
                type="text"
                maxLength={60}
                value={nationalOrCommercialId}
                onChange={(e) => {
                  setNationalOrCommercialId(e.target.value);
                  runLiveConflictPreview(fullName, e.target.value);
                }}
                placeholder="اختياري"
                className={`${inputClass} font-mono`}
              />
            </div>

            <div>
              <label className={labelClass}>رقم الهاتف الرئيسي</label>
              <input
                type="text"
                maxLength={40}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="079XXXXXXX (اختياري)"
                className={`${inputClass} font-mono`}
              />
            </div>

            <div>
              <label className={labelClass}>نوع الموكل</label>
              <select value={clientType} onChange={(e) => setClientType(e.target.value as ClientType)} className={inputClass}>
                <option value="individual">فرد</option>
                <option value="company">شركة / مؤسسة</option>
                <option value="government">جهة رسمية</option>
              </select>
            </div>

            <div>
              <label className={labelClass}>هاتف إضافي</label>
              <input
                type="text"
                maxLength={40}
                value={secondaryPhone}
                onChange={(e) => setSecondaryPhone(e.target.value)}
                className={`${inputClass} font-mono`}
              />
            </div>

            <div>
              <label className={labelClass}>البريد الإلكتروني (اختياري)</label>
              <input type="email" maxLength={160} value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
            </div>

            <div>
              <label className={labelClass}>المدينة / المحافظة</label>
              <select value={city} onChange={(e) => setCity(e.target.value)} className={inputClass}>
                {JORDAN_CITIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            {clientType !== 'individual' && (
              <div className="sm:col-span-2">
                <label className={labelClass}>المفوض بالتوقيع / جهة الاتصال</label>
                <input
                  type="text"
                  maxLength={120}
                  value={representativeName}
                  onChange={(e) => setRepresentativeName(e.target.value)}
                  className={inputClass}
                />
              </div>
            )}

            <div className="sm:col-span-2">
              <label className={labelClass}>العنوان التفصيلي</label>
              <input type="text" maxLength={300} value={address} onChange={(e) => setAddress(e.target.value)} className={inputClass} />
            </div>

            <div>
              <label className={labelClass}>حالة الموكل</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as ClientStatus)} className={inputClass}>
                <option value="active">نشط</option>
                <option value="inactive">غير نشط</option>
                <option value="archived">مؤرشف</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className={labelClass}>ملاحظات إدارية</label>
              <textarea rows={3} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} className={inputClass} />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setClientModalOpen(false)}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium rounded-lg clay-btn-primary cursor-pointer disabled:opacity-50"
            >
              {saving ? 'جارٍ الحفظ...' : editingClient ? 'حفظ التعديلات' : 'حفظ الموكل'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Opponent Modal */}
      <Modal
        open={oppModalOpen}
        onClose={() => setOppModalOpen(false)}
        closeDisabled={saving}
        title={editingOpponent ? 'تعديل بيانات الخصم' : 'تسجيل خصم جديد'}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveOpponent} className="space-y-4">
          {oppFormError && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {oppFormError}
            </div>
          )}
          <FileAutofillPanel
            hint="اقرأ لائحة أو تبليغ أو هوية الخصم (PDF أو صور) لتعبئة بيانات الخصم ومحاميه تلقائياً."
            parseText={(text) => parseClientOrOpponentAutofill({ text, mode: 'opponent' })}
            onApply={(approved) => {
              if (typeof approved.fullName === 'string') setOppName(approved.fullName);
              if (typeof approved.clientType === 'string') setOppType(approved.clientType as ClientType);
              if (typeof approved.nationalOrCommercialId === 'string') setOppNatId(approved.nationalOrCommercialId);
              if (typeof approved.phone === 'string') setOppPhone(approved.phone);
              if (typeof approved.lawyerName === 'string') setOppLawyer(approved.lawyerName);
            }}
          />
          <div>
            <label className={labelClass}>اسم الخصم</label>
            <input type="text" maxLength={160} value={oppName} onChange={(e) => setOppName(e.target.value)} placeholder="الاسم الكامل أو اسم الجهة" className={inputClass} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>الرقم الوطني / التجاري</label>
              <input type="text" maxLength={60} value={oppNatId} onChange={(e) => setOppNatId(e.target.value)} placeholder="اختياري" className={`${inputClass} font-mono`} />
            </div>
            <div>
              <label className={labelClass}>هاتف الخصم</label>
              <input type="text" maxLength={40} value={oppPhone} onChange={(e) => setOppPhone(e.target.value)} placeholder="079XXXXXXX (اختياري)" className={`${inputClass} font-mono`} />
            </div>
            <div>
              <label className={labelClass}>التصنيف</label>
              <select value={oppType} onChange={(e) => setOppType(e.target.value as ClientType)} className={inputClass}>
                <option value="individual">فرد</option>
                <option value="company">شركة / مؤسسة</option>
                <option value="government">جهة رسمية</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>اسم محامي الخصم</label>
              <input type="text" maxLength={160} value={oppLawyer} onChange={(e) => setOppLawyer(e.target.value)} className={inputClass} />
            </div>
            <div className="sm:col-span-2">
              <label className={labelClass}>هاتف محامي الخصم</label>
              <input type="text" maxLength={40} value={oppLawyerPhone} onChange={(e) => setOppLawyerPhone(e.target.value)} className={`${inputClass} font-mono`} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setOppModalOpen(false)} className="px-4 py-2 text-xs rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer">
              إلغاء
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium clay-btn-primary rounded-lg cursor-pointer disabled:opacity-50">
              {saving ? 'جارٍ الحفظ...' : editingOpponent ? 'حفظ التعديلات' : 'حفظ الخصم'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Client Profile Detail Modal */}
      <Modal
        open={Boolean(selectedClient)}
        onClose={() => setSelectedClient(null)}
        title={selectedClient?.fullName || 'ملف الموكل'}
        subtitle={selectedClient ? `${selectedClient.clientCode} · ${CLIENT_TYPE_LABELS[selectedClient.clientType]}` : ''}
      >
        {selectedClient && clientDetailsStats && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs bg-[#EFE4D8]/65 dark:bg-[#1A161C] p-4 rounded-lg border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
              <div>
                <div className="text-slate-500">الهاتف</div>
                <div className="font-mono font-semibold mt-0.5">{selectedClient.phone || '—'}</div>
              </div>
              <div>
                <div className="text-slate-500">الرقم الوطني / التجاري</div>
                <div className="font-mono font-semibold mt-0.5">{selectedClient.nationalOrCommercialId || '—'}</div>
              </div>
              <div>
                <div className="text-slate-500">المدينة</div>
                <div className="font-semibold mt-0.5">{selectedClient.city || '—'}</div>
              </div>
              <div>
                <div className="text-slate-500">عدد القضايا</div>
                <div className="font-mono font-semibold mt-0.5">{clientDetailsStats.cases.length}</div>
              </div>
              <div>
                <div className="text-slate-500">عدد الوكالات</div>
                <div className="font-mono font-semibold mt-0.5">{clientDetailsStats.poas.length}</div>
              </div>
              {canViewFinancials(user) && (
                <div>
                  <div className="text-slate-500">الرصيد المتبقي</div>
                  <div className="font-mono font-semibold mt-0.5 text-[#9E4735] dark:text-[#DF8671]">
                    {formatJod(clientDetailsStats.balance)}
                  </div>
                </div>
              )}
            </div>

            {canViewFinancials(user) && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedClient;
                    setSelectedClient(null);
                    setStatementClient(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium clay-btn-primary rounded-xl cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  إصدار كشف حساب الموكل الرسمي
                </button>
              </div>
            )}

            <div>
              <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2">القضايا المرتبطة</h4>
              {clientDetailsStats.cases.length === 0 ? (
                <p className="text-xs text-slate-500">لا توجد قضايا مسجلة لهذا الموكل بعد.</p>
              ) : (
                <div className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10 border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 rounded-lg">
                  {clientDetailsStats.cases.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setSelectedClient(null);
                        onOpenCase(c.id);
                      }}
                      className="w-full px-3.5 py-2.5 text-right hover:bg-[#EFE4D8]/65 dark:hover:bg-[#2F2731]/60 flex items-center justify-between text-xs cursor-pointer"
                    >
                      <span className="font-semibold text-slate-900 dark:text-white">{c.title}</span>
                      <span className="font-mono text-slate-500">{c.caseNumber} · {c.courtName}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      <ClientStatementModal
        client={statementClient}
        data={data}
        onClose={() => setStatementClient(null)}
      />

      <ConfirmActionModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteClient}
        title="نقل الموكل إلى سلة المحذوفات"
        description={`سيتم نقل الموكل «${deleteTarget?.fullName}» إلى سلة المحذوفات (حذف ناعم قابل للاستعادة خلال 30 يوماً بصلاحية المالك).`}
        confirmLabel="نقل إلى سلة المحذوفات"
        danger
        busy={saving}
      />

      <ConfirmActionModal
        open={Boolean(deleteOpponentTarget)}
        onClose={() => setDeleteOpponentTarget(null)}
        onConfirm={handleDeleteOpponent}
        title="نقل الخصم إلى سلة المحذوفات"
        description={`سيتم نقل الخصم «${deleteOpponentTarget?.fullName}» إلى سلة المحذوفات بصلاحية قابلة للاستعادة.`}
        confirmLabel="نقل إلى سلة المحذوفات"
        danger
        busy={saving}
      />
    </div>
  );
};
