import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Briefcase,
  Calculator,
  ExternalLink,
  FilePenLine,
  FileSignature,
  LayoutGrid,
  MessageSquareText,
  Scale,
} from 'lucide-react';
import type { ModuleNavigationOptions, OfficeDataBundle, UserProfile } from '../types/legal';
import type { Law2DraftInput } from '../law2/docGenerator';
import { MOJ_SERVICE_TRACK_META } from '../law2/mojCatalog';
import type { MojServiceTrack } from '../law2/types';
import { DocStudioView } from '../law2/components/DocStudioView';
import { ContractTemplatesView } from '../law2/components/ContractTemplatesView';
import { SmsParserView } from '../law2/components/SmsParserView';
import { ManualsAndFeesView } from '../law2/components/ManualsAndFeesView';
import { inputClass } from '../components/UiPrimitives';

type MojPortalTab = 'overview' | 'studio' | 'contracts' | 'parser' | 'manuals';

interface MojPortalViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
  onRefresh: () => Promise<void>;
  navIntent?: ModuleNavigationOptions | null;
  navIntentNonce?: number;
  onSyncSubmenu?: (tab: MojPortalTab) => void;
}

const TRACK_KEYS: MojServiceTrack[] = [
  'civil_lawsuit',
  'execution_case',
  'pleading_submission',
  'appeal_filing',
  'civil_motion',
  'judgment_tarseem',
  'notary_notifications',
];

