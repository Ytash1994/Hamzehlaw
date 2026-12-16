import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  ArrowRight,
  BookOpen,
  ExternalLink,
  FilePenLine,
  Menu,
  MessageSquareText,
  Moon,
  Scale,
  Sun,
  X,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { bootstrapOrLoadUserProfile, loadOfficeDataSlices } from '../lib/firestoreService';
import type { OfficeDataBundle, UserProfile } from '../types/legal';
import type { Law2DraftInput } from './docGenerator';
import type { MojServiceTrack } from './types';
import { DocStudioView } from './components/DocStudioView';
import { SmsParserView } from './components/SmsParserView';
import { ManualsAndFeesView } from './components/ManualsAndFeesView';

type Law2Tab = 'studio' | 'parser' | 'manuals';

const TAB_LABELS: Record<Law2Tab, string> = {
  studio: 'مولّد اللوائح والمدقق قبل الرفع',
  parser: 'محوّل رسائل المحاكم والاستعلام',
  manuals: 'حاسبة الرسوم والأدلة العشرة',
};

export function Law2App() {
  const [activeTab, setActiveTab] = useState<Law2Tab>('studio');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [studioPreload, setStudioPreload] = useState<Partial<Law2DraftInput> | null>(null);

  // Silent optional connection to the office's Firebase session (zero touch if not signed in)
  const [officeUser, setOfficeUser] = useState<UserProfile | null>(null);
  const [officeData, setOfficeData] = useState<OfficeDataBundle | null>(null);

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('maktabi_theme') === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem('maktabi_theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('maktabi_theme', 'light');
    }
  }, [darkMode]);

  useEffect(() => {
    document.title = 'Law2 — استوديو لوائح وإشعارات وزارة العدل الأردنية';
    return () => {
      document.title = 'مكتبي القانوني — مكتب المحامي حمزه الشرعة';
    };
  }, []);

  const refreshOfficeConnection = useCallback(async (profile: UserProfile) => {
    try {
      const partial = await loadOfficeDataSlices(profile, [
        'settings',
        'cases',
        'clients',
        'opponents',
        'poas',
        'judgments',
      ]);
      setOfficeData({
        settings: partial.settings ?? null,
        backupStatus: null,
        users: [],
        invites: [],
        clients: partial.clients ?? [],
        opponents: partial.opponents ?? [],
        cases: partial.cases ?? [],
        hearings: [],
        procedures: [],
        documents: [],
        judgments: partial.judgments ?? [],
        caseNotes: [],
        timeline: [],
        poas: partial.poas ?? [],
        tasks: [],
        financialEntries: [],
        aiInteractions: [],
        auditLogs: [],
      });
    } catch {
      // Standalone mode still works cleanly if Firestore read fails
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      if (!fbUser) {
        setOfficeUser(null);
        setOfficeData(null);
        return;
      }
      void (async () => {
        try {
          const { profile } = await bootstrapOrLoadUserProfile(fbUser);
          if (profile) {
            setOfficeUser(profile);
            await refreshOfficeConnection(profile);
          }
        } catch {
          setOfficeUser(null);
          setOfficeData(null);
        }
      })();
    });
    return () => unsub();
  }, [refreshOfficeConnection]);

  const handleOpenTrackInStudio = (track: MojServiceTrack) => {
    setStudioPreload({ track });
    setActiveTab('studio');
  };

  const handleSendSmsToStudio = (preload: Partial<Law2DraftInput>) => {
    setStudioPreload(preload);
    setActiveTab('studio');
  };

  const navItems: Array<{ id: Law2Tab; label: string; icon: typeof FilePenLine }> = [
    { id: 'studio', label: 'مولّد اللوائح والمدقق', icon: FilePenLine },
    { id: 'parser', label: 'محوّل رسائل المحاكم', icon: MessageSquareText },
    { id: 'manuals', label: 'الرسوم والأدلة (10)', icon: BookOpen },
  ];

  return (
    <div
      className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 flex"
      dir="rtl"
    >
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/50 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`no-print fixed lg:sticky top-0 right-0 z-40 h-screen w-[264px] shrink-0 bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 flex flex-col transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : 'translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#143354] text-amber-300 flex items-center justify-center shrink-0">
              <Scale className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                Law2 · استوديو العدل
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {officeUser
                  ? `متصل بقضايا مكتبك (${officeData?.cases.filter((c) => !c.isDeleted).length ?? 0})`
                  : 'وضع مستقل جاهز للاستخدام'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            aria-label="إغلاق القائمة"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setSidebarOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#143354] text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}

          <div className="pt-4 mt-4 border-t border-slate-200 dark:border-slate-800 space-y-1">
            <p className="px-3 text-[11px] font-semibold text-slate-400 dark:text-slate-500 mb-1.5">
              بوابات وزارة العدل الرسمية
            </p>
            <a
              href="https://old-services.moj.gov.jo/services?id=1"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between px-3 py-2 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
            >
              <span>خدمات المحامين الإلكترونية</span>
              <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            </a>
            <a
              href="https://old-services.moj.gov.jo/Search"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between px-3 py-2 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
            >
              <span>الاستعلام عن الدعاوى</span>
              <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            </a>
            <a
              href="https://moj.gov.jo/AR/ListDetails/%D8%AE%D8%AF%D9%85%D8%A7%D8%AA_%D9%85%D8%AD%D8%A7%D9%83%D9%85/2303/9"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between px-3 py-2 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
            >
              <span>شروط ورسوم خدمات المحاكم</span>
              <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            </a>
          </div>
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{darkMode ? 'الوضع النهاري' : 'الوضع الليلي'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              window.history.pushState(null, '', '/');
              window.dispatchEvent(new PopStateEvent('popstate'));
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            <span>العودة للنظام الرئيسي (مكتبي)</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Strict 3-Zone Top Bar */}
        <header className="no-print sticky top-0 z-20 h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 dark:text-slate-300 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="فتح القائمة"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-sm font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap truncate">
              Law2 / {TAB_LABELS[activeTab]}
            </span>
          </div>

          <div className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-600 dark:text-slate-400">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activeTab === item.id
                    ? 'text-slate-950 dark:text-white font-semibold underline underline-offset-8 decoration-2 decoration-[#143354] dark:decoration-amber-400'
                    : 'hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="shrink-0">
            <a
              href="https://old-services.moj.gov.jo/services?id=1"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#143354] hover:bg-[#0F2740] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              بوابة وزارة العدل
            </a>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {activeTab === 'studio' && (
            <DocStudioView
              officeUser={officeUser}
              officeData={officeData}
              preloadedInput={studioPreload}
              onClearPreload={() => setStudioPreload(null)}
            />
          )}

          {activeTab === 'parser' && (
            <SmsParserView
              officeUser={officeUser}
              officeData={officeData}
              onOfficeDataMutated={async () => {
                if (officeUser) await refreshOfficeConnection(officeUser);
              }}
              onSendToStudio={handleSendSmsToStudio}
            />
          )}

          {activeTab === 'manuals' && (
            <ManualsAndFeesView onStartFiling={handleOpenTrackInStudio} />
          )}
        </main>
      </div>
    </div>
  );
}
