import React, { useMemo, useState } from 'react';
import { deleteField } from 'firebase/firestore';
import { Plus, Printer, Trash2, Edit2, Banknote, Search, FileSpreadsheet, MessageCircle } from 'lucide-react';
import type {
  Client,
  FinancialEntry,
  FinancialEntryType,
  ModuleNavigationOptions,
  OfficeDataBundle,
  PaymentMethod,
  UserProfile,
} from '../types/legal';
import {
  FINANCIAL_TYPE_LABELS,
  formatIsoDate,
  formatJod,
  normalizeArabic,
  PAYMENT_METHOD_LABELS,
  todayIso,
} from '../lib/jordanCatalog';
import { useCalendarMode } from '../hooks/useCalendarMode';
import {
  addTimelineEvent,
  cleanText,
  formatUserFriendlyError,
  makeSafeId,
  saveEntity,
  softDeleteEntity,
} from '../lib/firestoreService';
import { computeUnifiedFinancialTotals, triggerIsolatedPrint } from '../lib/exportUtils';
import { buildWhatsappReminderUrl } from '../lib/calendarAndWhatsapp';
import { canAddCourtExpense, canManageFinances } from '../lib/permissions';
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
import { ClientStatementModal } from '../components/ClientStatementModal';
import { FileAutofillPanel } from '../components/FileAutofillPanel';
import { parseFinanceAutofill } from '../lib/localDocParser';

interface FinancesViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
  onRefresh: () => Promise<void>;
  onOpenCase: (caseId: string) => void;
  navIntent?: ModuleNavigationOptions | null;
  navIntentNonce?: number;
}

