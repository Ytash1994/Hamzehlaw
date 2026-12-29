import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Briefcase,
  Users,
  UserX,
  FileSignature,
  FileText,
  Calendar,
  Banknote,
  X,
  ArrowUpLeft,
} from 'lucide-react';
import type { ModuleId, OfficeDataBundle, UserProfile } from '../types/legal';
import {
  CASE_STATUS_LABELS,
  FINANCIAL_TYPE_LABELS,
  formatIsoDate,
  formatJod,
  normalizeArabic,
} from '../lib/jordanCatalog';
import { useCalendarMode } from '../hooks/useCalendarMode';
import { canAccessModule } from '../lib/permissions';

interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
  user: UserProfile;
  data: OfficeDataBundle;
  onSelectModule: (m: ModuleId, options?: import('../types/legal').ModuleNavigationOptions) => void;
  onOpenCase: (caseId: string) => void;
}

interface SearchHit {
  id: string;
  group: string;
  title: string;
  subtitle: string;
  badge?: string;
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  open,
  onClose,
  user,
  data,
  onSelectModule,
  onOpenCase,
}) => {
  const [calendarMode] = useCalendarMode();
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const results = useMemo<SearchHit[]>(() => {
    const q = normalizeArabic(query);
    if (!q || q.length < 2) return [];
    const hits: SearchHit[] = [];

    if (canAccessModule(user, 'cases')) {
      for (const c of data.cases) {
        if (c.isDeleted) continue;
        const extraClients = (c.additionalClientNamesSnapshot ?? []).join(' ');
        const hay = normalizeArabic(
          `${c.caseNumber} ${c.internalFileNumber} ${c.title} ${c.courtName} ${c.clientNameSnapshot} ${extraClients} ${c.factsSummary ?? ''}`
        );
        if (hay.includes(q)) {
          hits.push({
            id: `case-${c.id}`,
            group: 'القضايا',
            title: `${c.caseNumber} — ${c.title}`,
            subtitle: `${c.courtName} · الموكل: ${c.clientNameSnapshot}${c.additionalClientNamesSnapshot?.length ? ` (+${c.additionalClientNamesSnapshot.length})` : ''}`,
            badge: CASE_STATUS_LABELS[c.status],
            icon: Briefcase,
            onSelect: () => {
              onOpenCase(c.id);
              onClose();
            },
          });
        }
        if (hits.length >= 25) break;
      }
    }

    if (canAccessModule(user, 'clients')) {
      for (const cl of data.clients) {
        if (cl.isDeleted) continue;
        const hay = normalizeArabic(
          `${cl.fullName} ${cl.clientCode} ${cl.nationalOrCommercialId ?? ''} ${cl.phone ?? ''} ${cl.email ?? ''} ${cl.representativeName ?? ''}`
        );
        if (hay.includes(q)) {
          hits.push({
            id: `client-${cl.id}`,
            group: 'الموكلون',
            title: cl.fullName,
            subtitle: cl.phone ? `${cl.clientCode} · هاتف: ${cl.phone}` : cl.clientCode,
            icon: Users,
            onSelect: () => {
              onSelectModule('clients', { clientsTab: 'clients', submenuKey: 'clients:list' });
              onClose();
            },
          });
        }
      }

      if (user.role !== 'accountant') {
        for (const op of data.opponents) {
          if (op.isDeleted) continue;
          const hay = normalizeArabic(
            `${op.fullName} ${op.nationalOrCommercialId ?? ''} ${op.opposingLawyerName ?? ''} ${op.phone ?? ''}`
          );
          if (hay.includes(q)) {
            hits.push({
              id: `opp-${op.id}`,
              group: 'الخصوم',
              title: op.fullName,
              subtitle: op.opposingLawyerName ? `وكيل الخصم: ${op.opposingLawyerName}` : 'مسجّل في سجل الخصوم',
              icon: UserX,
              onSelect: () => {
                onSelectModule('clients', { clientsTab: 'opponents', submenuKey: 'clients:opponents' });
                onClose();
              },
            });
          }
        }
      }
    }

    if (canAccessModule(user, 'hearings')) {
      for (const h of data.hearings) {
        if (h.isDeleted) continue;
        const hay = normalizeArabic(
          `${h.purpose} ${h.caseNumberSnapshot ?? ''} ${h.caseTitleSnapshot ?? ''} ${h.courtNameSnapshot ?? ''} ${h.hearingDate}`
        );
        if (hay.includes(q)) {
          hits.push({
            id: `hrg-${h.id}`,
            group: 'الجلسات',
            title: `${formatIsoDate(h.hearingDate, calendarMode)} (${h.hearingTime}) — ${h.purpose}`,
            subtitle: `${h.caseNumberSnapshot || ''} ${h.courtNameSnapshot ? `· ${h.courtNameSnapshot}` : ''}`,
            icon: Calendar,
            onSelect: () => {
              if (h.caseId && canAccessModule(user, 'cases')) {
                onOpenCase(h.caseId);
              } else {
                onSelectModule('hearings');
              }
              onClose();
            },
          });
        }
      }
    }

    if (canAccessModule(user, 'poa')) {
      for (const p of data.poas) {
        if (p.isDeleted) continue;
        const hay = normalizeArabic(`${p.poaNumber} ${p.clientNameSnapshot} ${p.notaryOffice} ${p.scopeSummary}`);
        if (hay.includes(q)) {
          hits.push({
            id: `poa-${p.id}`,
            group: 'الوكالات',
            title: `وكالة رقم ${p.poaNumber} — ${p.clientNameSnapshot}`,
            subtitle: `${p.notaryOffice} · تاريخ الإصدار: ${formatIsoDate(p.issueDate, calendarMode)}`,
            icon: FileSignature,
            onSelect: () => {
              onSelectModule('poa');
              onClose();
            },
          });
        }
      }
    }

    if (canAccessModule(user, 'documents')) {
      for (const d of data.documents) {
        if (d.isDeleted) continue;
        const hay = normalizeArabic(
          `${d.title} ${d.caseNumberSnapshot ?? ''} ${d.fileName ?? ''} ${d.storagePathOrUrl ?? ''} ${d.extractedTextSummary ?? ''}`
        );
        if (hay.includes(q)) {
          hits.push({
            id: `doc-${d.id}`,
            group: 'المستندات',
            title: d.title,
            subtitle: d.caseNumberSnapshot ? `قضية رقم ${d.caseNumberSnapshot}` : 'مستند عام في الأرشيف',
            icon: FileText,
            onSelect: () => {
              if (d.caseId && canAccessModule(user, 'cases')) {
                onOpenCase(d.caseId);
              } else {
                onSelectModule('documents');
              }
              onClose();
            },
          });
        }
      }
    }

    if (canAccessModule(user, 'finances')) {
      for (const f of data.financialEntries) {
        if (f.isDeleted) continue;
        const hay = normalizeArabic(
          `${f.description} ${f.receiptNumber ?? ''} ${f.clientNameSnapshot ?? ''} ${f.caseNumberSnapshot ?? ''}`
        );
        if (hay.includes(q)) {
          hits.push({
            id: `fin-${f.id}`,
            group: 'المالية',
            title: `${FINANCIAL_TYPE_LABELS[f.entryType]} — ${formatJod(f.amountJod)}`,
            subtitle: `${f.clientNameSnapshot || 'مصروف مكتب'} · ${f.description}`,
            badge: f.receiptNumber ? `#${f.receiptNumber}` : formatIsoDate(f.entryDate, calendarMode),
            icon: Banknote,
            onSelect: () => {
              onSelectModule('finances');
              onClose();
            },
          });
        }
      }
    }

    const perGroupCount = new Map<string, number>();
    const balanced: SearchHit[] = [];
    for (const hit of hits) {
      const count = perGroupCount.get(hit.group) ?? 0;
      if (count >= 6) continue;
      perGroupCount.set(hit.group, count + 1);
      balanced.push(hit);
      if (balanced.length >= 30) break;
    }
    return balanced;
  }, [query, user, data, onOpenCase, onSelectModule, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#1F1715]/55 backdrop-blur-[2px] flex items-start justify-center p-4 pt-16 sm:pt-24 no-print"
      onClick={onClose}
      dir="rtl"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="البحث الشامل في سجلات المكتب"
        className="w-full max-w-2xl clay-card overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10">
          <Search className="w-5 h-5 text-[#9E4735] dark:text-[#DF8671] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث في القضايا، الموكلين، الخصوم، الوكالات، المستندات، الجلسات، أو أرقام السندات..."
            className="flex-1 bg-transparent text-sm text-[#2C2422] dark:text-[#F5EDE4] placeholder:text-[#96837B] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-[#7E6D67] hover:text-[#2C2422] dark:hover:text-[#F5EDE4] hover:bg-[#EFE4D8] dark:hover:bg-[#2F2731] cursor-pointer"
            aria-label="إغلاق البحث"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto divide-y divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10">
          {query.trim().length < 2 ? (
            <div className="p-8 text-center text-xs text-[#6E5F5A] dark:text-[#B6A69E] space-y-2">
              <p className="font-semibold text-[#3E322F] dark:text-[#E5D5CC]">
                اكتب حرفين على الأقل للبحث الفوري في كامل سجلات مكتب المحامي حمزه الشرعة
              </p>
              <p>يدعم البحث العربي الذكي (تجاهل الهمزات والتاء المربوطة) وأرقام القضايا والهواتف والسندات.</p>
            </div>
          ) : results.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#6E5F5A] dark:text-[#B6A69E]">
              لم يتم العثور على نتائج مطابقة لعبارة «{query}».
            </div>
          ) : (
            results.map((hit) => {
              const Icon = hit.icon;
              return (
                <button
                  key={hit.id}
                  type="button"
                  onClick={hit.onSelect}
                  className="w-full text-right px-4 py-3 hover:bg-[#EFE4D8]/65 dark:hover:bg-[#2F2731]/65 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-xl clay-recessed text-[#9E4735] dark:text-[#DF8671] flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-semibold text-[#9E4735] dark:text-[#DF8671] shrink-0">
                          {hit.group} ·
                        </span>
                        <span className="text-xs font-semibold text-[#2C2422] dark:text-[#F5EDE4] truncate">
                          {hit.title}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#6E5F5A] dark:text-[#B6A69E] truncate mt-0.5">
                        {hit.subtitle}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {hit.badge && (
                      <span className="text-[11px] text-[#6E5F5A] dark:text-[#B6A69E] tabular-nums">
                        {hit.badge}
                      </span>
                    )}
                    <ArrowUpLeft className="w-3.5 h-3.5 text-[#9E8B83]" />
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2.5 bg-[#EFE4D8]/60 dark:bg-[#1A161C] border-t border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 flex items-center justify-between text-[11px] text-[#6E5F5A] dark:text-[#B6A69E]">
          <span>اختصار البحث السريع: Ctrl + K</span>
          <span className="tabular-nums">{results.length > 0 ? `${results.length} نتيجة` : 'ESC للإغلاق'}</span>
        </div>
      </div>
    </div>
  );
};
