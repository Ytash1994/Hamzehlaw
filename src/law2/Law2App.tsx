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
    document.title = 'بوابة العدل واللوائح — مكتبي القانوني';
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
      className="min-h-screen clay-canvas-bg text-[#2C2422] dark:text-[#F5EDE4] flex"
      dir="rtl"
    >
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-[#1F1715]/55 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Dark Espresso Sidebar matching main AppShell */}
      <aside
        className={`no-print fixed lg:sticky top-0 right-0 z-40 h-screen w-[264px] shrink-0 clay-sidebar-shell text-[#F5EDE4] flex flex-col transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : 'translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl clay-seal-badge flex items-center justify-center shrink-0">
              <Scale className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-[#FFF9F2] truncate">بوابة العدل واللوائح</div>
              <div className="text-[11px] text-[#D5C3B8] truncate">
                {officeUser
                  ? `متصل بقضايا مكتبك (${officeData?.cases.filter((c) => !c.isDeleted).length ?? 0})`
                  : 'وضع سريع قبل تسجيل الدخول'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1.5 rounded-xl text-[#D5C3B8] hover:bg-white/10"
            aria-label="إغلاق القائمة"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1.5 overflow-y-auto">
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
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                  active
                    ? 'clay-btn-primary text-[#FFFDF9]'
                    : 'text-[#E7D8CE] hover:text-white hover:bg-white/8'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#FFF4E8]' : 'text-[#C9A882]'}`} />
                <span>{item.label}</span>
              </button>
            );
          })}

          <div className="pt-4 mt-4 border-t border-white/10 space-y-1">
            <p className="px-3 text-[11px] font-semibold text-[#A9958C] mb-1.5">
              بوابات وزارة العدل الرسمية
            </p>
            <a
              href="https://old-services.moj.gov.jo/services?id=1"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between px-3 py-2 rounded-xl text-xs text-[#D5C3B8] hover:text-white hover:bg-white/8 transition-colors"
            >
              <span>خدمات المحامين الإلكترونية</span>
              <ExternalLink className="w-3.5 h-3.5 text-[#C9A882] shrink-0" />
            </a>
            <a
              href="https://old-services.moj.gov.jo/Search"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between px-3 py-2 rounded-xl text-xs text-[#D5C3B8] hover:text-white hover:bg-white/8 transition-colors"
            >
              <span>الاستعلام عن الدعاوى</span>
              <ExternalLink className="w-3.5 h-3.5 text-[#C9A882] shrink-0" />
            </a>
            <a
              href="https://moj.gov.jo/AR/ListDetails/%D8%AE%D8%AF%D9%85%D8%A7%D8%AA_%D9%85%D8%AD%D8%A7%D9%83%D9%85/2303/9"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between px-3 py-2 rounded-xl text-xs text-[#D5C3B8] hover:text-white hover:bg-white/8 transition-colors"
            >
              <span>شروط ورسوم خدمات المحاكم</span>
              <ExternalLink className="w-3.5 h-3.5 text-[#C9A882] shrink-0" />
            </a>
          </div>
        </nav>

        <div className="p-3 border-t border-white/10 space-y-2">
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs text-[#F5EDE4] border border-white/15 bg-white/5 rounded-xl hover:bg-white/10 transition-colors whitespace-nowrap cursor-pointer"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5 text-[#D2A35A]" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{darkMode ? 'الوضع الفاتح' : 'الوضع الداكن'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              window.history.pushState(null, '', '/');
              window.dispatchEvent(new PopStateEvent('popstate'));
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold clay-btn-primary rounded-xl whitespace-nowrap cursor-pointer"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            <span>العودة إلى مكتبي القانوني</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="no-print sticky top-0 z-20 h-14 bg-[#FBF7F2]/90 dark:bg-[#221D24]/90 backdrop-blur-md border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 px-4 sm:px-6 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 text-[#4E3F3B] dark:text-[#DFD1C8] rounded-xl hover:bg-[#EFE4D8] dark:hover:bg-[#2F2731]"
              aria-label="فتح القائمة"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-sm font-bold text-[#2C2422] dark:text-[#F5EDE4] whitespace-nowrap truncate">
              بوابة العدل واللوائح / {TAB_LABELS[activeTab]}
            </span>
          </div>

          <div className="hidden md:flex items-center gap-6 text-xs font-medium text-[#6E5F5A] dark:text-[#B6A69E]">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activeTab === item.id
                    ? 'text-[#2C2422] dark:text-white font-bold underline underline-offset-8 decoration-2 decoration-[#9E4735] dark:decoration-[#D2A35A]'
                    : 'hover:text-[#2C2422] dark:hover:text-[#F5EDE4]'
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
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold clay-btn-primary rounded-xl whitespace-nowrap shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              بوابة وزارة العدل
            </a>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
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
