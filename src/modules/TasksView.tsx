import React, { useMemo, useState } from 'react';
import { Plus, Edit2, Trash2 } from 'lucide-react';
import type { OfficeDataBundle, OfficeTask, TaskPriority, TaskStatus, UserProfile } from '../types/legal';
import { TASK_PRIORITY_LABELS, TASK_STATUS_LABELS, todayIso } from '../lib/jordanCatalog';
import { cleanText, makeSafeId, saveEntity, softDeleteEntity } from '../lib/firestoreService';
import { canSoftDelete } from '../lib/permissions';
import { ConfirmActionModal, EmptyState, inputClass, labelClass, Modal, StatusLabel } from '../components/UiPrimitives';

interface TasksViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
  onRefresh: () => Promise<void>;
}

export const TasksView: React.FC<TasksViewProps> = ({ user, data, onRefresh }) => {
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
    if (!title.trim()) return;
    setSaving(true);
    try {
      const isNew = !editingTask;
      const id = editingTask?.id ?? makeSafeId('tsk');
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
          assignedToUserId: assignee.uid,
          assignedToName: cleanText(assignee.fullName, 120),
          assignedByUserId: editingTask?.assignedByUserId ?? user.uid,
          priority,
          dueDate,
          status: isNew ? ('todo' as TaskStatus) : taskStatus,
          isDeleted: editingTask?.isDeleted ?? false,
        },
        isNew,
        isNew ? `إنشاء مهمة: ${title} للمستخدم ${assignee.fullName}` : `تعديل مهمة: ${title}`
      );
      setModalOpen(false);
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const updateTaskStatus = async (task: OfficeTask, nextStatus: TaskStatus) => {
    setSaving(true);
    try {
      await saveEntity(
        user,
        'tasks',
        task.id,
        { ...task, status: nextStatus },
        false,
        `تغيير حالة المهمة «${task.title}» إلى ${TASK_STATUS_LABELS[nextStatus]}`
      );
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await softDeleteEntity(user, 'tasks', deleteTarget.id, deleteTarget.title);
      setDeleteTarget(null);
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 bg-slate-200/70 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
            <button onClick={() => setScopeFilter('all')} className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${scopeFilter === 'all' ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'}`}>
              جميع المهام المصرح بها
            </button>
            <button onClick={() => setScopeFilter('mine')} className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${scopeFilter === 'mine' ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'}`}>
              مهامي فقط
            </button>
          </div>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`${inputClass} w-auto text-xs`}>
            <option value="open">المفتوحة</option>
            <option value="all">الكل</option>
            {Object.entries(TASK_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>

        <button
          onClick={openNewTask}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#1E3A5F] text-white rounded-lg hover:bg-[#162C49] cursor-pointer whitespace-nowrap"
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
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-xs text-slate-500">
                  <th className="py-3 px-4 font-medium">المهمة</th>
                  <th className="py-3 px-4 font-medium">القضية</th>
                  <th className="py-3 px-4 font-medium">المكلّف</th>
                  <th className="py-3 px-4 font-medium">الأولوية</th>
                  <th className="py-3 px-4 font-medium">تاريخ الاستحقاق</th>
                  <th className="py-3 px-4 font-medium">الحالة</th>
                  <th className="py-3 px-4 font-medium">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {tasks.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 dark:text-white">{t.title}</div>
                      {t.description && <div className="text-xs text-slate-500 truncate max-w-md">{t.description}</div>}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-500">{t.caseNumberSnapshot || 'عام'}</td>
                    <td className="py-3 px-4 text-xs">{t.assignedToName || '—'}</td>
                    <td className="py-3 px-4">
                      <StatusLabel
                        tone={t.priority === 'urgent' ? 'danger' : t.priority === 'high' ? 'warning' : 'neutral'}
                        text={TASK_PRIORITY_LABELS[t.priority]}
                      />
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums">{t.dueDate}</td>
                    <td className="py-3 px-4">
                      <select
                        value={t.status}
                        disabled={saving}
                        onChange={(e) => void updateTaskStatus(t, e.target.value as TaskStatus)}
                        className="text-xs px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        {Object.entries(TASK_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => openEditTask(t)}
                          className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          title="تعديل المهمة"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        {canSoftDelete(user) && (
                          <button
                            onClick={() => setDeleteTarget(t)}
                            className="p-1.5 rounded-md text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                            title="نقل إلى سلة المحذوفات"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editingTask ? 'تعديل المهمة' : 'إنشاء مهمة جديدة'}>
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2"><label className={labelClass}>عنوان المهمة *</label><input type="text" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} /></div>
            <div>
              <label className={labelClass}>المكلّف بالتنفيذ</label>
              <select value={assignedToUserId} onChange={(e) => setAssignedToUserId(e.target.value)} className={inputClass}>
                {activeUsers.map((u) => <option key={u.uid} value={u.uid}>{u.fullName}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>القضية المرتبطة (اختياري)</label>
              <select value={caseId} onChange={(e) => setCaseId(e.target.value)} className={inputClass}>
                <option value="">مهمة إدارية عامة</option>
                {activeCases.map((c) => <option key={c.id} value={c.id}>{c.caseNumber} — {c.title}</option>)}
              </select>
            </div>
            <div>
              <label className={labelClass}>الأولوية</label>
              <select value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)} className={inputClass}>
                {Object.entries(TASK_PRIORITY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div><label className={labelClass}>تاريخ الاستحقاق *</label><input type="date" required value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={`${inputClass} font-mono`} /></div>
            {editingTask && (
              <div className="sm:col-span-2">
                <label className={labelClass}>الحالة</label>
                <select value={taskStatus} onChange={(e) => setTaskStatus(e.target.value as TaskStatus)} className={inputClass}>
                  {Object.entries(TASK_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
            )}
            <div className="sm:col-span-2"><label className={labelClass}>تفاصيل المهمة</label><textarea rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} /></div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">إلغاء</button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium bg-[#1E3A5F] text-white rounded-lg cursor-pointer">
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
