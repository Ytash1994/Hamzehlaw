import React, { useMemo } from 'react';
import { Printer } from 'lucide-react';
import type { Client, OfficeDataBundle } from '../types/legal';
import {
  CASE_STATUS_LABELS,
  CLIENT_TYPE_LABELS,
  FINANCIAL_TYPE_LABELS,
  formatIsoDate,
  formatJod,
  PAYMENT_METHOD_LABELS,
  todayIso,
} from '../lib/jordanCatalog';
import { useCalendarMode } from '../hooks/useCalendarMode';
import { computeUnifiedFinancialTotals, triggerIsolatedPrint } from '../lib/exportUtils';
import officeLogoImg from '../assets/images/office-logo.png';
import { Modal } from './UiPrimitives';

interface ClientStatementModalProps {
  client: Client | null;
  data: OfficeDataBundle;
  onClose: () => void;
}

export const ClientStatementModal: React.FC<ClientStatementModalProps> = ({ client, data, onClose }) => {
  const [calendarMode] = useCalendarMode();
  const statement = useMemo(() => {
    if (!client) return null;
    const cases = data.cases.filter(
      (c) => !c.isDeleted && (c.clientId === client.id || (c.additionalClientIds ?? []).includes(client.id))
    );
    const entries = data.financialEntries
      .filter((f) => !f.isDeleted && f.clientId === client.id)
      .sort((a, b) => a.entryDate.localeCompare(b.entryDate));
    const totals = computeUnifiedFinancialTotals(data.financialEntries, data.cases, client.id);
    return { cases, entries, totals };
  }, [client, data.cases, data.financialEntries]);

  return (
    <Modal
      open={Boolean(client)}
      onClose={onClose}
      title="كشف حساب الموكل الرسمي"
      subtitle={client ? `${client.fullName} — ${client.clientCode}` : ''}
      maxWidthClass="max-w-3xl"
    >
      {client && statement && (
        <div className="space-y-4">
          <div className="print-sheet-target bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            {/* Official Letterhead */}
            <div className="flex items-start justify-between gap-4 pb-4 border-b-2 border-[#9E4735]">
              <div className="flex items-center gap-3">
                <div className="w-14 h-14 rounded-xl bg-[#F7EFE6] border border-[#8E5C4A]/20 flex items-center justify-center p-1 shrink-0 overflow-hidden">
                  <img
                    src={officeLogoImg}
                    alt="شعار مكتب المحامي حمزة الشرعة"
                    className="w-full h-full object-contain"
                  />
                </div>
                <div>
                  <h2 className="text-base font-bold text-[#9E4735] dark:text-[#DF8671]">
                    {data.settings?.officeName || 'مكتب المحامي حمزه الشرعة'}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {data.settings?.address || 'عمّان — المملكة الأردنية الهاشمية'}
                    {data.settings?.phone ? ` · ${data.settings.phone}` : ''}
                  </p>
                </div>
              </div>
              <div className="text-left text-xs space-y-0.5">
                <div className="font-bold text-slate-900 dark:text-white">كشف حساب مالي</div>
                <div className="tabular-nums text-slate-500">تاريخ الإصدار: {formatIsoDate(todayIso(), calendarMode)}</div>
                <div className="font-mono text-slate-500">العملة: دينار أردني (JOD)</div>
              </div>
            </div>

            {/* Client Metadata */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 dark:bg-slate-900/70 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800">
              <div>
                <div className="text-slate-500">اسم الموكل</div>
                <div className="font-bold mt-0.5">{client.fullName}</div>
              </div>
              <div>
                <div className="text-slate-500">رمز الموكل</div>
                <div className="font-mono font-semibold mt-0.5">{client.clientCode}</div>
              </div>
              <div>
                <div className="text-slate-500">التصنيف</div>
                <div className="font-semibold mt-0.5">{CLIENT_TYPE_LABELS[client.clientType]}</div>
              </div>
              <div>
                <div className="text-slate-500">الهاتف</div>
                <div className="font-mono font-semibold mt-0.5">{client.phone || '—'}</div>
              </div>
            </div>

            {/* Summary KPIs */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">الأتعاب المتفق عليها</div>
                <div className="font-mono font-bold text-sm mt-1 tabular-nums">{formatJod(statement.totals.agreed)}</div>
              </div>
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">مصاريف مستردة من الموكل</div>
                <div className="font-mono font-bold text-sm mt-1 tabular-nums">{formatJod(statement.totals.reimbursableExpenses)}</div>
              </div>
              <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/20">
                <div className="text-emerald-700 dark:text-emerald-400">إجمالي المقبوضات</div>
                <div className="font-mono font-bold text-sm mt-1 tabular-nums text-emerald-700 dark:text-emerald-400">
                  {formatJod(statement.totals.netCollected)}
                </div>
              </div>
              <div className="p-3 rounded-xl border border-[#9E4735]/30 bg-[#9E4735]/5 dark:bg-[#9E4735]/15">
                <div className="text-[#9E4735] dark:text-[#E5937F] font-semibold">الرصيد المتبقي المستحق</div>
                <div className="font-mono font-bold text-sm mt-1 tabular-nums text-[#9E4735] dark:text-[#F0B4A4]">
                  {formatJod(statement.totals.outstanding)}
                </div>
              </div>
            </div>

            {/* Cases Summary */}
            {statement.cases.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300">القضايا والملفات المشمولة ({statement.cases.length})</h4>
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto print:overflow-visible">
                  <table className="w-full text-right border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 px-3 font-medium">رقم الدعوى</th>
                        <th className="py-2 px-3 font-medium">موضوع القضية</th>
                        <th className="py-2 px-3 font-medium">المحكمة</th>
                        <th className="py-2 px-3 font-medium">الحالة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {statement.cases.map((c) => (
                        <tr key={c.id}>
                          <td className="py-2 px-3 font-mono font-semibold">{c.caseNumber}</td>
                          <td className="py-2 px-3">{c.title}</td>
                          <td className="py-2 px-3 text-slate-600 dark:text-slate-400">{c.courtName}</td>
                          <td className="py-2 px-3">{CASE_STATUS_LABELS[c.status]}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Financial Ledger */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300">
                تفاصيل الحركات المالية المسجّلة ({statement.entries.length})
              </h4>
              {statement.entries.length === 0 ? (
                <p className="text-xs text-slate-500 py-3 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                  لا توجد قيود مالية مسجّلة في دفتر الحركات لهذا الموكل بعد.
                </p>
              ) : (
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto print:overflow-visible">
                  <table className="w-full text-right border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 px-3 font-medium">التاريخ</th>
                        <th className="py-2 px-3 font-medium">نوع الحركة</th>
                        <th className="py-2 px-3 font-medium">القضية</th>
                        <th className="py-2 px-3 font-medium">البيان</th>
                        <th className="py-2 px-3 font-medium">السند / الطريقة</th>
                        <th className="py-2 px-3 font-medium">المبلغ (JOD)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {statement.entries.map((entry) => (
                        <tr key={entry.id}>
                          <td className="py-2 px-3 tabular-nums">{formatIsoDate(entry.entryDate, calendarMode)}</td>
                          <td className="py-2 px-3 font-semibold">{FINANCIAL_TYPE_LABELS[entry.entryType]}</td>
                          <td className="py-2 px-3 font-mono text-slate-500">{entry.caseNumberSnapshot || '—'}</td>
                          <td className="py-2 px-3">{entry.description}</td>
                          <td className="py-2 px-3 text-slate-500">
                            {PAYMENT_METHOD_LABELS[entry.paymentMethod]}
                            {entry.receiptNumber ? ` · #${entry.receiptNumber}` : ''}
                          </td>
                          <td className="py-2 px-3 font-mono font-bold tabular-nums">{formatJod(entry.amountJod)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {statement.totals.refunds > 0 && (
              <div className="text-xs text-slate-600 dark:text-slate-400">
                إجمالي المبالغ المستردة / المعادة للموكل: <strong className="font-mono">{formatJod(statement.totals.refunds)}</strong>
              </div>
            )}

            {/* Signature Footer */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
              <div>صادر عن النظام المحاسبي — {data.settings?.officeName || 'مكتب المحاماة'}</div>
              <div>توقيع وختم المكتب: _______________________</div>
            </div>
          </div>

          <div className="flex justify-end gap-2 no-print">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium rounded-xl clay-btn-secondary cursor-pointer"
            >
              إغلاق
            </button>
            <button
              type="button"
              onClick={() => triggerIsolatedPrint()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold clay-btn-primary rounded-xl cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              طباعة كشف الحساب / حفظ PDF
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
};