export const FinancesView: React.FC<FinancesViewProps> = ({
  user,
  data,
  onRefresh,
  onOpenCase,
  navIntent,
  navIntentNonce = 0,
}) => {
  const [calendarMode] = useCalendarMode();
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [clientFilter, setClientFilter] = useState<string>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<FinancialEntry | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FinancialEntry | null>(null);
  const [receiptEntry, setReceiptEntry] = useState<FinancialEntry | null>(null);
  const [statementClient, setStatementClient] = useState<Client | null>(null);

  // Form
  const [entryType, setEntryType] = useState<FinancialEntryType>(
    user.role === 'secretary' ? 'court_expense' : 'fee_payment'
  );
  const [caseId, setCaseId] = useState('');
  const [clientId, setClientId] = useState('');
  const [amountJod, setAmountJod] = useState('');
  const [entryDate, setEntryDate] = useState(todayIso());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [receiptNumber, setReceiptNumber] = useState('');
  const [description, setDescription] = useState('');
  const [isReimbursableByClient, setIsReimbursableByClient] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const canFullFinance = canManageFinances(user);
  const canCreateAny = canAddCourtExpense(user);
  const isOwner = user.role === 'owner';

  const activeCases = useMemo(() => data.cases.filter((c) => !c.isDeleted), [data.cases]);
  const activeClients = useMemo(() => data.clients.filter((c) => !c.isDeleted), [data.clients]);

  const entries = useMemo(() => {
    const q = normalizeArabic(search);
    return data.financialEntries
      .filter((f) => !f.isDeleted)
      .filter((f) => (typeFilter === 'all' ? true : f.entryType === typeFilter))
      .filter((f) => (clientFilter === 'all' ? true : f.clientId === clientFilter))
      .filter((f) => {
        if (!q) return true;
        return normalizeArabic(
          `${f.description} ${f.clientNameSnapshot ?? ''} ${f.caseNumberSnapshot ?? ''} ${f.receiptNumber ?? ''}`
        ).includes(q);
      })
      .sort((a, b) => b.entryDate.localeCompare(a.entryDate));
  }, [data.financialEntries, search, typeFilter, clientFilter]);

  const entriesPagination = usePagination(
    entries,
    20,
    `${search}|${typeFilter}|${clientFilter}`
  );

  const summary = useMemo(
    () =>
      computeUnifiedFinancialTotals(
        data.financialEntries,
        data.cases,
        clientFilter === 'all' ? undefined : clientFilter
      ),
    [data.financialEntries, data.cases, clientFilter]
  );

  const selectedFilterClient = useMemo(
    () => (clientFilter === 'all' ? null : activeClients.find((c) => c.id === clientFilter) ?? null),
    [activeClients, clientFilter]
  );

  const [showCollectionPanel, setShowCollectionPanel] = useState(false);

  const outstandingClients = useMemo(() => {
    if (!canFullFinance) return [];
    return activeClients
      .map((client) => {
        const totals = computeUnifiedFinancialTotals(data.financialEntries, data.cases, client.id);
        return { client, totals };
      })
      .filter((item) => item.totals.outstanding > 0.005)
      .sort((a, b) => b.totals.outstanding - a.totals.outstanding);
  }, [canFullFinance, activeClients, data.financialEntries, data.cases]);

  const openNew = () => {
    setEditing(null);
    setEntryType(user.role === 'secretary' ? 'court_expense' : 'fee_payment');
    setCaseId('');
    setClientId('');
    setAmountJod('');
    setEntryDate(todayIso());
    setPaymentMethod('cash');
    setReceiptNumber('');
    setDescription('');
    setIsReimbursableByClient(user.role === 'secretary');
    setFormError(null);
    setModalOpen(true);
  };

  const openNewRef = React.useRef(openNew);
  openNewRef.current = openNew;
  const lastHandledNonceRef = React.useRef(0);

  React.useEffect(() => {
    if (!navIntentNonce || !navIntent || navIntentNonce === lastHandledNonceRef.current) return;
    lastHandledNonceRef.current = navIntentNonce;
    if (navIntent.financesType !== undefined) {
      setTypeFilter(navIntent.financesType);
    }
    if (navIntent.openCreate && canCreateAny) {
      openNewRef.current();
    }
  }, [navIntentNonce, navIntent, canCreateAny]);

  const openEdit = (entry: FinancialEntry) => {
    setEditing(entry);
    setEntryType(entry.entryType);
    setCaseId(entry.caseId ?? '');
    setClientId(entry.clientId ?? '');
    setAmountJod(String(entry.amountJod));
    setEntryDate(entry.entryDate);
    setPaymentMethod(entry.paymentMethod);
    setReceiptNumber(entry.receiptNumber ?? '');
    setDescription(entry.description);
    setIsReimbursableByClient(entry.isReimbursableByClient);
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = Number(amountJod);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0 || numericAmount > 100000000) {
      setFormError('يُرجى إدخال مبلغ صحيح أكبر من صفر وحتى 100,000,000 دينار أردني.');
      return;
    }
    if (!entryDate || !description.trim()) {
      setFormError('يُرجى إدخال تاريخ القيد والبيان بشكل واضح.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const isEdit = Boolean(editing);
      const clearOrOmit = () => (isEdit ? deleteField() : undefined);
      const id = editing ? editing.id : makeSafeId('fin');
      const linkedCase = activeCases.find((c) => c.id === caseId);
      const linkedClient = activeClients.find((c) => c.id === (clientId || linkedCase?.clientId));
      const safeType: FinancialEntryType =
        user.role === 'secretary' ? 'court_expense' : entryType;
      const clientSnapshot = linkedClient?.fullName || linkedCase?.clientNameSnapshot || '';

      await saveEntity(
        user,
        'financial_entries',
        id,
        {
          entryType: safeType,
          caseId: linkedCase?.id || clearOrOmit(),
          caseNumberSnapshot: linkedCase?.caseNumber || clearOrOmit(),
          clientId: linkedClient?.id || clearOrOmit(),
          clientNameSnapshot: clientSnapshot || clearOrOmit(),
          amountJod: Number(numericAmount.toFixed(3)),
          entryDate,
          paymentMethod,
          receiptNumber: receiptNumber.trim() ? cleanText(receiptNumber, 60) : clearOrOmit(),
          description: cleanText(description, 500),
          isReimbursableByClient,
          isDeleted: false,
          createdBy: editing ? editing.createdBy : user.uid,
        },
        !editing,
        `${editing ? 'تعديل' : 'تسجيل'} قيد مالي (${FINANCIAL_TYPE_LABELS[safeType]}): ${formatJod(numericAmount)}`
      );

      if (!editing && linkedCase) {
        await addTimelineEvent(
          user,
          linkedCase.id,
          linkedCase.assignedLawyerId,
          'financial_entry',
          `${FINANCIAL_TYPE_LABELS[safeType]} بقيمة ${formatJod(numericAmount)} — ${cleanText(description, 120)}`,
          id
        );
      }

      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFormError(formatUserFriendlyError(err, 'تعذّر حفظ القيد المالي. يرجى التحقق من البيانات والمحاولة مجدداً.'));
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    setActionError(null);
    try {
      await softDeleteEntity(
        user,
        'financial_entries',
        deleteTarget.id,
        `${FINANCIAL_TYPE_LABELS[deleteTarget.entryType]} (${formatJod(deleteTarget.amountJod)})`
      );
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      setDeleteTarget(null);
      setActionError(formatUserFriendlyError(err, 'تعذّر نقل القيد المالي إلى سلة المحذوفات.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">الأتعاب والمصاريف (بالدينار الأردني)</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {user.role === 'secretary'
              ? 'نطاق صلاحيتك يشمل تسجيل ومتابعة رسوم ومصاريف المحاكم فقط.'
              : 'متابعة اتفاقيات الأتعاب، الدفعات المقبوضة، رسوم المحاكم، والمصاريف الإدارية بدقة 3 خانات عشرية (فلس).'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {user.role !== 'secretary' && selectedFilterClient && (
            <button
              type="button"
              onClick={() => setStatementClient(selectedFilterClient)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/50 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              كشف حساب الموكل
            </button>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-[#EFE4D8]/65 dark:hover:bg-[#2F2731]/75 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            طباعة الكشف
          </button>
          {canCreateAny && (
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg clay-btn-primary cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {user.role === 'secretary' ? 'تسجيل رسم / مصروف محكمة' : 'قيد مالي جديد'}
            </button>
          )}
        </div>
      </div>

      {/* Print-only Letterhead for Full Financial Ledger */}
      <div className="hidden print:flex items-center justify-between border-b-2 border-slate-300 pb-3 mb-4">
        <div>
          <div className="text-base font-bold text-slate-900">
            {data.settings?.officeName || 'مكتب المحامي حمزه الشرعة'}
          </div>
          <div className="text-xs text-slate-600 mt-0.5">
            كشف الأتعاب والمصاريف (بالدينار الأردني){selectedFilterClient ? ` — الموكل: ${selectedFilterClient.fullName}` : ''}
          </div>
        </div>
        <div className="text-xs text-slate-600 tabular-nums">تاريخ الطباعة: {formatIsoDate(todayIso(), calendarMode)}</div>
      </div>

      {actionError && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2 no-print">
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

      {/* KPI Cards */}
      {user.role !== 'secretary' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="clay-card p-4">
            <div className="text-xs text-[#574843] dark:text-[#C7B8B0]">إجمالي اتفاقيات الأتعاب</div>
            <div className="text-xl font-bold text-slate-900 dark:text-white mt-1.5 tabular-nums">
              {formatJod(summary.agreed)}
            </div>
          </div>
          <div className="clay-card p-4">
            <div className="text-xs text-[#574843] dark:text-[#C7B8B0]">
              {summary.refunds > 0 ? 'صافي المقبوض من الأتعاب' : 'المقبوض من الأتعاب'}
            </div>
            <div className="text-xl font-bold text-emerald-700 dark:text-emerald-400 mt-1.5 tabular-nums">
              {formatJod(summary.netCollected)}
            </div>
            {summary.refunds > 0 && (
              <div className="text-[11px] text-[#574843] dark:text-[#C7B8B0] mt-0.5 tabular-nums">
                الإجمالي {formatJod(summary.collected)} − مسترد {formatJod(summary.refunds)}
              </div>
            )}
          </div>
          <div className="clay-card p-4">
            <div className="text-xs text-[#574843] dark:text-[#C7B8B0]">الرصيد المتبقي للتحصيل</div>
            <div className="text-xl font-bold text-amber-700 dark:text-amber-400 mt-1.5 tabular-nums">
              {formatJod(summary.outstanding)}
            </div>
          </div>
          <div className="clay-card p-4">
            <div className="text-xs text-[#574843] dark:text-[#C7B8B0]">رسوم المحاكم والمصاريف</div>
            <div className="text-xl font-bold text-slate-900 dark:text-white mt-1.5 tabular-nums">
              {formatJod(summary.courtExpenses + summary.officeExpenses)}
            </div>
            <div className="text-[11px] text-[#574843] dark:text-[#C7B8B0] mt-0.5 tabular-nums">
              محاكم: {formatJod(summary.courtExpenses)} • مكتب: {formatJod(summary.officeExpenses)}
            </div>
          </div>
        </div>
      ) : (
        <div className="clay-card p-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Banknote className="w-5 h-5 text-[#9E4735] dark:text-[#DF8671]" />
            <div>
              <div className="text-xs text-[#574843] dark:text-[#C7B8B0]">إجمالي مصاريف ورسوم المحاكم المسجّلة</div>
              <div className="text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                {formatJod(summary.courtExpenses)}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Outstanding Fees Collection Panel (Zero extra DB reads) */}
      {canFullFinance && outstandingClients.length > 0 && (
        <div className="clay-card p-4 space-y-3 no-print">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-amber-900 dark:text-amber-300">
                قائمة الأتعاب المستحقة للتحصيل ({outstandingClients.length} موكل)
              </h2>
              <p className="text-[11px] text-[#574843] dark:text-[#C7B8B0]">
                مرتبة من الأعلى رصيداً مع إمكانية فتح كشف الحساب أو إرسال تذكير ودي عبر واتساب
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCollectionPanel((v) => !v)}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 text-amber-900 dark:text-amber-300 hover:bg-amber-100 cursor-pointer"
            >
              {showCollectionPanel ? 'إخفاء القائمة' : 'عرض قائمة التحصيل'}
            </button>
          </div>

          {showCollectionPanel && (
            <div className="overflow-x-auto border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 rounded-xl">
              <table className="w-full text-right border-collapse text-xs">
                <thead>
                  <tr className="bg-[#EFE4D8]/65 dark:bg-[#1A161C] border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-[#574843] dark:text-[#C7B8B0]">
                    <th className="py-2.5 px-3 font-medium">الموكل</th>
                    <th className="py-2.5 px-3 font-medium">المتفق عليه / المستحق</th>
                    <th className="py-2.5 px-3 font-medium">المحصّل</th>
                    <th className="py-2.5 px-3 font-medium">الرصيد المتبقي</th>
                    <th className="py-2.5 px-3 font-medium">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
                  {outstandingClients.map(({ client, totals }) => {
                    const reminderMsg = [
                      `السلام عليكم ${client.fullName}،`,
                      'نأمل أن تكونوا بخير وعافية.',
                      `نود التذكير بلطف بوجود رصيد أتعاب مستحق بقيمة (${formatJod(totals.outstanding)}) ضمن حسابكم القانوني.`,
                      'يسعدنا تواصلكم لتنسيق الدفع في الوقت المناسب لكم، ولكم جزيل الشكر والتقدير.',
                    ].join('\n');
                    return (
                      <tr key={client.id} className="hover:bg-[#EFE4D8]/40 dark:hover:bg-[#2F2731]/40">
                        <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">
                          {client.fullName}
                          {client.phone && (
                            <div className="text-[11px] font-mono text-[#574843] dark:text-[#C7B8B0]" dir="ltr">
                              {client.phone}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums">
                          {formatJod(totals.agreed + totals.reimbursableExpenses)}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {formatJod(totals.netCollected)}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400">
                          {formatJod(totals.outstanding)}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setStatementClient(client)}
                              className="px-2.5 py-1 text-[11px] font-semibold rounded-md clay-btn-secondary cursor-pointer"
                            >
                              كشف الحساب
                            </button>
                            <a
                              href={buildWhatsappReminderUrl({
                                phone: client.phone,
                                message: reminderMsg,
                              })}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 cursor-pointer"
                            >
                              <MessageCircle className="w-3 h-3" />
                              تذكير ودي (واتساب)
                            </a>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Filters */}
      <div className="clay-card p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 no-print">
        <div className="relative">
          <Search className="w-4 h-4 text-[#574843] dark:text-[#C7B8B0] absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث بالبيان، رقم السند، الموكل، أو القضية..."
            className={`${inputClass} pr-9`}
          />
        </div>
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className={inputClass}>
          <option value="all">جميع أنواع القيود</option>
          {(Object.keys(FINANCIAL_TYPE_LABELS) as FinancialEntryType[])
            .filter((t) => (user.role === 'secretary' ? t === 'court_expense' : true))
            .map((t) => (
              <option key={t} value={t}>
                {FINANCIAL_TYPE_LABELS[t]}
              </option>
            ))}
        </select>
        <select value={clientFilter} onChange={(e) => setClientFilter(e.target.value)} className={inputClass}>
          <option value="all">جميع الموكلين</option>
          {activeClients.map((cl) => (
            <option key={cl.id} value={cl.id}>
              {cl.fullName}
            </option>
          ))}
        </select>
      </div>

      {/* Ledger Table */}
      {entries.length === 0 ? (
        <EmptyState
          title="لا توجد قيود مالية مسجّلة"
          description="ابدأ بتسجيل اتفاقيات الأتعاب والدفعات المقبوضة ورسوم المحاكم لتظهر الكشوفات المالية تلقائياً."
          actionLabel={canCreateAny ? 'إضافة أول قيد مالي' : undefined}
          onAction={canCreateAny ? openNew : undefined}
        />
      ) : (
        <div className="clay-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead className="bg-[#EFE4D8]/65 dark:bg-[#1A161C] border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-xs text-[#574843] dark:text-[#C7B8B0]">
                <tr>
                  <th className="py-3 px-4 font-medium">التاريخ</th>
                  <th className="py-3 px-4 font-medium">نوع القيد</th>
                  <th className="py-3 px-4 font-medium">الموكل / القضية</th>
                  <th className="py-3 px-4 font-medium">البيان</th>
                  <th className="py-3 px-4 font-medium">طريقة الدفع / السند</th>
                  <th className="py-3 px-4 font-medium">المبلغ (د.أ)</th>
                  <th className="py-3 px-4 font-medium no-print">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
                {entriesPagination.pageItems.map((entry) => (
                  <tr key={entry.id} className="hover:bg-[#EFE4D8]/50 dark:hover:bg-[#2F2731]/50">
                    <td className="py-3 px-4 text-xs tabular-nums text-slate-600 dark:text-slate-300">
                      {formatIsoDate(entry.entryDate, calendarMode)}
                    </td>
                    <td className="py-3 px-4">
                      <StatusLabel
                        tone={
                          entry.entryType === 'fee_payment'
                            ? 'success'
                            : entry.entryType === 'fee_agreement'
                              ? 'info'
                              : entry.entryType === 'refund'
                                ? 'danger'
                                : 'warning'
                        }
                        text={FINANCIAL_TYPE_LABELS[entry.entryType]}
                      />
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div className="font-medium text-slate-900 dark:text-white">
                        {entry.clientNameSnapshot || 'مصروف عام للمكتب'}
                      </div>
                      {entry.caseId && (
                        <button
                          type="button"
                          onClick={() => onOpenCase(entry.caseId!)}
                          className="text-[11px] text-[#9E4735] dark:text-[#DF8671] hover:underline tabular-nums cursor-pointer"
                        >
                          قضية: {entry.caseNumberSnapshot || entry.caseId}
                        </button>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300 max-w-xs">
                      <div>{entry.description}</div>
                      {entry.isReimbursableByClient && (
                        <div className="text-[11px] text-amber-700 dark:text-amber-400 mt-0.5">
                          قابل للاسترداد من الموكل
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                      <div>{PAYMENT_METHOD_LABELS[entry.paymentMethod]}</div>
                      {entry.receiptNumber && (
                        <div className="text-[11px] text-[#574843] dark:text-[#C7B8B0] tabular-nums">سند #{entry.receiptNumber}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                      {formatJod(entry.amountJod)}
                    </td>
                    <td className="py-3 px-4 no-print">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setReceiptEntry(entry)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          title="معاينة سند / إيصال للطباعة"
                          aria-label="معاينة سند أو إيصال للطباعة"
                        >
                          <Printer className="w-4 h-4" />
                        </button>
                        {user.role !== 'secretary' && entry.clientId && (
                          <button
                            type="button"
                            onClick={() => {
                              const cl = activeClients.find((c) => c.id === entry.clientId);
                              if (cl) setStatementClient(cl);
                            }}
                            className="p-1.5 rounded-lg text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                            title="كشف حساب الموكل الرسمي"
                            aria-label="كشف حساب الموكل الرسمي"
                          >
                            <FileSpreadsheet className="w-4 h-4" />
                          </button>
                        )}
                        {canFullFinance && (
                          <button
                            type="button"
                            onClick={() => openEdit(entry)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            title="تعديل"
                            aria-label="تعديل القيد المالي"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                        )}
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(entry)}
                            className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                            title="نقل إلى سلة المحذوفات"
                            aria-label="نقل القيد المالي إلى سلة المحذوفات"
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
            page={entriesPagination.page}
            totalPages={entriesPagination.totalPages}
            totalItems={entriesPagination.totalItems}
            pageSize={entriesPagination.pageSize}
            onPageChange={entriesPagination.setPage}
          />
        </div>
      )}

      {/* Add / Edit Financial Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        closeDisabled={saving}
        title={editing ? 'تعديل قيد مالي' : 'تسجيل قيد مالي جديد'}
        subtitle="تُسجّل جميع المبالغ بالدينار الأردني (JOD)"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {formError}
            </div>
          )}
          <FileAutofillPanel
            hint="اقرأ وصل قبض أو فاتورة رسوم محكمة أو اتفاقية أتعاب (PDF أو صور) لتعبئة المبلغ والرقم والتاريخ وطريقة الدفع تلقائياً."
            parseText={(text) =>
              parseFinanceAutofill({
                text,
                cases: activeCases,
                clients: activeClients,
                restrictToCourtExpense: user.role === 'secretary',
              })
            }
            onApply={(approved) => {
              if (user.role !== 'secretary' && typeof approved.entryType === 'string') {
                setEntryType(approved.entryType as FinancialEntryType);
              }
              if (typeof approved.amountJod === 'string') setAmountJod(approved.amountJod);
              if (typeof approved.entryDate === 'string') setEntryDate(approved.entryDate);
              if (typeof approved.receiptNumber === 'string') setReceiptNumber(approved.receiptNumber);
              if (typeof approved.paymentMethod === 'string') {
                setPaymentMethod(approved.paymentMethod as PaymentMethod);
              }
              if (typeof approved.caseId === 'string') setCaseId(approved.caseId);
              if (typeof approved.clientId === 'string') setClientId(approved.clientId);
              if (typeof approved.description === 'string') setDescription(approved.description);
            }}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>نوع القيد *</label>
              <select
                value={entryType}
                onChange={(e) => setEntryType(e.target.value as FinancialEntryType)}
                disabled={user.role === 'secretary'}
                className={inputClass}
              >
                {user.role === 'secretary' ? (
                  <option value="court_expense">{FINANCIAL_TYPE_LABELS.court_expense}</option>
                ) : (
                  (Object.keys(FINANCIAL_TYPE_LABELS) as FinancialEntryType[]).map((t) => (
                    <option key={t} value={t}>
                      {FINANCIAL_TYPE_LABELS[t]}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label className={labelClass}>المبلغ بالدينار الأردني (د.أ) *</label>
              <input
                type="number"
                step="0.001"
                min="0"
                max="100000000"
                required
                value={amountJod}
                onChange={(e) => setAmountJod(e.target.value)}
                placeholder="0.000"
                className={`${inputClass} tabular-nums`}
              />
            </div>

            <div>
              <label className={labelClass}>التاريخ *</label>
              <input
                type="date"
                required
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                className={inputClass}
              />
            </div>

            <div>
              <label className={labelClass}>طريقة الدفع</label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                className={inputClass}
              >
                {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_METHOD_LABELS[m]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className={labelClass}>القضية المرتبطة</label>
              <select
                value={caseId}
                onChange={(e) => {
                  setCaseId(e.target.value);
                  const found = activeCases.find((c) => c.id === e.target.value);
                  if (found) setClientId(found.clientId);
                }}
                className={inputClass}
              >
                <option value="">— غير مرتبط بقضية —</option>
                {activeCases.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.caseNumber} — {c.title}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className={labelClass}>الموكل</label>
              <select value={clientId} onChange={(e) => setClientId(e.target.value)} className={inputClass}>
                <option value="">— مصروف عام للمكتب —</option>
                {activeClients.map((cl) => (
                  <option key={cl.id} value={cl.id}>
                    {cl.fullName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className={labelClass}>رقم سند القبض / الإيصال (اختياري)</label>
              <input
                maxLength={60}
                value={receiptNumber}
                onChange={(e) => setReceiptNumber(e.target.value)}
                placeholder="مثال: RCP-2025-018"
                className={inputClass}
              />
            </div>

            <div className="flex items-center pt-5">
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isReimbursableByClient}
                  onChange={(e) => setIsReimbursableByClient(e.target.checked)}
                  className="rounded border-slate-300"
                />
                مصروف يُحمّل على حساب الموكل (قابل للاسترداد)
              </label>
            </div>

            <div className="sm:col-span-2">
              <label className={labelClass}>البيان والتفاصيل *</label>
              <textarea
                rows={3}
                required
                maxLength={500}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="مثال: الدفعة الأولى من أتعاب الدعوى الحقوقية / رسوم تسجيل لائحة دعوى..."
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
              {saving ? 'جارٍ الحفظ...' : editing ? 'حفظ التعديلات' : 'تسجيل القيد'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Generic Printable Receipt Preview Modal (Not tied to a specific lawyer name) */}
      <Modal
        open={Boolean(receiptEntry)}
        onClose={() => setReceiptEntry(null)}
        title="سند قبض / قيد مالي — معاينة الطباعة"
        maxWidthClass="max-w-lg"
      >
        {receiptEntry && (
          <div className="space-y-4">
            <div className="print-sheet-target p-5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 space-y-4">
              <div className="flex items-center justify-between border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 pb-3">
                <div>
                  <div className="text-base font-bold text-slate-900 dark:text-white">
                    سند قبض / قيد مالي رسمي
                  </div>
                  <div className="text-xs text-slate-500">
                    {data.settings?.address || 'المملكة الأردنية الهاشمية'}
                  </div>
                </div>
                <div className="text-left text-xs tabular-nums text-slate-600 dark:text-slate-300">
                  <div>التاريخ: {formatIsoDate(receiptEntry.entryDate, calendarMode)}</div>
                  <div>رقم السند: {receiptEntry.receiptNumber || receiptEntry.id.slice(-6).toUpperCase()}</div>
                </div>
              </div>

              <div className="text-center py-2">
                <div className="text-sm font-bold text-[#9E4735] dark:text-[#DF8671]">
                  {FINANCIAL_TYPE_LABELS[receiptEntry.entryType]}
                </div>
                <div className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
                  {formatJod(receiptEntry.amountJod)}
                </div>
              </div>

              <div className="space-y-2 text-xs text-slate-700 dark:text-slate-300 border-t border-slate-100 dark:border-slate-800 pt-3">
                <div className="flex justify-between">
                  <span className="text-slate-500">الموكل / الجهة:</span>
                  <span className="font-semibold">{receiptEntry.clientNameSnapshot || '—'}</span>
                </div>
                {receiptEntry.caseNumberSnapshot && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">رقم القضية:</span>
                    <span className="font-semibold tabular-nums">{receiptEntry.caseNumberSnapshot}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-500">طريقة الدفع:</span>
                  <span className="font-semibold">{PAYMENT_METHOD_LABELS[receiptEntry.paymentMethod]}</span>
                </div>
                <div className="pt-2">
                  <span className="text-slate-500 block mb-1">البيان:</span>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900">{receiptEntry.description}</div>
                </div>
                <div className="pt-5 mt-3 border-t border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-between text-[11px] text-slate-500">
                  <span>توقيع المستلم: ___________________</span>
                  <span>الختم الرسمي</span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 no-print">
              <button
                type="button"
                onClick={() => setReceiptEntry(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer"
              >
                إغلاق
              </button>
              <a
                href={(() => {
                  const clientObj = receiptEntry.clientId
                    ? data.clients.find((c) => c.id === receiptEntry.clientId)
                    : undefined;
                  const receiptNo = receiptEntry.receiptNumber || receiptEntry.id.slice(-6).toUpperCase();
                  const msg = [
                    `🧾 *سند مالي رسمي (${FINANCIAL_TYPE_LABELS[receiptEntry.entryType]})*`,
                    `رقم السند: ${receiptNo}`,
                    `التاريخ: ${formatIsoDate(receiptEntry.entryDate, calendarMode)}`,
                    receiptEntry.clientNameSnapshot ? `الجهة / الموكل: ${receiptEntry.clientNameSnapshot}` : '',
                    receiptEntry.caseNumberSnapshot ? `رقم القضية: ${receiptEntry.caseNumberSnapshot}` : '',
                    `المبلغ: ${formatJod(receiptEntry.amountJod)}`,
                    `طريقة الدفع: ${PAYMENT_METHOD_LABELS[receiptEntry.paymentMethod]}`,
                    `البيان: ${receiptEntry.description}`,
                  ]
                    .filter(Boolean)
                    .join('\n');
                  return buildWhatsappReminderUrl({ phone: clientObj?.phone, message: msg });
                })()}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                إرسال عبر واتساب
              </a>
              <button
                type="button"
                onClick={() => triggerIsolatedPrint()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg clay-btn-primary cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                طباعة السند
              </button>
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
        onConfirm={handleConfirmDelete}
        title="نقل القيد المالي إلى سلة المحذوفات"
        description="هل تريد نقل هذا القيد المالي إلى سلة المحذوفات؟ سيبقى محفوظاً للتدقيق ويمكن استعادته من الإعدادات."
        confirmLabel="نقل إلى السلة"
        danger
        busy={saving}
      />
    </div>
  );
};
