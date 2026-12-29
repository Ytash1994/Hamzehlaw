import React, { useMemo, useState } from 'react';
import { Plus, Edit2, Trash2, AlertCircle } from 'lucide-react';
import type { OfficeDataBundle, OfficeTask, TaskPriority, TaskStatus, UserProfile } from '../types/legal';
import {
  formatIsoDate,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  todayIso,
  USER_ROLE_LABELS,
} from '../lib/jordanCatalog';
import { useCalendarMode } from '../hooks/useCalendarMode';
import {
  cleanText,
  formatUserFriendlyError,
  makeSafeId,
  saveEntity,
  softDeleteEntity,
} from '../lib/firestoreService';
import { canFullEditTask, canSoftDelete } from '../lib/permissions';
import { ConfirmActionModal, EmptyState, inputClass, labelClass, Modal, StatusLabel } from '../components/UiPrimitives';
import { FileAutofillPanel } from '../components/FileAutofillPanel';
import { parseTaskAutofill } from '../lib/localDocParser';

interface TasksViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
  onRefresh: () => Promise<void>;
}

export const TasksView: React.FC<TasksViewProps> = ({ user, data, onRefresh }) => {
  const [calendarMode] = useCalendarMode();
  const [scopeFilter, setScopeFilter] = useState<'all' | 'mine'>('all');
  const [statusFilter, setStatusFilter] = useState<string>('open');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<OfficeTask | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [caseId, setCaseId] = useState('');
  const [assignedToUserId, setAssignedToUserId] = useState(user.uid);
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [dueDate, setDueDate] = useState(todayIso());
  const [taskStatus, setTaskStatus] = useState<TaskStatus>('todo');
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<OfficeTask | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const allowFullEdit = canFullEditTask(user);
  const activeUsers = useMemo(() => data.users.filter((u) => u.isActive), [data.users]);
  const activeCases = useMemo(() => data.cases.filter((c) => !c.isDeleted), [data.cases]);

  const tasks = useMemo(
    () =>
      data.tasks
        .filter((t) => !t.isDeleted)
        .filter((t) => (scopeFilter === 'mine' ? t.assignedToUserId === user.uid : true))
        .filter((t) => {
          if (statusFilter === 'open') return !['done', 'cancelled'].includes(t.status);
          if (statusFilter === 'all') return true;
          return t.status === statusFilter;
        })
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [data.tasks, scopeFilter, statusFilter, user.uid]
  );

  const openNewTask = () => {
    setFormError(null);
    setActionError(null);
    setEditingTask(null);
    setTitle('');
    setDescription('');
    setCaseId('');
    setAssignedToUserId(user.uid);
    setPriority('medium');
    setDueDate(todayIso());
    setTaskStatus('todo');
    setModalOpen(true);
  };

  const openEditTask = (t: OfficeTask) => {
    setFormError(null);
    setActionError(null);
    setEditingTask(t);
    setTitle(t.title);
    setDescription(t.description ?? '');
    setCaseId(t.caseId ?? '');
    setAssignedToUserId(t.assignedToUserId);
    setPriority(t.priority);
    setDueDate(t.dueDate);
    setTaskStatus(t.status);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !dueDate) {
      setFormError('يُرجى إدخال عنوان المهمة وتاريخ الاستحقاق.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const isNew = !editingTask;
      const id = editingTask?.id ?? makeSafeId('tsk');

      if (!isNew && !allowFullEdit) {
        // Scoped assignees are permitted by Firestore rules to update status & description only
        await saveEntity(
          user,
          'tasks',
          id,
          {
            status: taskStatus,
            description: cleanText(description, 2000),
          },
          false,
          `تحديث حالة وتفاصيل المهمة: ${editingTask.title}`
        );
      } else {
        const assignee = activeUsers.find((u) => u.uid === assignedToUserId) ?? user;
        const linkedCase = activeCases.find((c) => c.id === caseId);
        await saveEntity(
          user,
          'tasks',
          id,
          {
            title: cleanText(title, 200),
            description: cleanText(description, 2000),
            caseId: linkedCase?.id ?? '',
            caseNumberSnapshot: linkedCase?.caseNumber ?? '',
            assignedToUserId: allowFullEdit ? assignee.uid : user.uid,
            assignedToName: cleanText(allowFullEdit ? assignee.fullName : user.fullName, 120),
            assignedByUserId: editingTask?.assignedByUserId ?? user.uid,
            priority,
            dueDate,
            status: isNew ? ('todo' as TaskStatus) : taskStatus,
            isDeleted: editingTask?.isDeleted ?? false,
          },
          isNew,
          isNew ? `إنشاء مهمة: ${title} للمستخدم ${assignee.fullName}` : `تعديل مهمة: ${title}`
        );
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFormError(formatUserFriendlyError(err, 'تعذّر حفظ المهمة. يُرجى المحاولة مجدداً.'));
    } finally {
      setSaving(false);
    }
  };

  const updateTaskStatus = async (task: OfficeTask, nextStatus: TaskStatus) => {
    setSaving(true);
    setActionError(null);
    try {
      await saveEntity(
        user,
        'tasks',
        task.id,
        { status: nextStatus },
        false,
        `تغيير حالة المهمة «${task.title}» إلى ${TASK_STATUS_LABELS[nextStatus]}`
      );
      await onRefresh();
    } catch (err) {
      setActionError(formatUserFriendlyError(err, 'تعذّر تحديث حالة المهمة. يُرجى المحاولة مجدداً.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    setActionError(null);
    try {
      await softDeleteEntity(user, 'tasks', deleteTarget.id, deleteTarget.title);
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      setDeleteTarget(null);
      setActionError(formatUserFriendlyError(err, 'تعذّر نقل المهمة إلى سلة المحذوفات.'));
    } finally {
      setSaving(false);
    }
  };

  const restrictedEditMode = Boolean(editingTask && !allowFullEdit);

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
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 bg-slate-200/70 dark:bg-slate-900 rounded-lg border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
            <button type="button" onClick={() => setScopeFilter('all')} className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${scopeFilter === 'all' ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'}`}>
              جميع المهام المصرح بها
            </button>
            <button type="button" onClick={() => setScopeFilter('mine')} className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${scopeFilter === 'mine' ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'}`}>
              مهامي فقط
            </button>
          </div>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`${inputClass} w-auto text-xs`} aria-label="تصفية حسب حالة المهمة">
            <option value="open">المفتوحة</option>
            <option value="all">الكل</option>
            {Object.entries(TASK_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>

        <button
          type="button"
          onClick={openNewTask}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium clay-btn-primary rounded-xl cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          إضافة مهمة
        </button>
      </div>

      {tasks.length === 0 ? (
        <EmptyState
          title="لا توجد مهام ضمن التصفية المختارة"
          description="أنشئ مهام عمل قانونية وإدارية وأسندها لأعضاء المكتب مع ربطها بالقضايا."
          actionLabel="إنشاء مهمة جديدة"
          onAction={openNewTask}
        />
      ) : (
        <div className="clay-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 bg-[#EFE4D8]/65 dark:bg-[#1A161C]/75 text-xs text-[#574843] dark:text-[#C7B8B0]">
                  <th className="py-3 px-4 font-medium">المهمة</th>
                  <th className="py-3 px-4 font-medium">القضية</th>
                  <th className="py-3 px-4 font-medium">المكلّف</th>
                  <th className="py-3 px-4 font-medium">الأولوية</th>
                  <th className="py-3 px-4 font-medium">تاريخ الاستحقاق</th>
                  <th className="py-3 px-4 font-medium">الحالة</th>
                  <th className="py-3 px-4 font-medium">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10 text-sm">
                {tasks.map((t) => {
                  const canEditThisTask =
                    user.role === 'owner' ||
                    ((['senior_lawyer', 'second_lawyer', 'secretary'].includes(user.role)) &&
                      user.scope === 'all_office') ||
                    t.assignedToUserId === user.uid ||
                    t.assignedByUserId === user.uid;
                  return (
                  <tr key={t.id} className="hover:bg-[#EFE4D8]/50 dark:hover:bg-[#2F2731]/50">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 dark:text-white">{t.title}</div>
                      {t.description && <div className="text-xs text-[#574843] dark:text-[#C7B8B0] truncate max-w-md">{t.description}</div>}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#574843] dark:text-[#C7B8B0]">{t.caseNumberSnapshot || 'عام'}</td>
                    <td className="py-3 px-4 text-xs">{t.assignedToName || '—'}</td>
                    <td className="py-3 px-4">
                      <StatusLabel
                        tone={t.priority === 'urgent' ? 'danger' : t.priority === 'high' ? 'warning' : 'neutral'}
                        text={TASK_PRIORITY_LABELS[t.priority]}
                      />
                    </td>
                    <td className="py-3 px-4 text-xs tabular-nums">{formatIsoDate(t.dueDate, calendarMode)}</td>
                    <td className="py-3 px-4">
                      <select
                        value={t.status}
                        disabled={saving || !canEditThisTask}
                        aria-label={`تغيير حالة المهمة ${t.title}`}
                        onChange={(e) => void updateTaskStatus(t, e.target.value as TaskStatus)}
                        className="text-xs px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
                      >
                        {Object.entries(TASK_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-1.5">
                        {canEditThisTask && (
                          <button
                            type="button"
                            onClick={() => openEditTask(t)}
                            className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            title="تعديل المهمة"
                            aria-label={`تعديل المهمة ${t.title}`}
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canSoftDelete(user) && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(t)}
                            className="p-1.5 rounded-md text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                            title="نقل إلى سلة المحذوفات"
                            aria-label={`نقل المهمة ${t.title} إلى سلة المحذوفات`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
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

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} closeDisabled={saving} title={editingTask ? 'تعديل المهمة' : 'إنشاء مهمة جديدة'}>
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {formError}
            </div>
          )}
          {restrictedEditMode && (
            <div className="p-2.5 rounded-lg bg-[#EFE4D8]/65 dark:bg-[#1A161C] border border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 text-xs text-slate-600 dark:text-slate-400">
              صلاحيتك على هذه المهمة تتيح تحديث «الحالة» و«تفاصيل المهمة» فقط.
            </div>
          )}
          {!restrictedEditMode && (
            <FileAutofillPanel
              hint="اقرأ ورقة عمل أو مذكرة أو رسالة (PDF أو صور) لتعبئة عنوان المهمة وتاريخ الاستحقاق والأولوية والتفاصيل تلقائياً."
              parseText={(text, primaryFileName) =>
                parseTaskAutofill({ text, fileName: primaryFileName, cases: activeCases })
              }
              onApply={(approved) => {
                if (typeof approved.title === 'string') setTitle(approved.title);
                if (typeof approved.dueDate === 'string') setDueDate(approved.dueDate);
                if (typeof approved.priority === 'string') setPriority(approved.priority as TaskPriority);
                if (typeof approved.caseId === 'string' && user.role !== 'accountant') setCaseId(approved.caseId);
                if (typeof approved.description === 'string') {
                  const incoming = approved.description;
                  setDescription((prev) => (prev.trim() ? `${prev.trim()}\n\n${incoming}` : incoming).slice(0, 2000));
                }
              }}
            />
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className={labelClass}>عنوان المهمة *</label>
              <input type="text" required maxLength={200} disabled={restrictedEditMode} value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>المكلّف بالتنفيذ</label>
              <select value={assignedToUserId} disabled={!allowFullEdit} onChange={(e) => setAssignedToUserId(e.target.value)} className={inputClass}>
                {activeUsers.map((u) => (
                  <option key={u.uid} value={u.uid}>
                    {u.fullName} — {USER_ROLE_LABELS[u.role]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>القضية المرتبطة (اختياري)</label>
              <select
                value={user.role === 'accountant' ? '' : caseId}
                disabled={restrictedEditMode || user.role === 'accountant'}
                onChange={(e) => setCaseId(e.target.value)}
                className={`${inputClass} disabled:opacity-60`}
              >
                <option value="">مهمة إدارية عامة</option>
                {user.role !== 'accountant' &&
                  activeCases.map((c) => <option key={c.id} value={c.id}>{c.caseNumber} — {c.title}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>الأولوية</label>
              <select value={priority} disabled={restrictedEditMode} onChange={(e) => setPriority(e.target.value as TaskPriority)} className={inputClass}>
                {Object.entries(TASK_PRIORITY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>تاريخ الاستحقاق *</label>
              <input type="date" required disabled={restrictedEditMode} value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={`${inputClass} font-mono`} />
            </div>
            {editingTask && (
              <div className="sm:col-span-2">
                <label className={labelClass}>الحالة</label>
                <select value={taskStatus} onChange={(e) => setTaskStatus(e.target.value as TaskStatus)} className={inputClass}>
                  {Object.entries(TASK_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
            )}
            <div className="sm:col-span-2">
              <label className={labelClass}>تفاصيل المهمة</label>
              <textarea rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button type="button" onClick={() => setModalOpen(false)} disabled={saving} className="px-4 py-2 text-xs rounded-lg border border-[#8E5C4A]/20 dark:border-[#EBD0C0]/15 cursor-pointer">إلغاء</button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium clay-btn-primary rounded-lg cursor-pointer">
              {saving ? 'جارٍ الحفظ...' : editingTask ? 'حفظ التعديلات' : 'حفظ المهمة'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmActionModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="نقل المهمة إلى سلة المحذوفات"
        description={`سيتم نقل المهمة «${deleteTarget?.title}» إلى سلة المحذوفات بصلاحية قابلة للاستعادة.`}
        confirmLabel="نقل إلى سلة المحذوفات"
        danger
        busy={saving}
      />
    </div>
  );
};
