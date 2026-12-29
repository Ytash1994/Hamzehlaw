import React, { useMemo, useState } from 'react';
import { ShieldCheck, Search } from 'lucide-react';
import type { AuditAction, OfficeDataBundle } from '../types/legal';
import { AUDIT_ACTION_LABELS, formatTimestamp, normalizeArabic, timestampToMillis, USER_ROLE_LABELS } from '../lib/jordanCatalog';
import { EmptyState, inputClass, PaginationBar, StatusLabel, TableSkeleton, usePagination } from '../components/UiPrimitives';
import { useCalendarMode } from '../hooks/useCalendarMode';

interface AuditLogsViewProps {
  data: OfficeDataBundle;
  loading?: boolean;
  currentLimit?: number;
  onLoadMore?: () => void;
}

export const AuditLogsView: React.FC<AuditLogsViewProps> = ({
  data,
  loading = false,
  currentLimit = 200,
  onLoadMore,
}) => {
  const [calendarMode] = useCalendarMode();
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState<string>('all');
  const [resourceFilter, setResourceFilter] = useState<string>('all');

  const resourceTypes = useMemo(() => {
    const set = new Set<string>();
    for (const log of data.auditLogs) set.add(log.resourceType);
    return Array.from(set).sort();
  }, [data.auditLogs]);

  const filteredLogs = useMemo(() => {
    const q = normalizeArabic(search);
    return [...data.auditLogs]
      .sort((a, b) => timestampToMillis(b.timestamp) - timestampToMillis(a.timestamp))
      .filter((l) => (actionFilter === 'all' ? true : l.action === actionFilter))
      .filter((l) => (resourceFilter === 'all' ? true : l.resourceType === resourceFilter))
      .filter((l) => {
        if (!q) return true;
        return normalizeArabic(
          `${l.summaryAr} ${l.actorName ?? ''} ${l.actorEmail} ${l.resourceType} ${l.resourceId}`
        ).includes(q);
      });
  }, [data.auditLogs, search, actionFilter, resourceFilter]);

  const logsPagination = usePagination(filteredLogs, 20, `${search}|${actionFilter}|${resourceFilter}`);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-[#9E4735] dark:text-[#DF8671]" />
          سجل التدقيق الأمني والعمليات (غير قابل للتعديل)
        </h1>
        <p className="text-xs text-[#574843] dark:text-[#C7B8B0] mt-0.5">
          سجل Append-Only محمي بقواعد Firestore ضد التعديل أو الحذف لتوثيق جميع عمليات الإنشاء، التعديل، الحذف، التصدير، الصلاحيات، والذكاء الاصطناعي.
        </p>
      </div>

      <div className="clay-card p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-[#574843] dark:text-[#C7B8B0] absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث بالملخص، اسم المستخدم، أو معرف السجل..."
            className={`${inputClass} pr-9`}
          />
        </div>
        <select value={actionFilter} onChange={(e) => setActionFilter(e.target.value)} className={inputClass}>
          <option value="all">جميع أنواع العمليات</option>
          {(Object.keys(AUDIT_ACTION_LABELS) as AuditAction[]).map((act) => (
            <option key={act} value={act}>
              {AUDIT_ACTION_LABELS[act]}
            </option>
          ))}
        </select>
        <select value={resourceFilter} onChange={(e) => setResourceFilter(e.target.value)} className={inputClass}>
          <option value="all">جميع الكيانات</option>
          {resourceTypes.map((r) => {
            const labelMap: Record<string, string> = {
              clients: 'الموكلون',
              opponents: 'الخصوم',
              cases: 'القضايا',
              hearings: 'الجلسات',
              procedures: 'الإجراءات والمدد',
              documents: 'المستندات والمرفقات',
              judgments: 'الأحكام القضائية',
              case_notes: 'ملاحظات القضايا',
              power_of_attorneys: 'الوكالات العدلية',
              tasks: 'المهام',
              financial_entries: 'القيود المالية والأتعاب',
              users: 'فريق المكتب',
              user_invites: 'دعوات الفريق',
              office_settings: 'إعدادات المكتب',
              ai_interactions: 'المساعد الذكي',
              office_backup_status: 'حالة النسخ الاحتياطي',
              backups: 'النسخ الاحتياطي',
            };
            return (
              <option key={r} value={r}>
                {labelMap[r] ?? r}
              </option>
            );
          })}
        </select>
      </div>

      {loading && data.auditLogs.length === 0 ? (
        <TableSkeleton rows={6} columns={5} label="جارٍ تحميل سجل التدقيق..." />
      ) : filteredLogs.length === 0 ? (
        <EmptyState
          title="لا توجد سجلات تدقيق مطابقة"
          description="تُوثّق العمليات الحساسة والتغييرات تلقائياً في هذا السجل فور حدوثها."
        />
      ) : (
        <div className="clay-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#EFE4D8]/65 dark:bg-[#1A161C] border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-[#574843] dark:text-[#C7B8B0]">
                <tr>
                  <th className="py-3 px-4 font-medium">التوقيت</th>
                  <th className="py-3 px-4 font-medium">المستخدم والدور</th>
                  <th className="py-3 px-4 font-medium">العملية</th>
                  <th className="py-3 px-4 font-medium">القسم</th>
                  <th className="py-3 px-4 font-medium">التفاصيل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
                {logsPagination.pageItems.map((log) => {
                  const resourceLabelMap: Record<string, string> = {
                    clients: 'الموكلون',
                    opponents: 'الخصوم',
                    cases: 'القضايا',
                    hearings: 'الجلسات',
                    procedures: 'الإجراءات والمدد',
                    documents: 'المستندات والمرفقات',
                    judgments: 'الأحكام القضائية',
                    case_notes: 'ملاحظات القضايا',
                    power_of_attorneys: 'الوكالات العدلية',
                    tasks: 'المهام',
                    financial_entries: 'القيود المالية',
                    users: 'فريق المكتب',
                    user_invites: 'دعوات الفريق',
                    office_settings: 'إعدادات المكتب',
                    ai_interactions: 'المساعد الذكي',
                    office_backup_status: 'النسخ الاحتياطي',
                    backups: 'النسخ الاحتياطي',
                  };
                  return (
                  <tr key={log.id} className="hover:bg-[#EFE4D8]/50 dark:hover:bg-[#2F2731]/50">
                    <td className="py-3 px-4 whitespace-nowrap tabular-nums text-[#574843] dark:text-[#C7B8B0]">
                      {formatTimestamp(log.timestamp, calendarMode)}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {log.actorName || log.actorEmail}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {USER_ROLE_LABELS[log.actorRole as keyof typeof USER_ROLE_LABELS] ?? log.actorRole}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <StatusLabel
                        tone={
                          log.action === 'permanent_purge' || log.action === 'soft_delete'
                            ? 'danger'
                            : log.action === 'ai_send' || log.action === 'permission_change'
                              ? 'warning'
                              : log.action === 'backup' || log.action === 'export'
                                ? 'info'
                                : 'neutral'
                        }
                        text={AUDIT_ACTION_LABELS[log.action] ?? log.action}
                      />
                    </td>
                    <td className="py-3 px-4 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      {resourceLabelMap[log.resourceType] ?? log.resourceType}
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300 leading-relaxed">
                      {log.summaryAr}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <PaginationBar
            page={logsPagination.page}
            totalPages={logsPagination.totalPages}
            totalItems={logsPagination.totalItems}
            pageSize={logsPagination.pageSize}
            onPageChange={logsPagination.setPage}
          />
          {onLoadMore && data.auditLogs.length >= currentLimit && (
            <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 bg-[#EFE4D8]/65 dark:bg-[#1A161C]/75 flex items-center justify-between gap-3 text-xs">
              <span className="text-slate-500">
                يُعرض أحدث {data.auditLogs.length} سجل تدقيق ترشيداً لقراءات قاعدة البيانات.
              </span>
              <button
                type="button"
                disabled={loading}
                onClick={onLoadMore}
                className="px-3 py-1.5 rounded-lg border border-[#9E4735] text-[#9E4735] dark:text-[#DF8671] dark:border-[#DF8671] font-semibold hover:bg-white dark:hover:bg-slate-900 cursor-pointer disabled:opacity-50"
              >
                {loading ? 'جارٍ التحميل...' : 'تحميل 200 سجل أقدم'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