export const MojPortalView: React.FC<MojPortalViewProps> = ({
  user,
  data,
  onRefresh,
  navIntent,
  navIntentNonce = 0,
  onSyncSubmenu,
}) => {
  const [activeTab, setActiveTab] = useState<MojPortalTab>('overview');
  const [selectedQuickCaseId, setSelectedQuickCaseId] = useState('');
  const [studioPreload, setStudioPreload] = useState<Partial<Law2DraftInput> | null>(null);
  const [preloadedCaseId, setPreloadedCaseId] = useState<string | null>(null);
  const lastHandledNonceRef = useRef(0);

  useEffect(() => {
    if (!navIntentNonce || !navIntent || navIntentNonce === lastHandledNonceRef.current) return;
    lastHandledNonceRef.current = navIntentNonce;

    if (navIntent.mojPreloadCaseId) {
      setPreloadedCaseId(navIntent.mojPreloadCaseId);
    }
    if (navIntent.mojTrack) {
      setStudioPreload({ track: navIntent.mojTrack });
    }
    if (navIntent.mojTab) {
      setActiveTab(navIntent.mojTab);
    } else if (navIntent.mojPreloadCaseId || navIntent.mojTrack) {
      setActiveTab('studio');
    } else {
      setActiveTab('overview');
    }
  }, [navIntentNonce, navIntent]);

  const activeCases = useMemo(
    () => data.cases.filter((c) => !c.isDeleted && !['closed', 'archived'].includes(c.status)),
    [data.cases]
  );

  const openDeadlinesCount = useMemo(
    () =>
      data.procedures.filter(
        (p) => !p.isDeleted && !['completed', 'cancelled'].includes(p.status) && p.isStatutoryDeadline
      ).length,
    [data.procedures]
  );

  const switchTab = (nextTab: MojPortalTab) => {
    setActiveTab(nextTab);
    onSyncSubmenu?.(nextTab);
  };

  const handleLaunchCaseInStudio = (caseId: string) => {
    if (!caseId) return;
    setPreloadedCaseId(caseId);
    switchTab('studio');
  };

  const handleStartTrack = (track: MojServiceTrack) => {
    setStudioPreload({ track });
    switchTab('studio');
  };

  const handleSendSmsToStudio = (preload: Partial<Law2DraftInput>) => {
    setStudioPreload(preload);
    switchTab('studio');
  };

  const tabs: Array<{ id: MojPortalTab; label: string; icon: typeof LayoutGrid }> = [
    { id: 'overview', label: 'النظرة العامة', icon: LayoutGrid },
    { id: 'studio', label: 'مولّد اللوائح والمدقق', icon: FilePenLine },
    { id: 'contracts', label: 'قوالب العقود والإنذارات', icon: FileSignature },
    { id: 'parser', label: 'محوّل رسائل المحاكم', icon: MessageSquareText },
    { id: 'manuals', label: 'حاسبة الرسوم والأدلة (10)', icon: BookOpen },
  ];

  return (
    <div className="space-y-6">
      {/* Unified Sub-navigation Ribbon */}
      <div className="clay-card p-3 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl clay-seal-badge flex items-center justify-center shrink-0">
            <Scale className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-bold text-[#2C2422] dark:text-[#F5EDE4] truncate">
              بوابة العدل واللوائح الإلكترونية
            </h1>
            <p className="text-xs text-[#6E5F5A] dark:text-[#B6A69E] truncate">
              {activeCases.length} قضية نشطة قابلة للاستيراد · {openDeadlinesCount} مهلة حتمية مفتوحة · ربط مباشر بخدمات وزارة العدل الأردنية
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="أقسام بوابة العدل">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => switchTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl transition-all whitespace-nowrap cursor-pointer ${
                  active
                    ? 'clay-btn-primary'
                    : 'clay-recessed text-[#5E4E4A] dark:text-[#D5C3B8] hover:brightness-95'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* General Overview Hub (shown when clicking "بوابة العدل واللوائح" directly) */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Quick Office Case Bridge */}
          <div className="clay-card p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-bold text-[#2C2422] dark:text-[#F5EDE4]">
                <Briefcase className="w-4 h-4 text-[#9E4735] dark:text-[#D2A35A]" />
                <span>ربط فوري بقضية من مكتبك</span>
              </div>
              <p className="text-xs text-[#6E5F5A] dark:text-[#B6A69E]">
                اختر أي قضية قائمة لسحب بيانات الموكل والخصم والوكالة والمحكمة تلقائياً إلى مولّد اللوائح دون إعادة كتابة.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0 lg:min-w-[420px]">
              <select
                value={selectedQuickCaseId}
                onChange={(e) => setSelectedQuickCaseId(e.target.value)}
                className={`${inputClass} flex-1 text-xs`}
                aria-label="اختيار قضية للبدء بها"
              >
                <option value="">اختر قضية من قضايا المكتب ({activeCases.length})...</option>
                {activeCases.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.caseNumber} — {c.clientNameSnapshot} ({c.title})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!selectedQuickCaseId}
                onClick={() => handleLaunchCaseInStudio(selectedQuickCaseId)}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold clay-btn-primary rounded-xl whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                <span>بدء لائحة للقضية</span>
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 3 Main Feature Launch Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="clay-card p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2.5">
                <div className="w-11 h-11 rounded-2xl clay-seal-badge flex items-center justify-center">
                  <FilePenLine className="w-5 h-5" />
                </div>
                <h2 className="text-base font-bold text-[#2C2422] dark:text-[#F5EDE4]">
                  مولّد اللوائح والمدقق
                </h2>
                <p className="text-xs text-[#5E4E4A] dark:text-[#B6A69E] leading-relaxed">
                  إعداد اللوائح الرسمية لـ 7 مسارات قضائية (صلح وبداية، تنفيذ، استئناف، طلبات مستعجلة، ترسيم، كف طلب) مع فاحص الجاهزية قبل الرفع وتصدير Word وتحسين الصياغة بالذكاء الاصطناعي.
                </p>
              </div>
              <button
                type="button"
                onClick={() => switchTab('studio')}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-xs font-semibold clay-btn-primary rounded-xl cursor-pointer"
              >
                <span>فتح مولّد اللوائح</span>
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="clay-card p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2.5">
                <div className="w-11 h-11 rounded-2xl clay-bronze-badge flex items-center justify-center">
                  <MessageSquareText className="w-5 h-5" />
                </div>
                <h2 className="text-base font-bold text-[#2C2422] dark:text-[#F5EDE4]">
                  محوّل رسائل المحاكم
                </h2>
                <p className="text-xs text-[#5E4E4A] dark:text-[#B6A69E] leading-relaxed">
                  ألصق أي رسالة نصية من المحكمة أو نص نتيجة الاستعلام الإلكتروني لاستخراج رقم الدعوى والموعد وفاتورة eFAWATEERcom والمهلة الحتمية، وحفظها مباشرة في جلسات أو إجراءات مكتبك.
                </p>
              </div>
              <button
                type="button"
                onClick={() => switchTab('parser')}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-xs font-semibold clay-btn-primary rounded-xl cursor-pointer"
              >
                <span>فتح محوّل الرسائل</span>
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="clay-card p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2.5">
                <div className="w-11 h-11 rounded-2xl clay-recessed flex items-center justify-center text-[#9E4735] dark:text-[#E2B976]">
                  <Calculator className="w-5 h-5" />
                </div>
                <h2 className="text-base font-bold text-[#2C2422] dark:text-[#F5EDE4]">
                  حاسبة الرسوم والأدلة (10)
                </h2>
                <p className="text-xs text-[#5E4E4A] dark:text-[#B6A69E] leading-relaxed">
                  احسب رسوم المحاكم الاسترشادية بالدينار الأردني ومواعيد الطعون الحتمية مع ترحيل العطل، وتصفح الأدلة العشرة الرسمية لوزارة العدل وشروطها مع إطلاق أي طلب بضغطة واحدة.
                </p>
              </div>
              <button
                type="button"
                onClick={() => switchTab('manuals')}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-xs font-semibold clay-btn-primary rounded-xl cursor-pointer"
              >
                <span>فتح الحاسبة والأدلة</span>
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 7 Service Tracks Quick Launcher */}
          <div className="clay-card p-5 space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#2C2422] dark:text-[#F5EDE4]">
                بدء سريع حسب نوع الخدمة القضائية
              </h3>
              <span className="text-[11px] text-[#6E5F5A] dark:text-[#B6A69E]">
                اضغط على أي مسار للانتقال مباشرة إلى المسودة والمدقق الخاص به
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {TRACK_KEYS.map((trackKey) => {
                const meta = MOJ_SERVICE_TRACK_META[trackKey];
                return (
                  <button
                    key={trackKey}
                    type="button"
                    onClick={() => handleStartTrack(trackKey)}
                    className="p-3 rounded-xl clay-recessed hover:brightness-95 text-right transition-all cursor-pointer flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#2C2422] dark:text-[#F5EDE4] truncate">
                        {meta.shortTitle}
                      </div>
                      <div className="text-[11px] text-[#6E5F5A] dark:text-[#B6A69E] truncate mt-0.5">
                        {meta.defaultPartyRole}
                      </div>
                    </div>
                    <ArrowLeft className="w-3.5 h-3.5 text-[#9E4735] dark:text-[#D2A35A] shrink-0" />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Direct Official MOJ Portals */}
          <div className="clay-card p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#2C2422] dark:text-[#F5EDE4]">
              روابط بوابات وزارة العدل الأردنية المباشرة
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <a
                href="https://old-services.moj.gov.jo/services?id=1"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between gap-2 px-4 py-3 rounded-xl clay-btn-secondary text-xs font-semibold"
              >
                <span>بوابة خدمات المحامين الإلكترونية</span>
                <ExternalLink className="w-3.5 h-3.5 text-[#9E4735] dark:text-[#D2A35A] shrink-0" />
              </a>
              <a
                href="https://old-services.moj.gov.jo/Search"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between gap-2 px-4 py-3 rounded-xl clay-btn-secondary text-xs font-semibold"
              >
                <span>الاستعلام الإلكتروني عن الدعاوى</span>
                <ExternalLink className="w-3.5 h-3.5 text-[#9E4735] dark:text-[#D2A35A] shrink-0" />
              </a>
              <a
                href="https://moj.gov.jo/AR/ListDetails/%D8%AE%D8%AF%D9%85%D8%A7%D8%AA_%D9%85%D8%AD%D8%A7%D9%83%D9%85/2303/9"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between gap-2 px-4 py-3 rounded-xl clay-btn-secondary text-xs font-semibold"
              >
                <span>دليل شروط ورسوم خدمات المحاكم</span>
                <ExternalLink className="w-3.5 h-3.5 text-[#9E4735] dark:text-[#D2A35A] shrink-0" />
              </a>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'studio' && (
        <DocStudioView
          officeUser={user}
          officeData={data}
          preloadedInput={studioPreload}
          onClearPreload={() => setStudioPreload(null)}
          preloadedCaseId={preloadedCaseId}
          onClearPreloadedCaseId={() => setPreloadedCaseId(null)}
        />
      )}

      {activeTab === 'contracts' && (
        <ContractTemplatesView user={user} data={data} />
      )}

      {activeTab === 'parser' && (
        <SmsParserView
          officeUser={user}
          officeData={data}
          onOfficeDataMutated={onRefresh}
          onSendToStudio={handleSendSmsToStudio}
        />
      )}

      {activeTab === 'manuals' && (
        <ManualsAndFeesView
          onStartFiling={handleStartTrack}
          officeUser={user}
          officeData={data}
          onOfficeDataMutated={onRefresh}
        />
      )}
    </div>
  );
};
