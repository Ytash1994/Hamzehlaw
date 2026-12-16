import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  Briefcase,
  Calendar,
  Scale,
  FileText,
  FileSignature,
  CheckSquare,
  Banknote,
  BarChart3,
  UserCog,
  Sparkles,
  ShieldCheck,
  Settings,
  Menu,
  X,
  LogOut,
  Sun,
  Moon,
  Download,
  WifiOff,
  RefreshCw,
  Search,
} from 'lucide-react';
import type { ModuleId, OfficeDataBundle, UserProfile } from '../types/legal';
import { canAccessModule } from '../lib/permissions';
import { PROFESSIONAL_RANK_LABELS, USER_ROLE_LABELS } from '../lib/jordanCatalog';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { GlobalSearchModal } from './GlobalSearchModal';
import { NotificationsPopover } from './NotificationsPopover';

interface NavGroup {
  label: string;
  items: Array<{ id: ModuleId; label: string; icon: React.ComponentType<{ className?: string }> }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'العمل القانوني',
    items: [
      { id: 'dashboard', label: 'لوحة التحكم', icon: LayoutDashboard },
      { id: 'cases', label: 'إدارة القضايا', icon: Briefcase },
      { id: 'clients', label: 'إدارة الموكلين', icon: Users },
      { id: 'hearings', label: 'تقويم الجلسات', icon: Calendar },
      { id: 'procedures', label: 'الإجراءات القانونية', icon: Scale },
      { id: 'poa', label: 'إدارة الوكالات', icon: FileSignature },
    ],
  },
  {
    label: 'المستندات والمالية',
    items: [
      { id: 'documents', label: 'إدارة المستندات', icon: FileText },
      { id: 'tasks', label: 'إدارة المهام', icon: CheckSquare },
      { id: 'finances', label: 'الأتعاب والمصاريف', icon: Banknote },
      { id: 'reports', label: 'التقارير', icon: BarChart3 },
    ],
  },
  {
    label: 'الذكاء والحوكمة',
    items: [
      { id: 'ai_assistant', label: 'المساعد القانوني الذكي', icon: Sparkles },
      { id: 'users', label: 'المستخدمون والصلاحيات', icon: UserCog },
      { id: 'audit_logs', label: 'سجل التدقيق', icon: ShieldCheck },
      { id: 'settings', label: 'الإعدادات', icon: Settings },
    ],
  },
];

export const MODULE_TITLES: Record<ModuleId, string> = {
  dashboard: 'لوحة التحكم',
  clients: 'إدارة الموكلين',
  cases: 'إدارة القضايا',
  hearings: 'تقويم الجلسات',
  procedures: 'الإجراءات القانونية',
  documents: 'إدارة المستندات',
  poa: 'إدارة الوكالات',
  tasks: 'إدارة المهام',
  finances: 'الأتعاب والمصاريف',
  reports: 'التقارير',
  users: 'المستخدمون والصلاحيات',
  ai_assistant: 'المساعد القانوني الذكي',
  audit_logs: 'سجل التدقيق',
  settings: 'الإعدادات والنسخ الاحتياطي',
};

