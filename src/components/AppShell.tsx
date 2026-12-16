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
    <div className="flex flex-col h-full clay-sidebar-shell text-[#F5EDE4]">
      <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl clay-seal-badge flex items-center justify-center shrink-0">
            <Scale className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-[#FFF9F2] truncate">مكتبي القانوني</div>
            <div className="text-xs text-[#D5C3B8] truncate">{officeName}</div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-2 rounded-xl text-[#D5C3B8] hover:bg-white/10"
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
              <div className="px-3 mb-1.5 text-[11px] font-semibold text-[#A9958C]">
                {group.label}
              </div>
              <div className="space-y-1">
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
                      className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm rounded-xl transition-all whitespace-nowrap cursor-pointer ${
                        active
                          ? 'clay-btn-primary font-semibold'
                          : 'text-[#E7D8CE] hover:bg-white/8 hover:text-white'
                      }`}
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#FFF4E8]' : 'text-[#C9A882]'}`} />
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

      <div className="p-3 border-t border-white/10 space-y-2">
        {!isInstalled && (canInstall || isIOS) && (
          <button
            type="button"
            onClick={() => (canInstall ? void installApp() : setShowIosGuide(true))}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded-xl border border-white/15 bg-white/5 text-[#F5EDE4] hover:bg-white/10 transition-colors cursor-pointer"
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
          className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-xl border border-[#D2A35A]/30 bg-[#D2A35A]/10 text-[#F3D7A4] hover:bg-[#D2A35A]/20 transition-colors cursor-pointer"
        >
          <Scale className="w-3.5 h-3.5" />
          فتح المشروع الفرعي (Law2)
        </button>

        <div className="px-3.5 py-2.5 rounded-xl bg-black/25 border border-white/10">
          <div className="text-xs font-semibold text-[#FFF9F2] truncate">{user.fullName}</div>
          <div className="text-[11px] text-[#CEBCB2] truncate mt-0.5">
            {USER_ROLE_LABELS[user.role]}
            {user.professionalRank ? ` · ${PROFESSIONAL_RANK_LABELS[user.professionalRank]}` : ''}
          </div>
        </div>

        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-[#F4A698] hover:bg-red-500/15 rounded-xl transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          تسجيل الخروج
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex clay-canvas-bg text-[#2C2422] dark:text-[#F5EDE4]" dir="rtl">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[264px] shrink-0 sticky top-0 h-screen no-print">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="w-72 max-w-[85vw] h-full shadow-2xl">{renderSidebarContent()}</div>
          <div
            className="flex-1 bg-[#1F1715]/55 backdrop-blur-[2px]"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Main Content Viewport */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-15 bg-[#FBF7F2]/90 dark:bg-[#221D24]/90 backdrop-blur-md border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 px-4 lg:px-6 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -mr-2 rounded-xl text-[#4E3F3B] dark:text-[#DFD1C8] hover:bg-[#EFE4D8] dark:hover:bg-[#2F2731]"
              aria-label="فتح القائمة"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="font-bold text-[#2C2422] dark:text-[#F5EDE4] whitespace-nowrap">
                {MODULE_TITLES[activeModule]}
              </span>
              {breadcrumbSub && (
                <>
                  <span className="text-[#9E8B83]">/</span>
                  <span className="text-[#6E5F5A] dark:text-[#C5B3AA] truncate">{breadcrumbSub}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl clay-recessed text-[#5E4E4A] dark:text-[#D9C7BE] hover:brightness-95 transition-all cursor-pointer"
              title="بحث شامل (Ctrl+K)"
              aria-label="بحث شامل"
            >
              <Search className="w-4 h-4 text-[#9E4735] dark:text-[#DF8671]" />
              <span className="hidden sm:inline text-xs">بحث شامل...</span>
              <kbd className="hidden md:inline text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-[#FBF7F2] dark:bg-[#221D24] border border-[#8E5C4A]/15 text-[#7A6962]">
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
              className="p-2 rounded-xl text-[#5E4E4A] dark:text-[#D9C7BE] hover:bg-[#EFE4D8] dark:hover:bg-[#2F2731] transition-colors cursor-pointer disabled:opacity-50"
              title="تحديث البيانات"
              aria-label="تحديث البيانات"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onToggleDark}
              className="p-2 rounded-xl text-[#5E4E4A] dark:text-[#D9C7BE] hover:bg-[#EFE4D8] dark:hover:bg-[#2F2731] transition-colors cursor-pointer"
              title={darkMode ? 'الوضع الفاتح' : 'الوضع الداكن'}
              aria-label={darkMode ? 'تفعيل الوضع الفاتح' : 'تفعيل الوضع الداكن'}
            >
              {darkMode ? <Sun className="w-4 h-4 text-[#D2A35A]" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>

      {/* Offline Banner */}
      {!isOnline && (
        <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-700 text-white text-xs font-medium shadow-lg no-print">
          <WifiOff className="w-4 h-4 shrink-0" />
          وضع عدم الاتصال — يتم عرض البيانات المحفوظة مؤقتاً
        </div>
      )}

      {/* iOS PWA Guide Modal */}
      {showIosGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1F1715]/60 p-4"
          onClick={() => setShowIosGuide(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="تثبيت التطبيق على iPhone / iPad"
            onClick={(e) => e.stopPropagation()}
            className="clay-card max-w-sm w-full p-5 space-y-3"
          >
            <h3 className="text-base font-bold text-[#2C2422] dark:text-[#F5EDE4]">تثبيت التطبيق على iPhone / iPad</h3>
            <ol className="text-sm text-[#5E4E4A] dark:text-[#D9C7BE] space-y-2 list-decimal list-inside leading-relaxed">
              <li>اضغط على زر المشاركة (Share) في شريط متصفح Safari.</li>
              <li>مرّر للأسفل واختر «إضافة إلى الشاشة الرئيسية» (Add to Home Screen).</li>
              <li>اضغط «إضافة» لتشغيل مكتبي القانوني كتطبيق مستقل.</li>
            </ol>
            <button
              type="button"
              onClick={() => setShowIosGuide(false)}
              className="w-full py-2 text-sm font-semibold clay-btn-primary rounded-xl cursor-pointer"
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
