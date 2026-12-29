import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Calendar,
  AlertTriangle,
  FileSignature,
  CheckSquare,
  HardDriveDownload,
  Trash2,
} from 'lucide-react';
import type { ModuleId, OfficeDataBundle, UserProfile } from '../types/legal';
import { formatIsoDate, todayIso } from '../lib/jordanCatalog';
import { useCalendarMode } from '../hooks/useCalendarMode';
import { canAccessModule } from '../lib/permissions';

interface NotificationsPopoverProps {
  user: UserProfile;
  data: OfficeDataBundle;
  onSelectModule: (m: ModuleId, options?: { settingsTab?: 'general' | 'trash' | 'backup' }) => void;
  onOpenCase: (caseId: string) => void;
}

interface AlertItem {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  detail: string;
  dateLabel?: string;
  icon: React.ComponentType<{ className?: string }>;
  onClick: () => void;
}

function addDaysIso(baseIso: string, days: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export const NotificationsPopover: React.FC<NotificationsPopoverProps> = ({
  user,
  data,
  onSelectModule,
  onOpenCase,
}) => {
  const [calendarMode] = useCalendarMode();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const alerts = useMemo<AlertItem[]>(() => {
    const list: AlertItem[] = [];
    const today = todayIso();
    const in3Days = addDaysIso(today, 3);
    const in30Days = addDaysIso(today, 30);

    // 1. Overdue or imminent statutory deadlines / open procedures
    if (canAccessModule(user, 'procedures')) {
      for (const p of data.procedures) {
        if (p.isDeleted || ['completed', 'cancelled'].includes(p.status)) continue;
        if (p.dueDate < today) {
          list.push({
            id: `proc-over-${p.id}`,
            severity: 'critical',
            title: `إجراء متأخر: ${p.title}`,
            detail: `${p.caseNumberSnapshot ? `قضية ${p.caseNumberSnapshot} · ` : ''}${p.isStatutoryDeadline ? 'مدة قانونية حتمية' : 'موعد مستحق'}`,
            dateLabel: p.dueDate,
            icon: AlertTriangle,
            onClick: () => {
              if (p.caseId && canAccessModule(user, 'cases')) onOpenCase(p.caseId);
              else onSelectModule('procedures');
              setOpen(false);
            },
          });
        } else if (p.dueDate <= in3Days && p.isStatutoryDeadline) {
          list.push({
            id: `proc-soon-${p.id}`,
            severity: 'critical',
            title: `مدة قانونية قريبة: ${p.title}`,
            detail: `${p.caseNumberSnapshot ? `قضية ${p.caseNumberSnapshot} · ` : ''}تنتهي خلال 72 ساعة`,
            dateLabel: p.dueDate,
            icon: AlertTriangle,
            onClick: () => {
              if (p.caseId && canAccessModule(user, 'cases')) onOpenCase(p.caseId);
              else onSelectModule('procedures');
              setOpen(false);
            },
          });
        }
      }
    }

    // 2. Upcoming hearings within 72 hours
    if (canAccessModule(user, 'hearings')) {
      for (const h of data.hearings) {
        if (h.isDeleted || h.status !== 'scheduled') continue;
        if (h.hearingDate >= today && h.hearingDate <= in3Days) {
          list.push({
            id: `hrg-${h.id}`,
            severity: h.hearingDate === today ? 'critical' : 'warning',
            title: `جلسة ${h.hearingDate === today ? 'اليوم' : 'قادمة'}: ${h.caseTitleSnapshot || h.purpose}`,
            detail: `${h.caseNumberSnapshot || ''} · ${h.courtNameSnapshot || 'المحكمة'} · الساعة ${h.hearingTime}`,
            dateLabel: h.hearingDate,
            icon: Calendar,
            onClick: () => {
              if (h.caseId && canAccessModule(user, 'cases')) onOpenCase(h.caseId);
              else onSelectModule('hearings');
              setOpen(false);
            },
          });
        }
      }
    }

    // 3. Expiring or expired active POAs (within 30 days)
    if (canAccessModule(user, 'poa')) {
      for (const poa of data.poas) {
        if (poa.isDeleted || poa.status !== 'active' || !poa.expiryDate) continue;
        if (poa.expiryDate <= in30Days) {
          const expired = poa.expiryDate < today;
          list.push({
            id: `poa-${poa.id}`,
            severity: expired ? 'critical' : 'warning',
            title: `${expired ? 'وكالة منتهية' : 'وكالة تقارب الانتهاء'}: ${poa.clientNameSnapshot}`,
            detail: `وكالة رقم ${poa.poaNumber} · ${poa.notaryOffice}`,
            dateLabel: poa.expiryDate,
            icon: FileSignature,
            onClick: () => {
              onSelectModule('poa');
              setOpen(false);
            },
          });
        }
      }
    }

    // 4. Overdue urgent/high tasks
    if (canAccessModule(user, 'tasks')) {
      const seeAllTasks = user.role === 'owner' || user.role === 'senior_lawyer';
      for (const t of data.tasks) {
        if (t.isDeleted || ['done', 'cancelled'].includes(t.status)) continue;
        if (!seeAllTasks && t.assignedToUserId !== user.uid) continue;
        if (t.dueDate < today && (t.priority === 'urgent' || t.priority === 'high')) {
          list.push({
            id: `task-${t.id}`,
            severity: t.priority === 'urgent' ? 'critical' : 'warning',
            title: `مهمة متأخرة: ${t.title}`,
            detail: `المكلّف: ${t.assignedToName || 'عضو المكتب'}`,
            dateLabel: t.dueDate,
            icon: CheckSquare,
            onClick: () => {
              onSelectModule('tasks');
              setOpen(false);
            },
          });
        }
      }
    }

    // 5. Owner governance reminders (backup > 7 days & overdue trash)
    if (user.role === 'owner') {
      const lastBackup = data.backupStatus?.lastBackupAt || data.settings?.lastBackupAt;
      const lastBackupMs = lastBackup ? new Date(lastBackup).getTime() : Number.NaN;
      const backupOld =
        !lastBackup || Number.isNaN(lastBackupMs) || (Date.now() - lastBackupMs) / (1000 * 60 * 60 * 24) > 7;
      if (backupOld) {
        list.push({
          id: 'gov-backup',
          severity: 'info',
          title: 'تذكير النسخ الاحتياطي المشفّر',
          detail: 'لم يتم أخذ نسخة احتياطية مشفّرة خلال الأيام السبعة الماضية.',
          icon: HardDriveDownload,
          onClick: () => {
            onSelectModule('settings', { settingsTab: 'backup' });
            setOpen(false);
          },
        });
      }

      const retentionDays = data.settings?.trashRetentionDays ?? 30;
      const overdueTrashCount = [
        ...data.clients,
        ...data.cases,
        ...data.documents,
        ...data.financialEntries,
      ].filter((item) => {
        if (!item.isDeleted || !item.deletedAt) return false;
        const ms = new Date(item.deletedAt).getTime();
        if (Number.isNaN(ms)) return false;
        return (Date.now() - ms) / (1000 * 60 * 60 * 24) >= retentionDays;
      }).length;

      if (overdueTrashCount > 0) {
        list.push({
          id: 'gov-trash',
          severity: 'info',
          title: `سجلات في سلة المحذوفات تجاوزت ${retentionDays} يوماً`,
          detail: `يوجد ${overdueTrashCount} سجل جاهز للمراجعة أو الحذف النهائي.`,
          icon: Trash2,
          onClick: () => {
            onSelectModule('settings', { settingsTab: 'trash' });
            setOpen(false);
          },
        });
      }
    }

    const order: Record<AlertItem['severity'], number> = { critical: 0, warning: 1, info: 2 };
    return list.sort((a, b) => order[a.severity] - order[b.severity]);
  }, [user, data, onOpenCase, onSelectModule]);

  const urgentCount = alerts.filter((a) => a.severity === 'critical' || a.severity === 'warning').length;

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="relative p-2 rounded-xl text-[#5E4E4A] dark:text-[#D9C7BE] hover:bg-[#EFE4D8] dark:hover:bg-[#2F2731] transition-colors cursor-pointer"
        title="التنبيهات والمواعيد الحرجة"
        aria-label="التنبيهات والمواعيد الحرجة"
      >
        <Bell className="w-4 h-4" />
        {urgentCount > 0 && (
          <span className="absolute -top-0.5 -left-0.5 min-w-[17px] h-[17px] px-1 rounded-full bg-[#9E4735] text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow-sm">
            {urgentCount > 9 ? '9+' : urgentCount}
          </span>
        )}
      </button>

      {open && (
        <div
          className="fixed inset-x-3 top-16 sm:absolute sm:inset-x-auto sm:left-0 sm:top-auto sm:mt-2 sm:w-96 clay-card z-50 overflow-hidden"
          dir="rtl"
        >
          <div className="px-4 py-3 border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 flex items-center justify-between">
            <div>
              <div className="text-xs font-bold text-[#2C2422] dark:text-[#F5EDE4]">مركز التنبيهات القانونية</div>
              <div className="text-[11px] text-[#574843] dark:text-[#C7B8B0]">
                الجلسات القريبة، المدد الحتمية، والوكالات
              </div>
            </div>
            <span className="text-[11px] font-semibold tabular-nums text-[#9E4735] dark:text-[#DF8671]">
              {alerts.length} تنبيه
            </span>
          </div>

          <div className="max-h-96 overflow-y-auto divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
            {alerts.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#574843] dark:text-[#C7B8B0]">
                لا توجد تنبيهات عاجلة حالياً — جميع المواعيد تحت السيطرة.
              </div>
            ) : (
              alerts.map((alert) => {
                const Icon = alert.icon;
                const badgeStyle =
                  alert.severity === 'critical'
                    ? 'bg-red-100/80 dark:bg-red-950/40 text-red-700 dark:text-red-400'
                    : alert.severity === 'warning'
                      ? 'bg-amber-100/80 dark:bg-amber-950/40 text-amber-800 dark:text-amber-400'
                      : 'clay-recessed text-[#574843] dark:text-[#D9C7BE]';
                return (
                  <button
                    key={alert.id}
                    type="button"
                    onClick={alert.onClick}
                    className="w-full text-right px-4 py-3 hover:bg-[#EFE4D8]/60 dark:hover:bg-[#2F2731]/60 transition-colors flex items-start gap-3 cursor-pointer"
                  >
                    <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${badgeStyle}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#2C2422] dark:text-[#F5EDE4] truncate">
                          {alert.title}
                        </span>
                        {alert.dateLabel && (
                          <span className="text-[10px] tabular-nums text-[#574843] dark:text-[#C7B8B0] shrink-0">
                            {formatIsoDate(alert.dateLabel, calendarMode)}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#574843] dark:text-[#C7B8B0] mt-0.5 truncate">
                        {alert.detail}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