interface AppShellProps {
  activeModule: ModuleId;
  onSelectModule: (m: ModuleId, options?: { settingsTab?: 'general' | 'trash' | 'backup' }) => void;
  onOpenCase: (caseId: string) => void;
  breadcrumbSub?: string;
  user: UserProfile;
  data: OfficeDataBundle;
  officeName: string;
  darkMode: boolean;
  onToggleDark: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  onLogout: () => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeModule,
  onSelectModule,
  onOpenCase,
  breadcrumbSub,
  user,
  data,
  officeName,
  darkMode,
  onToggleDark,
  onRefresh,
  refreshing,
  onLogout,
  children,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const { canInstall, isInstalled, isIOS, installApp } = usePWAInstall();
  const isOnline = useOnlineStatus();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        if (showIosGuide) setShowIosGuide(false);
        else if (mobileMenuOpen) setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showIosGuide, mobileMenuOpen]);

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800">
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#1E3A5F] text-amber-200 flex items-center justify-center shrink-0">
            <Scale className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-900 dark:text-white truncate">مكتبي القانوني</div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{officeName}</div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          aria-label="إغلاق القائمة"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5" aria-label="القائمة الرئيسية">
        {NAV_GROUPS.map((group) => {
          const visibleItems = group.items.filter((item) => canAccessModule(user, item.id));
          if (visibleItems.length === 0) return null;
          return (
            <div key={group.label}>
              <div className="px-3 mb-1.5 text-xs font-medium text-slate-400 dark:text-slate-500">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {visibleItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeModule === item.id;
                  return (
                    <button
                      type="button"
                      key={item.id}
                      onClick={() => {
                        onSelectModule(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-[#1E3A5F] text-white font-semibold'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                      }`}
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-amber-200' : 'text-slate-400'}`} />
                      <span className="truncate">
                        {item.id === 'settings' && user.role !== 'owner' ? 'النسخ الاحتياطي' : item.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
        {!isInstalled && (canInstall || isIOS) && (
          <button
            type="button"
            onClick={() => (canInstall ? void installApp() : setShowIosGuide(true))}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            تثبيت التطبيق على الجهاز (PWA)
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            setMobileMenuOpen(false);
            window.location.hash = '#/Law2';
          }}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-[#1E3A5F] dark:text-amber-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <Scale className="w-3.5 h-3.5" />
          فتح المشروع الفرعي (Law2)
        </button>

        <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800">
          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">{user.fullName}</div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
            {USER_ROLE_LABELS[user.role]}
            {user.professionalRank ? ` • ${PROFESSIONAL_RANK_LABELS[user.professionalRank]}` : ''}
          </div>
        </div>

        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          تسجيل الخروج
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100" dir="rtl">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[260px] shrink-0 sticky top-0 h-screen no-print">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="w-72 max-w-[85vw] h-full shadow-2xl">{renderSidebarContent()}</div>
          <div
            className="flex-1 bg-slate-950/50 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Main Content Viewport */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 lg:px-6 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -mr-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="فتح القائمة"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                {MODULE_TITLES[activeModule]}
              </span>
              {breadcrumbSub && (
                <>
                  <span className="text-slate-400">/</span>
                  <span className="text-slate-600 dark:text-slate-300 truncate">{breadcrumbSub}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="inline-flex items-center gap-2 px-2.5 sm:px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              title="بحث شامل (Ctrl+K)"
              aria-label="بحث شامل"
            >
              <Search className="w-4 h-4" />
              <span className="hidden sm:inline text-xs">بحث شامل...</span>
              <kbd className="hidden md:inline text-[10px] font-mono px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-500">
                Ctrl+K
              </kbd>
            </button>
            <NotificationsPopover
              user={user}
              data={data}
              onSelectModule={onSelectModule}
              onOpenCase={onOpenCase}
            />
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
              title="تحديث البيانات"
              aria-label="تحديث البيانات"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onToggleDark}
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              title={darkMode ? 'الوضع الفاتح' : 'الوضع الداكن'}
              aria-label={darkMode ? 'تفعيل الوضع الفاتح' : 'تفعيل الوضع الداكن'}
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>

      {/* Offline Banner */}
      {!isOnline && (
        <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 px-3.5 py-2 rounded-lg bg-amber-600 text-white text-xs font-medium shadow-lg no-print">
          <WifiOff className="w-4 h-4 shrink-0" />
          وضع عدم الاتصال — يتم عرض البيانات المحفوظة مؤقتاً
        </div>
      )}

      {/* iOS PWA Guide Modal */}
      {showIosGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          onClick={() => setShowIosGuide(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="تثبيت التطبيق على iPhone / iPad"
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-sm w-full p-5 space-y-3"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">تثبيت التطبيق على iPhone / iPad</h3>
            <ol className="text-sm text-slate-600 dark:text-slate-300 space-y-2 list-decimal list-inside leading-relaxed">
              <li>اضغط على زر المشاركة (Share) في شريط متصفح Safari.</li>
              <li>مرّر للأسفل واختر «إضافة إلى الشاشة الرئيسية» (Add to Home Screen).</li>
              <li>اضغط «إضافة» لتشغيل مكتبي القانوني كتطبيق مستقل.</li>
            </ol>
            <button
              type="button"
              onClick={() => setShowIosGuide(false)}
              className="w-full py-2 text-sm font-medium bg-[#1E3A5F] text-white rounded-lg hover:bg-[#162C49] cursor-pointer"
            >
              حسناً
            </button>
          </div>
        </div>
      )}
      <GlobalSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        user={user}
        data={data}
        onSelectModule={onSelectModule}
        onOpenCase={onOpenCase}
      />
    </div>
  );
};
