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
  ChevronDown,
  ChevronLeft,
  Landmark,
} from 'lucide-react';
import type { ModuleId, ModuleNavigationOptions, OfficeDataBundle, UserProfile } from '../types/legal';
import {
  canAccessModule,
  canAddCourtExpense,
  canCreateCase,
  canCreateClient,
} from '../lib/permissions';
import { USER_ROLE_LABELS, type CalendarMode } from '../lib/jordanCatalog';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { GlobalSearchModal } from './GlobalSearchModal';
import { NotificationsPopover } from './NotificationsPopover';
import { WeatherPopover } from './WeatherPopover';
import officeLogoImg from '../assets/images/office-logo.png';

interface SidebarSubmenuItem {
  key: string;
  label: string;
  options: ModuleNavigationOptions;
  isVisible?: (user: UserProfile) => boolean;
}

interface NavItemConfig {
  id: ModuleId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  submenus?: SidebarSubmenuItem[];
}

interface NavGroup {
  label: string;
  items: NavItemConfig[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'العمل القانوني',
    items: [
      { id: 'dashboard', label: 'لوحة التحكم', icon: LayoutDashboard },
      {
        id: 'cases',
        label: 'إدارة القضايا',
        icon: Briefcase,
        submenus: [
          { key: 'cases:all', label: 'كافة القضايا', options: { casesStatus: 'all', submenuKey: 'cases:all' } },
          { key: 'cases:active', label: 'القضايا النشطة', options: { casesStatus: 'active', submenuKey: 'cases:active' } },
          {
            key: 'cases:reserved',
            label: 'محجوزة للحكم',
            options: { casesStatus: 'reserved_for_judgment', submenuKey: 'cases:reserved' },
          },
          { key: 'cases:closed', label: 'المغلقة والمؤرشفة', options: { casesStatus: 'closed', submenuKey: 'cases:closed' } },
          {
            key: 'cases:new',
            label: '+ قضية جديدة',
            options: { openCreate: true, submenuKey: 'cases:new' },
            isVisible: (u) => canCreateCase(u),
          },
        ],
      },
      {
        id: 'clients',
        label: 'إدارة الموكلين',
        icon: Users,
        submenus: [
          { key: 'clients:list', label: 'سجل الموكلين', options: { clientsTab: 'clients', submenuKey: 'clients:list' } },
          {
            key: 'clients:opponents',
            label: 'الخصوم',
            options: { clientsTab: 'opponents', submenuKey: 'clients:opponents' },
            isVisible: (u) => u.role !== 'accountant',
          },
          {
            key: 'clients:conflict',
            label: 'فحص تضارب المصالح',
            options: { clientsTab: 'conflict', submenuKey: 'clients:conflict' },
            isVisible: (u) => u.role !== 'accountant',
          },
          {
            key: 'clients:new',
            label: '+ موكل جديد',
            options: { clientsTab: 'clients', openCreate: true, submenuKey: 'clients:new' },
            isVisible: (u) => canCreateClient(u),
          },
        ],
      },
      {
        id: 'hearings',
        label: 'تقويم الجلسات',
        icon: Calendar,
        submenus: [
          { key: 'hearings:list', label: 'قائمة الجلسات', options: { hearingsView: 'list', submenuKey: 'hearings:list' } },
          {
            key: 'hearings:calendar',
            label: 'التقويم الشهري',
            options: { hearingsView: 'calendar', submenuKey: 'hearings:calendar' },
          },
          {
            key: 'hearings:new',
            label: '+ جدولة جلسة',
            options: { openCreate: true, submenuKey: 'hearings:new' },
            isVisible: (u) => u.role !== 'accountant',
          },
        ],
      },
      {
        id: 'procedures',
        label: 'الإجراءات القانونية',
        icon: Scale,
        submenus: [
          { key: 'procedures:open', label: 'الإجراءات المفتوحة', options: { proceduresFilter: 'open', submenuKey: 'procedures:open' } },
          {
            key: 'procedures:statutory',
            label: 'المدد الحتمية',
            options: { proceduresFilter: 'statutory', submenuKey: 'procedures:statutory' },
          },
          {
            key: 'procedures:calc',
            label: 'حاسبة المدد الأردنية',
            options: { openCalculator: true, submenuKey: 'procedures:calc' },
          },
        ],
      },
      { id: 'poa', label: 'إدارة الوكالات', icon: FileSignature },
      {
        id: 'moj_studio',
        label: 'بوابة العدل واللوائح',
        icon: Landmark,
        submenus: [
          {
            key: 'moj:studio',
            label: 'مولّد اللوائح والمدقق',
            options: { mojTab: 'studio', submenuKey: 'moj:studio' },
          },
          {
            key: 'moj:contracts',
            label: 'قوالب العقود والإنذارات',
            options: { mojTab: 'contracts', submenuKey: 'moj:contracts' },
          },
          {
            key: 'moj:parser',
            label: 'محوّل رسائل المحاكم',
            options: { mojTab: 'parser', submenuKey: 'moj:parser' },
          },
          {
            key: 'moj:manuals',
            label: 'حاسبة الرسوم والأدلة (10)',
            options: { mojTab: 'manuals', submenuKey: 'moj:manuals' },
          },
        ],
      },
    ],
  },
  {
    label: 'المستندات والمالية',
    items: [
      {
        id: 'documents',
        label: 'إدارة المستندات',
        icon: FileText,
        submenus: [
          { key: 'documents:all', label: 'كافة المستندات', options: { documentsCategory: 'all', submenuKey: 'documents:all' } },
          {
            key: 'documents:pleading',
            label: 'اللوائح والمذكرات',
            options: { documentsCategory: 'pleading', submenuKey: 'documents:pleading' },
          },
          {
            key: 'documents:judgment',
            label: 'الأحكام القضائية',
            options: { documentsCategory: 'judgment', submenuKey: 'documents:judgment' },
          },
          {
            key: 'documents:new',
            label: '+ إضافة مستند',
            options: { openCreate: true, submenuKey: 'documents:new' },
            isVisible: (u) => u.role !== 'accountant',
          },
        ],
      },
      { id: 'tasks', label: 'إدارة المهام', icon: CheckSquare },
      {
        id: 'finances',
        label: 'الأتعاب والمصاريف',
        icon: Banknote,
        submenus: [
          { key: 'finances:all', label: 'السجل المالي العام', options: { financesType: 'all', submenuKey: 'finances:all' } },
          {
            key: 'finances:fee_payment',
            label: 'الدفعات المقبوضة',
            options: { financesType: 'fee_payment', submenuKey: 'finances:fee_payment' },
            isVisible: (u) => u.role !== 'secretary',
          },
          {
            key: 'finances:court_expense',
            label: 'مصاريف المحاكم',
            options: { financesType: 'court_expense', submenuKey: 'finances:court_expense' },
          },
          {
            key: 'finances:new',
            label: '+ قيد / سند مالي',
            options: { openCreate: true, submenuKey: 'finances:new' },
            isVisible: (u) => canAddCourtExpense(u),
          },
        ],
      },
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
  moj_studio: 'بوابة العدل واللوائح',
  tasks: 'إدارة المهام',
  finances: 'الأتعاب والمصاريف',
  reports: 'التقارير',
  users: 'المستخدمون والصلاحيات',
  ai_assistant: 'المساعد القانوني الذكي',
  audit_logs: 'سجل التدقيق',
  settings: 'الإعدادات والنسخ الاحتياطي',
};

export interface BreadcrumbItem {
  label: string;
  onClick?: () => void;
}

export function getSubmenuLabel(
  moduleId: ModuleId,
  submenuKey: string | null | undefined
): string | undefined {
  if (!submenuKey) return undefined;
  for (const group of NAV_GROUPS) {
    const item = group.items.find((entry) => entry.id === moduleId);
    const sub = item?.submenus?.find((s) => s.key === submenuKey);
    if (sub) return sub.label;
  }
  return undefined;
}

interface AppShellProps {
  activeModule: ModuleId;
  activeSubmenuKey?: string | null;
  onSelectModule: (m: ModuleId, options?: ModuleNavigationOptions) => void;
  onOpenCase: (caseId: string) => void;
  breadcrumbSub?: string;
  breadcrumbs?: BreadcrumbItem[];
  calendarMode: CalendarMode;
  onChangeCalendarMode: (next: CalendarMode) => void;
  user: UserProfile;
  data: OfficeDataBundle;
  officeName: string;
  darkMode: boolean;
  onToggleDark: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  onLogout: () => void;
  isScreenLocked?: boolean;
  onEnsureDocumentsLoaded?: () => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeModule,
  activeSubmenuKey,
  onSelectModule,
  onOpenCase,
  breadcrumbSub,
  breadcrumbs,
  calendarMode,
  onChangeCalendarMode,
  user,
  data,
  officeName,
  darkMode,
  onToggleDark,
  onRefresh,
  refreshing,
  onLogout,
  isScreenLocked = false,
  onEnsureDocumentsLoaded,
  children,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [expandedMenus, setExpandedMenus] = useState<Partial<Record<ModuleId, boolean>>>({
    cases: true,
  });
  const [spotlight, setSpotlight] = useState<{ top: number; height: number; visible: boolean }>({
    top: 0,
    height: 40,
    visible: false,
  });
  const navRef = React.useRef<HTMLElement | null>(null);

  const { canInstall, isInstalled, isIOS, installApp } = usePWAInstall();
  const isOnline = useOnlineStatus();

  // Auto-open submenu tree when switching to a module that has submenus
  useEffect(() => {
    const hasSubmenus = NAV_GROUPS.some((g) =>
      g.items.some((it) => it.id === activeModule && it.submenus && it.submenus.length > 0)
    );
    if (hasSubmenus) {
      setExpandedMenus((prev) => (prev[activeModule] ? prev : { ...prev, [activeModule]: true }));
    }
  }, [activeModule]);

  const updateSpotlightFromElement = (el: HTMLElement) => {
    const navEl = navRef.current;
    if (!navEl) return;
    const navRect = navEl.getBoundingClientRect();
    const itemRect = el.getBoundingClientRect();
    setSpotlight({
      top: itemRect.top - navRect.top + navEl.scrollTop,
      height: itemRect.height,
      visible: true,
    });
  };

  useEffect(() => {
    if (isScreenLocked) {
      setSearchOpen(false);
    }
  }, [isScreenLocked]);

  useEffect(() => {
    if (searchOpen && !isScreenLocked) {
      onEnsureDocumentsLoaded?.();
    }
  }, [searchOpen, isScreenLocked, onEnsureDocumentsLoaded]);

  useEffect(() => {
    if (isScreenLocked) return;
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
  }, [showIosGuide, mobileMenuOpen, isScreenLocked]);

  const toggleSubmenuGroup = (modId: ModuleId) => {
    setExpandedMenus((prev) => ({ ...prev, [modId]: !prev[modId] }));
  };

  const renderSidebarContent = (isMobileDrawer = false) => (
    <div className="flex flex-col h-full clay-sidebar-shell text-[#F5EDE4]">
      <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-2xl bg-[#F7EFE6] border border-[#EBD0C0]/25 shadow-sm flex items-center justify-center p-1 shrink-0 overflow-hidden">
            <img
              src={officeLogoImg}
              alt="شعار مكتب المحامي حمزة الشرعة"
              className="w-full h-full object-contain"
            />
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

      <nav
        ref={isMobileDrawer ? undefined : navRef}
        onMouseLeave={() => {
          if (!isMobileDrawer) setSpotlight((prev) => ({ ...prev, visible: false }));
        }}
        className="relative flex-1 overflow-y-auto px-3 py-4 space-y-5"
        aria-label="القائمة الرئيسية"
      >
        {/* Sliding Mouse-Tracking Hover Spotlight (Desktop Sidebar) */}
        {!isMobileDrawer && (
          <div
            aria-hidden="true"
            style={{
              transform: `translateY(${spotlight.top}px)`,
              height: `${spotlight.height}px`,
              opacity: spotlight.visible ? 1 : 0,
            }}
            className="pointer-events-none absolute top-0 inset-x-3 rounded-xl bg-gradient-to-l from-[#D2A35A]/20 via-[#9E4735]/16 to-transparent border-r-2 border-[#D2A35A]/75 shadow-[0_4px_16px_-4px_rgba(210,163,90,0.22)] transition-[transform,opacity,height] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] z-0"
          />
        )}

        {NAV_GROUPS.map((group) => {
          const visibleItems = group.items.filter((item) => canAccessModule(user, item.id));
          if (visibleItems.length === 0) return null;
          return (
            <div key={group.label} className="relative z-10">
              <div className="px-3 mb-1.5 text-[11px] font-semibold text-[#A9958C]">
                {group.label}
              </div>
              <div className="space-y-1">
                {visibleItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeModule === item.id;
                  const visibleSubs = (item.submenus ?? []).filter((sub) =>
                    sub.isVisible ? sub.isVisible(user) : true
                  );
                  const hasSubs = visibleSubs.length > 0;
                  const isExpanded = hasSubs && Boolean(expandedMenus[item.id]);

                  return (
                    <div key={item.id}>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onMouseEnter={(e) => {
                            if (!isMobileDrawer) updateSpotlightFromElement(e.currentTarget);
                          }}
                          onFocus={(e) => {
                            if (!isMobileDrawer) updateSpotlightFromElement(e.currentTarget);
                          }}
                          onClick={() => {
                            onSelectModule(item.id);
                            if (hasSubs) {
                              setExpandedMenus((prev) => ({ ...prev, [item.id]: true }));
                            }
                            setMobileMenuOpen(false);
                          }}
                          className={`flex-1 flex items-center justify-between gap-2 px-3.5 py-2.5 text-sm rounded-xl transition-colors whitespace-nowrap cursor-pointer ${
                            active
                              ? 'clay-btn-primary font-semibold'
                              : 'text-[#E7D8CE] hover:text-white'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <Icon
                              className={`w-4 h-4 shrink-0 ${
                                active ? 'text-[#FFF4E8]' : 'text-[#C9A882]'
                              }`}
                            />
                            <span className="truncate">
                              {item.id === 'settings' && user.role !== 'owner'
                                ? 'النسخ الاحتياطي'
                                : item.label}
                            </span>
                          </span>
                        </button>

                        {hasSubs && (
                          <button
                            type="button"
                            onMouseEnter={(e) => {
                              if (!isMobileDrawer) updateSpotlightFromElement(e.currentTarget);
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleSubmenuGroup(item.id);
                            }}
                            aria-expanded={isExpanded}
                            aria-label={isExpanded ? `طي قائمة ${item.label}` : `فتح قائمة ${item.label}`}
                            className={`p-2 rounded-xl transition-colors cursor-pointer shrink-0 ${
                              active
                                ? 'text-[#FFF4E8] hover:bg-white/15'
                                : 'text-[#B8A59B] hover:text-[#FFF9F2] hover:bg-white/8'
                            }`}
                          >
                            <ChevronDown
                              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                                isExpanded ? 'rotate-180' : ''
                              }`}
                            />
                          </button>
                        )}
                      </div>

                      {hasSubs && isExpanded && (
                        <div className="mt-1 mr-4 pr-3 border-r border-[#B6833A]/35 space-y-0.5">
                          {visibleSubs.map((sub, subIdx) => {
                            const subActive =
                              activeModule === item.id &&
                              (activeSubmenuKey
                                ? activeSubmenuKey === sub.key
                                : item.id !== 'moj_studio' && subIdx === 0);
                            const isCreateAction = sub.key.endsWith(':new') || sub.key.endsWith(':calc');
                            return (
                              <button
                                type="button"
                                key={sub.key}
                                onMouseEnter={(e) => {
                                  if (!isMobileDrawer) updateSpotlightFromElement(e.currentTarget);
                                }}
                                onFocus={(e) => {
                                  if (!isMobileDrawer) updateSpotlightFromElement(e.currentTarget);
                                }}
                                onClick={() => {
                                  onSelectModule(item.id, sub.options);
                                  setMobileMenuOpen(false);
                                }}
                                className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-xs rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                                  subActive
                                    ? 'bg-[#9E4735]/35 text-[#FFF9F2] font-semibold shadow-sm'
                                    : isCreateAction
                                      ? 'text-[#E6BD74] hover:text-[#FFF3D6] font-medium'
                                      : 'text-[#CBBAB0] hover:text-[#FFF9F2]'
                                }`}
                              >
                                <span
                                  aria-hidden="true"
                                  className={`w-1.5 h-1.5 rounded-full shrink-0 transition-transform duration-150 ${
                                    subActive
                                      ? 'bg-[#E2B976] scale-125 shadow-[0_0_8px_rgba(226,185,118,0.85)]'
                                      : isCreateAction
                                        ? 'bg-[#D2A35A]/80'
                                        : 'bg-[#8E7C74]'
                                  }`}
                                />
                                <span className="truncate">{sub.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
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

        <div
          role="group"
          aria-label="نظام التاريخ"
          className="grid grid-cols-2 p-1 rounded-xl bg-black/25 border border-white/10 text-[11px] font-semibold"
        >
          <button
            type="button"
            aria-pressed={calendarMode === 'gregorian'}
            onClick={() => onChangeCalendarMode('gregorian')}
            className={`px-2 py-1.5 rounded-lg transition-colors cursor-pointer ${
              calendarMode === 'gregorian'
                ? 'bg-[#9E4735] text-[#FFFDF9] shadow-sm'
                : 'text-[#CEBCB2] hover:text-white'
            }`}
          >
            ميلادي
          </button>
          <button
            type="button"
            aria-pressed={calendarMode === 'hijri'}
            onClick={() => onChangeCalendarMode('hijri')}
            className={`px-2 py-1.5 rounded-lg transition-colors cursor-pointer ${
              calendarMode === 'hijri'
                ? 'bg-[#9E4735] text-[#FFFDF9] shadow-sm'
                : 'text-[#CEBCB2] hover:text-white'
            }`}
          >
            هجري
          </button>
        </div>

        <div className="px-3.5 py-2.5 rounded-xl bg-black/25 border border-white/10">
          <div className="text-xs font-semibold text-[#FFF9F2] truncate">{user.fullName}</div>
          <div className="text-[11px] text-[#CEBCB2] truncate mt-0.5">
            {USER_ROLE_LABELS[user.role]}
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

  const resolvedBreadcrumbs: BreadcrumbItem[] =
    breadcrumbs && breadcrumbs.length > 0
      ? breadcrumbs
      : [
          { label: MODULE_TITLES[activeModule] },
          ...(breadcrumbSub ? [{ label: breadcrumbSub }] : []),
        ];

  return (
    <div className="min-h-screen flex clay-canvas-bg text-[#2C2422] dark:text-[#F5EDE4]" dir="rtl">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[264px] shrink-0 sticky top-0 h-screen no-print">
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="w-72 max-w-[85vw] h-full shadow-2xl">{renderSidebarContent(true)}</div>
          <div
            className="flex-1 bg-[#1F1715]/55 backdrop-blur-[2px]"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Main Content Viewport */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-15 bg-[#FBF7F2]/90 dark:bg-[#221D24]/90 backdrop-blur-md border-b border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10 px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-2 sm:gap-4 no-print">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1 overflow-hidden">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 sm:p-2 -mr-1.5 sm:-mr-2 rounded-xl text-[#4E3F3B] dark:text-[#DFD1C8] hover:bg-[#EFE4D8] dark:hover:bg-[#2F2731] shrink-0"
              aria-label="فتح القائمة"
            >
              <Menu className="w-5 h-5" />
            </button>
            <nav
              aria-label="مسار التنقل"
              className="flex items-center gap-1 sm:gap-1.5 text-xs sm:text-sm min-w-0 overflow-hidden"
            >
              {resolvedBreadcrumbs.map((crumb, idx) => {
                const isLast = idx === resolvedBreadcrumbs.length - 1;
                const hideOnMobile = !isLast && resolvedBreadcrumbs.length > 1;
                return (
                  <React.Fragment key={`${crumb.label}-${idx}`}>
                    {idx > 0 && (
                      <ChevronLeft
                        className="w-3.5 h-3.5 text-[#7A665F] dark:text-[#B6A39B] shrink-0 hidden sm:inline"
                        aria-hidden="true"
                      />
                    )}
                    {isLast ? (
                      <span
                        aria-current="page"
                        className="font-bold text-[#2C2422] dark:text-[#F5EDE4] truncate"
                      >
                        {crumb.label}
                      </span>
                    ) : crumb.onClick ? (
                      <button
                        type="button"
                        onClick={crumb.onClick}
                        className={`${
                          hideOnMobile ? 'hidden sm:inline' : 'inline'
                        } text-[#574843] dark:text-[#C7B8B0] hover:text-[#9E4735] dark:hover:text-[#E5937F] font-medium truncate transition-colors cursor-pointer`}
                      >
                        {crumb.label}
                      </button>
                    ) : (
                      <span
                        className={`${
                          hideOnMobile ? 'hidden sm:inline' : 'inline'
                        } text-[#574843] dark:text-[#C7B8B0] font-medium truncate`}
                      >
                        {crumb.label}
                      </span>
                    )}
                  </React.Fragment>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <div
              role="group"
              aria-label="نظام التاريخ"
              className="hidden sm:inline-flex items-center p-0.5 rounded-xl clay-recessed text-[11px] font-semibold shrink-0"
            >
              <button
                type="button"
                aria-pressed={calendarMode === 'gregorian'}
                onClick={() => onChangeCalendarMode('gregorian')}
                className={`px-2 py-1 rounded-lg transition-colors cursor-pointer ${
                  calendarMode === 'gregorian'
                    ? 'bg-[#9E4735] text-[#FFFDF9] shadow-xs'
                    : 'text-[#574843] dark:text-[#C7B8B0] hover:text-[#2C2422] dark:hover:text-[#F5EDE4]'
                }`}
              >
                ميلادي
              </button>
              <button
                type="button"
                aria-pressed={calendarMode === 'hijri'}
                onClick={() => onChangeCalendarMode('hijri')}
                className={`px-2 py-1 rounded-lg transition-colors cursor-pointer ${
                  calendarMode === 'hijri'
                    ? 'bg-[#9E4735] text-[#FFFDF9] shadow-xs'
                    : 'text-[#574843] dark:text-[#C7B8B0] hover:text-[#2C2422] dark:hover:text-[#F5EDE4]'
                }`}
              >
                هجري
              </button>
            </div>
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="inline-flex items-center gap-2 px-2 sm:px-3 py-1.5 rounded-xl clay-recessed text-[#574843] dark:text-[#D9C7BE] hover:brightness-95 transition-all cursor-pointer"
              title="بحث شامل (Ctrl+K)"
              aria-label="بحث شامل"
            >
              <Search className="w-4 h-4 text-[#9E4735] dark:text-[#DF8671]" />
              <span className="hidden sm:inline text-xs">بحث شامل...</span>
              <kbd className="hidden md:inline text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-[#FBF7F2] dark:bg-[#221D24] border border-[#8E5C4A]/15 text-[#574843] dark:text-[#C7B8B0]">
                Ctrl+K
              </kbd>
            </button>
            <WeatherPopover />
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
              className="p-1.5 sm:p-2 rounded-xl text-[#574843] dark:text-[#D9C7BE] hover:bg-[#EFE4D8] dark:hover:bg-[#2F2731] transition-colors cursor-pointer disabled:opacity-50"
              title="تحديث البيانات"
              aria-label="تحديث البيانات"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onToggleDark}
              className="p-1.5 sm:p-2 rounded-xl text-[#574843] dark:text-[#D9C7BE] hover:bg-[#EFE4D8] dark:hover:bg-[#2F2731] transition-colors cursor-pointer"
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
