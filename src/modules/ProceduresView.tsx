import React, { useMemo, useState } from 'react';
import { Plus, CheckCircle2 } from 'lucide-react';
import type { LegalProcedure, OfficeDataBundle, ProcedureStatus, ProcedureType, UserProfile } from '../types/legal';
import { PROCEDURE_STATUS_LABELS, PROCEDURE_TYPE_LABELS, todayIso } from '../lib/jordanCatalog';
import { addTimelineEvent, cleanText, makeSafeId, saveEntity } from '../lib/firestoreService';
import { EmptyState, inputClass, labelClass, Modal, StatusLabel } from '../components/UiPrimitives';

interface ProceduresViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
  onRefresh: () => Promise<void>;
  onOpenCase: (caseId: string) => void;
}

export const ProceduresView: React.FC<ProceduresViewProps> = ({ user, data, onRefresh, onOpenCase }) => {
  const [filter, setFilter] = useState<'all' | 'open' | 'statutory' | 'completed'>('open');
  const [modalOpen, setModalOpen] = useState(false);
  const [caseId, setCaseId] = useState('');
  const [procedureType, setProcedureType] = useState<ProcedureType>('memorandum');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [dueDate, setDueDate] = useState(todayIso());
  const [isStatutoryDeadline, setIsStatutoryDeadline] = useState(false);
  const [saving, setSaving] = useState(false);

  const activeCases = useMemo(() => data.cases.filter((c) => !c.isDeleted), [data.cases]);
  const today = todayIso();

  const items = useMemo(
    () =>
      data.procedures
        .filter((p) => !p.isDeleted)
        .filter((p) => {
          if (filter === 'open') return !['completed', 'cancelled'].includes(p.status);
          if (filter === 'statutory') return p.isStatutoryDeadline && !['completed', 'cancelled'].includes(p.status);
          if (filter === 'completed') return p.status === 'completed';
          return true;
        })
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [data.procedures, filter]
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const legalCase = activeCases.find((c) => c.id === caseId);
    if (!legalCase || !title.trim()) return;
    setSaving(true);
    try {
      const id = makeSafeId('prc');
      await saveEntity(
        user,
        'procedures',
        id,
        {
          caseId: legalCase.id,
          caseNumberSnapshot: legalCase.caseNumber,
          assignedLawyerId: legalCase.assignedLawyerId,
          procedureType,
          title: cleanText(title, 200),
          description: cleanText(description, 2000),
          dueDate,
          isStatutoryDeadline,
          status: 'pending' as ProcedureStatus,
          isDeleted: false,
          createdBy: user.uid,
        },
        true,
        `إضافة إجراء قانوني للقضية ${legalCase.caseNumber}: ${title}`
      );
      await addTimelineEvent(
        user,
        legalCase.id,
        legalCase.assignedLawyerId,
        'procedure_added',
        `إضافة إجراء: ${title} — الموعد النهائي: ${dueDate}`,
        id
      );
      setModalOpen(false);
      setTitle('');
      setDescription('');
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const markCompleted = async (proc: LegalProcedure) => {
    setSaving(true);
    try {
      await saveEntity(
        user,
        'procedures',
        proc.id,
        {
          ...proc,
          status: 'completed',
          completedAt: new Date().toISOString(),
        },
        false,
        `إنجاز الإجراء القانوني: ${proc.title}`
      );
      await addTimelineEvent(
        user,
        proc.caseId,
        proc.assignedLawyerId,
        'procedure_completed',
        `تم إنجاز الإجراء: ${proc.title}`,
        proc.id
      );
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex p-1 bg-slate-200/70 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 w-fit">
          {([
            ['open', 'قيد المتابعة'],
            ['statutory', 'المواعيد الحتمية'],
            ['completed', 'المكتملة'],
            ['all', 'الكل'],
          ] as const).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setFilter(k)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${filter === k ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'}`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          onClick={() => {
            setCaseId(activeCases[0]?.id ?? '');
            setModalOpen(true);
          }}
          disabled={activeCases.length === 0}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#1E3A5F] text-white rounded-lg hover:bg-[#162C49] cursor-pointer disabled:opacity-50 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          إضافة إجراء قانوني
        </button>
      </div>

      {items.length === 0 ? (
        <EmptyState
          title="لا توجد إجراءات قانونية ضمن هذا التصنيف"
          description="تابع التبليغات، اللوائح، تقديم البينات، ومدد الطعن الحتمية أمام المحاكم الأردنية."
        />
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-xs text-slate-500">
                  <th className="py-3 px-4 font-medium">الإجراء</th>
                  <th className="py-3 px-4 font-medium">النوع</th>
                  <th className="py-3 px-4 font-medium">القضية</th>
                  <th className="py-3 px-4 font-medium">الموعد النهائي</th>
                  <th className="py-3 px-4 font-medium">الحالة</th>
                  <th className="py-3 px-4 font-medium">تنفيذ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {items.map((p) => {
                  const overdue = p.dueDate < today && p.status !== 'completed';
                  return (
                    <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">{p.title}</div>
                        {p.isStatutoryDeadline && <div className="text-[11px] font-semibold text-red-600">موعد قانوني حتمي</div>}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">{PROCEDURE_TYPE_LABELS[p.procedureType]}</td>
                      <td className="py-3 px-4">
                        <button onClick={() => onOpenCase(p.caseId)} className="font-mono text-xs text-[#1E3A5F] dark:text-sky-400 hover:underline cursor-pointer">
                          {p.caseNumberSnapshot || p.caseId}
                        </button>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums">{p.dueDate}</td>
                      <td className="py-3 px-4">
                        <StatusLabel
                          tone={p.status === 'completed' ? 'success' : overdue ? 'danger' : 'warning'}
                          text={overdue ? 'متأخر عن الموعد' : PROCEDURE_STATUS_LABELS[p.status]}
                        />
                      </td>
                      <td className="py-3 px-4">
                        {p.status !== 'completed' && (
                          <button
                            onClick={() => void markCompleted(p)}
                            disabled={saving}
                            className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            تم الإنجاز
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="إضافة إجراء قانوني أو موعد حتمي">
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className={labelClass}>القضية *</label>
              <select required value={caseId} onChange={(e) => setCaseId(e.target.value)} className={inputClass}>
                <option value="">اختر القضية...</option>
                {activeCases.map((c) => <option key={c.id} value={c.id}>{c.caseNumber} — {c.title}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>نوع الإجراء</label>
              <select value={procedureType} onChange={(e) => setProcedureType(e.target.value as ProcedureType)} className={inputClass}>
                {Object.entries(PROCEDURE_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div><label className={labelClass}>الموعد النهائي *</label><input type="date" required value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={`${inputClass} font-mono`} /></div>
            <div className="sm:col-span-2"><label className={labelClass}>عنوان الإجراء *</label><input type="text" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} /></div>
            <div className="sm:col-span-2"><label className={labelClass}>تفاصيل إضافية</label><textarea rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} /></div>
            <label className="sm:col-span-2 flex items-center gap-2 text-xs cursor-pointer">
              <input type="checkbox" checked={isStatutoryDeadline} onChange={(e) => setIsStatutoryDeadline(e.target.checked)} />
              تحديد كموعد قانوني حتمي (يظهر في تنبيهات لوحة التحكم الحرجة)
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">إلغاء</button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium bg-[#1E3A5F] text-white rounded-lg cursor-pointer">حفظ الإجراء</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
