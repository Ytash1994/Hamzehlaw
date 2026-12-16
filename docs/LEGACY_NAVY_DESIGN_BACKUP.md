# نسخة احتياطية للتصميم القديم (Royal Navy & Slate — قبل اعتماد الطين الرخامي والحجر الوردي)

تم حفظ هذا الملف داخل المستودع ليُرفع مع الـ Commit القادم على GitHub كمرجع كامل يتيح استرجاع التصميم الكحلي الكلاسيكي القديم (`#1E3A5F` / `slate-50` / `slate-950`) في أي وقت، بالإضافة إلى إمكانية الرجوع عبر سجل الـ Commits في GitHub.

---

## 1. `index.html` (الأصل القديم)

```html
    <meta name="theme-color" content="#1E3A5F" />
...
  <body class="bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 antialiased selection:bg-[#1E3A5F] selection:text-white">
```

---

## 2. `src/index.css` (الأصل القديم الكامل)

```css
@import "tailwindcss";
@custom-variant dark (&:where(.dark, .dark *));

@layer base {
  html {
    font-family: 'IBM Plex Sans Arabic', system-ui, -apple-system, sans-serif;
    direction: rtl;
  }

  .font-mono,
  .tabular-nums {
    font-variant-numeric: tabular-nums;
  }

  .font-mono {
    font-family: 'IBM Plex Mono', 'IBM Plex Sans Arabic', monospace;
  }
}

@media print {
  .no-print {
    display: none !important;
  }
  body {
    background: #ffffff !important;
    color: #0f172a !important;
  }
  /* Isolated modal/voucher/statement print mode */
  body.printing-sheet * {
    visibility: hidden !important;
  }
  body.printing-sheet .print-sheet-target,
  body.printing-sheet .print-sheet-target * {
    visibility: visible !important;
  }
  body.printing-sheet .print-sheet-target {
    position: fixed !important;
    inset: 0 !important;
    width: 100% !important;
    max-width: 100% !important;
    margin: 0 !important;
    padding: 20px !important;
    background: #ffffff !important;
    color: #0f172a !important;
    border: none !important;
    box-shadow: none !important;
    overflow: visible !important;
    z-index: 99999 !important;
  }
  body.printing-sheet .print-sheet-target .no-print {
    display: none !important;
    visibility: hidden !important;
  }
}
```

---

## 3. `src/components/LoginView.tsx` (الأصل القديم الكامل)

```tsx
import React, { useState } from 'react';
import { Scale, ShieldCheck, Lock, AlertCircle, User, KeyRound } from 'lucide-react';
import { inputClass, labelClass } from './UiPrimitives';

interface LoginViewProps {
  onGoogleSignIn: () => void;
  onPasswordSignIn: (username: string, password: string) => void;
  loading: boolean;
  errorMessage?: string | null;
  needsConsoleEnableHint?: boolean;
}

export const LoginView: React.FC<LoginViewProps> = ({
  onGoogleSignIn,
  onPasswordSignIn,
  loading,
  errorMessage,
  needsConsoleEnableHint,
}) => {
  const [username, setUsername] = useState('Admin');
  const [password, setPassword] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    onPasswordSignIn(username.trim(), password);
  };

  return (
    <div
      className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4"
      dir="rtl"
    >
      <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-7 space-y-5">
        <div className="flex flex-col items-center text-center space-y-2.5">
          <div className="w-12 h-12 rounded-xl bg-[#1E3A5F] text-amber-200 flex items-center justify-center">
            <Scale className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">مكتبي القانوني</h1>
            <p className="text-sm font-medium text-[#1E3A5F] dark:text-sky-400 mt-0.5">
              مكتب المحامي حمزه الشرعة — المملكة الأردنية الهاشمية
            </p>
          </div>
        </div>

        {errorMessage && (
          <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 space-y-2 text-xs text-red-700 dark:text-red-300 leading-relaxed overflow-hidden">
            <div className="flex items-start gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="break-words min-w-0 overflow-x-auto">{errorMessage}</span>
            </div>
            {needsConsoleEnableHint && (
              <div className="pt-1.5 border-t border-red-200/70 dark:border-red-900 text-[11px] space-y-1">
                <div className="font-semibold">لتفعيل الدخول باسم المستخدم وكلمة المرور في Firebase:</div>
                <ol className="list-decimal list-inside space-y-0.5">
                  <li>افتح لوحة Firebase Console ← Authentication ← Sign-in method.</li>
                  <li>فعّل مزوّد <strong>Email/Password</strong> ثم اضغط Save.</li>
                  <li>استخدم حساباً مُنشأً مسبقاً من Firebase Authentication ← Users أو سجّل الدخول بحساب Google المصرّح به.</li>
                </ol>
              </div>
            )}
          </div>
        )}

        {/* Username + Password Form (Firebase Email/Password Auth) */}
        <form onSubmit={handleSubmit} className="space-y-3.5">

          <div>
            <label className={labelClass}>اسم المستخدم</label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                required
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Admin"
                className={`${inputClass} pr-9 text-left`}
                dir="ltr"
              />
            </div>
          </div>

          <div>
            <label className={labelClass}>كلمة المرور</label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                required
                minLength={6}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className={`${inputClass} pr-9 text-left`}
                dir="ltr"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-lg bg-[#1E3A5F] hover:bg-[#162C49] text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <Lock className="w-4 h-4" />
            {loading ? 'جارٍ التحقق...' : 'تسجيل الدخول باسم المستخدم'}
          </button>
        </form>

        <div className="relative flex items-center py-1">
          <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
          <span className="px-3 text-[11px] text-slate-400">أو الدخول الرسمي عبر Google</span>
          <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
        </div>

        <button
          type="button"
          onClick={onGoogleSignIn}
          disabled={loading}
          className="w-full py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
        >
          تسجيل الدخول بحساب Google المصرّح به
        </button>

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5 text-[11px] text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>مصادقة Firebase Auth مشفّرة بدون حفظ كلمات مرور داخل الكود.</span>
          </div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>قواعد أمان Default Deny وعزل صلاحيات حسب الدور (1–5 مستخدمين).</span>
          </div>
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                window.location.hash = '#/Law2';
              }}
              className="w-full py-2 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-[#1E3A5F] dark:text-amber-300 transition-colors cursor-pointer"
            >
              فتح المشروع الفرعي المستقل: Law2 (بوابة وزارة العدل)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
```

---

## 4. `src/components/UiPrimitives.tsx` (الأصل القديم الكامل)

```tsx
import React, { useEffect, useId } from 'react';
import { X, AlertTriangle } from 'lucide-react';

export const Modal: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  closeDisabled?: boolean;
  children: React.ReactNode;
}> = ({ open, onClose, title, subtitle, maxWidthClass = 'max-w-2xl', closeDisabled = false, children }) => {
  const titleId = useId();

  useEffect(() => {
    if (!open || closeDisabled) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, closeDisabled, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto"
      onClick={() => {
        if (!closeDisabled) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${maxWidthClass} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl my-auto max-h-[92vh] flex flex-col`}
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4 shrink-0">
          <div>
            <h2 id={titleId} className="text-base font-bold text-slate-900 dark:text-white">
              {title}
            </h2>
            {subtitle && <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={closeDisabled}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
};

export const EmptyState: React.FC<{
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}> = ({ title, description, actionLabel, onAction }) => (
  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{title}</h3>
    <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">{description}</p>
    {actionLabel && onAction && (
      <div className="pt-2">
        <button
          type="button"
          onClick={onAction}
          className="px-4 py-2 text-xs font-medium bg-[#1E3A5F] text-white rounded-lg hover:bg-[#162C49] transition-colors cursor-pointer"
        >
          {actionLabel}
        </button>
      </div>
    )}
  </div>
);

export const ConfirmActionModal: React.FC<{
  open: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  confirmDisabled?: boolean;
  danger?: boolean;
  busy?: boolean;
}> = ({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel,
  cancelLabel = 'إلغاء',
  confirmDisabled = false,
  danger,
  busy,
}) => (
  <Modal open={open} onClose={onClose} title={title} maxWidthClass="max-w-md" closeDisabled={Boolean(busy)}>
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <AlertTriangle className={`w-5 h-5 shrink-0 mt-0.5 ${danger ? 'text-red-600' : 'text-amber-600'}`} />
        <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">{description}</p>
      </div>
      <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy || confirmDisabled}
          className={`px-4 py-2 text-xs font-medium rounded-lg text-white cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
            danger ? 'bg-red-600 hover:bg-red-700' : 'bg-[#1E3A5F] hover:bg-[#162C49]'
          }`}
        >
          {busy ? 'جارٍ التنفيذ...' : confirmLabel}
        </button>
      </div>
    </div>
  </Modal>
);

export const StatusLabel: React.FC<{
  tone: 'neutral' | 'success' | 'warning' | 'danger' | 'info';
  text: string;
}> = ({ tone, text }) => {
  const colorMap: Record<typeof tone, string> = {
    neutral: 'text-slate-600 dark:text-slate-400',
    success: 'text-emerald-700 dark:text-emerald-400',
    warning: 'text-amber-700 dark:text-amber-400',
    danger: 'text-red-700 dark:text-red-400',
    info: 'text-[#1E3A5F] dark:text-sky-400',
  };
  return <span className={`text-xs font-medium whitespace-nowrap ${colorMap[tone]}`}>{text}</span>;
};

export const inputClass =
  'w-full px-3 py-2 text-sm rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/40 focus:border-[#1E3A5F]';

export const labelClass = 'block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5';
```

---

## 5. `src/components/AppShell.tsx` (الأصل القديم الكامل)

```tsx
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
      <aside className="hidden lg:block w-[260px] shrink-0 sticky top-0 h-screen no-print">
        {renderSidebarContent()}
      </aside>
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="w-72 max-w-[85vw] h-full shadow-2xl">{renderSidebarContent()}</div>
          <div className="flex-1 bg-slate-950/50 backdrop-blur-[1px]" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}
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
            <NotificationsPopover user={user} data={data} onSelectModule={onSelectModule} onOpenCase={onOpenCase} />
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
      {!isOnline && (
        <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 px-3.5 py-2 rounded-lg bg-amber-600 text-white text-xs font-medium shadow-lg no-print">
          <WifiOff className="w-4 h-4 shrink-0" />
          وضع عدم الاتصال — يتم عرض البيانات المحفوظة مؤقتاً
        </div>
      )}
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
```

---

## 6. `src/modules/DashboardView.tsx` (الأصل القديم الكامل)

```tsx
import React, { useMemo } from 'react';
import {
  Briefcase,
  Calendar,
  AlertTriangle,
  Banknote,
  ArrowLeft,
  Clock,
  CheckSquare,
  HardDriveDownload,
} from 'lucide-react';
import type { ModuleId, OfficeDataBundle, UserProfile } from '../types/legal';
import {
  CASE_STATUS_LABELS,
  formatJod,
  formatTimestamp,
  PROCEDURE_TYPE_LABELS,
  TASK_PRIORITY_LABELS,
  timestampToMillis,
  todayIso,
} from '../lib/jordanCatalog';
import { computeUnifiedFinancialTotals } from '../lib/exportUtils';
import { canViewFinancials } from '../lib/permissions';
import { StatusLabel } from '../components/UiPrimitives';

interface DashboardViewProps {
  user: UserProfile;
  data: OfficeDataBundle;
  onNavigate: (module: ModuleId, options?: { settingsTab?: 'general' | 'trash' | 'backup' }) => void;
  onOpenCase: (caseId: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  user,
  data,
  onNavigate,
  onOpenCase,
}) => {
  const today = todayIso();

  const metrics = useMemo(() => {
    const activeCases = data.cases.filter(
      (c) => !c.isDeleted && !['closed', 'archived'].includes(c.status)
    );
    const activeClients = data.clients.filter((c) => !c.isDeleted && c.status === 'active');

    const [ty, tm, td] = today.split('-').map(Number);
    const weekEnd = new Date(Date.UTC(ty, (tm || 1) - 1, (td || 1) + 7));
    const weekEndIso = `${weekEnd.getUTCFullYear()}-${String(weekEnd.getUTCMonth() + 1).padStart(2, '0')}-${String(weekEnd.getUTCDate()).padStart(2, '0')}`;

    const upcomingHearings = data.hearings
      .filter((h) => !h.isDeleted && h.status === 'scheduled' && h.hearingDate >= today)
      .sort((a, b) => `${a.hearingDate} ${a.hearingTime}`.localeCompare(`${b.hearingDate} ${b.hearingTime}`));

    const weekHearings = upcomingHearings.filter((h) => h.hearingDate <= weekEndIso);

    const urgentProcedures = data.procedures
      .filter((p) => !p.isDeleted && !['completed', 'cancelled'].includes(p.status))
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

    const overdueProcedures = urgentProcedures.filter((p) => p.dueDate < today || p.isStatutoryDeadline);

    const openTasks = data.tasks
      .filter((t) => !t.isDeleted && !['done', 'cancelled'].includes(t.status))
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

    const finTotals = computeUnifiedFinancialTotals(data.financialEntries, data.cases);

    return {
      activeCasesCount: activeCases.length,
      activeClientsCount: activeClients.length,
      weekHearingsCount: weekHearings.length,
      totalScheduledHearingsCount: upcomingHearings.length,
      upcomingHearings: upcomingHearings.slice(0, 6),
      criticalProceduresCount: overdueProcedures.length,
      urgentProcedures: urgentProcedures.slice(0, 6),
      totalOpenTasksCount: openTasks.length,
      openTasks: openTasks.slice(0, 6),
      totalPaid: finTotals.netCollected,
      outstandingFees: finTotals.outstanding,
    };
  }, [data, today]);

  const backupOverdue = useMemo(() => {
    if (user.role !== 'owner') return false;
    const last = data.backupStatus?.lastBackupAt || data.settings?.lastBackupAt;
    if (!last) return true;
    const diffDays = (Date.now() - new Date(last).getTime()) / (1000 * 60 * 60 * 24);
    return diffDays > 7;
  }, [user.role, data.backupStatus?.lastBackupAt, data.settings?.lastBackupAt]);

  const showFinancialKpi = canViewFinancials(user);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            مرحباً، {user.fullName}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {data.settings?.officeName || 'مكتب المحامي حمزه الشرعة'} · {new Date().toLocaleDateString('ar-JO', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {user.role !== 'accountant' && (
            <button
              type="button"
              onClick={() => onNavigate('cases')}
              className="px-4 py-2 text-xs font-medium bg-[#1E3A5F] text-white rounded-lg hover:bg-[#162C49] transition-colors whitespace-nowrap cursor-pointer"
            >
              إدارة القضايا
            </button>
          )}
          {user.role !== 'accountant' && (
            <button
              type="button"
              onClick={() => onNavigate('ai_assistant')}
              className="px-4 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
            >
              المساعد القانوني الذكي
            </button>
          )}
        </div>
      </div>

      {backupOverdue && (
        <div className="bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800/70 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-800 dark:text-amber-300">
            <HardDriveDownload className="w-4 h-4 shrink-0" />
            <span>
              تذكير أمني: لم يتم أخذ نسخة احتياطية مشفّرة لبيانات المكتب خلال الأيام السبعة الماضية.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('settings', { settingsTab: 'backup' })}
            className="text-xs font-semibold text-[#1E3A5F] dark:text-sky-400 hover:underline whitespace-nowrap cursor-pointer"
          >
            أخذ نسخة احتياطية الآن
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs">
            <span>القضايا النشطة</span>
            <Briefcase className="w-4 h-4" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {metrics.activeCasesCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            موكلون نشطون: <span className="font-mono tabular-nums">{metrics.activeClientsCount}</span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs">
            <span>جلسات الأسبوع القادم</span>
            <Calendar className="w-4 h-4" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {metrics.weekHearingsCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            إجمالي المجدولة: <span className="font-mono tabular-nums">{metrics.totalScheduledHearingsCount}</span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs">
            <span>إجراءات ومواعيد حرجة</span>
            <AlertTriangle className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {metrics.criticalProceduresCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            مدد طعن أو مواعيد متأخرة
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs">
            <span>{showFinancialKpi ? 'الأتعاب المستحقة (JOD)' : 'المهام المفتوحة'}</span>
            {showFinancialKpi ? <Banknote className="w-4 h-4" /> : <CheckSquare className="w-4 h-4" />}
          </div>
          <div className="mt-2 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {showFinancialKpi ? formatJod(metrics.outstandingFees) : metrics.totalOpenTasksCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {showFinancialKpi ? (
              <>المحصّل: <span className="font-mono tabular-nums">{formatJod(metrics.totalPaid)}</span></>
            ) : (
              'مهام قيد المتابعة والتنفيذ'
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {user.role !== 'accountant' && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">الجلسات القادمة</h2>
              <button
                type="button"
                onClick={() => onNavigate('hearings')}
                className="text-xs text-[#1E3A5F] dark:text-sky-400 hover:underline flex items-center gap-1 cursor-pointer"
              >
                عرض التقويم <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {metrics.upcomingHearings.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  لا توجد جلسات مجدولة قادمة حالياً.
                </div>
              ) : (
                metrics.upcomingHearings.map((h) => (
                  <div
                    key={h.id}
                    onClick={() => onOpenCase(h.caseId)}
                    className="px-5 py-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {h.caseTitleSnapshot || h.purpose}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2">
                        <span className="font-mono">{h.caseNumberSnapshot || '—'}</span>
                        <span>·</span>
                        <span>{h.courtNameSnapshot || 'المحكمة'}</span>
                        <span>·</span>
                        <span>{h.purpose}</span>
                      </div>
                    </div>
                    <div className="text-left shrink-0">
                      <div className="text-xs font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        {h.hearingDate}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500">{h.hearingTime}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        )}

        {user.role !== 'accountant' && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">الإجراءات والمدد القانونية</h2>
              <button
                type="button"
                onClick={() => onNavigate('procedures')}
                className="text-xs text-[#1E3A5F] dark:text-sky-400 hover:underline flex items-center gap-1 cursor-pointer"
              >
                عرض الكل <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {metrics.urgentProcedures.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  لا توجد إجراءات قانونية مفتوحة حالياً.
                </div>
              ) : (
                metrics.urgentProcedures.map((p) => {
                  const overdue = p.dueDate < today;
                  return (
                    <div
                      key={p.id}
                      onClick={() => onOpenCase(p.caseId)}
                      className="px-5 py-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">{p.title}</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2">
                          <span>{PROCEDURE_TYPE_LABELS[p.procedureType]}</span>
                          <span>·</span>
                          <span className="font-mono">{p.caseNumberSnapshot || '—'}</span>
                        </div>
                      </div>
                      <div className="text-left shrink-0 space-y-0.5">
                        <div className="text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100">
                          {p.dueDate}
                        </div>
                        <StatusLabel
                          tone={overdue ? 'danger' : p.isStatutoryDeadline ? 'warning' : 'neutral'}
                          text={overdue ? 'متأخر' : p.isStatutoryDeadline ? 'موعد حتمي' : 'قيد المتابعة'}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        )}

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">المهام المفتوحة</h2>
            <button
              type="button"
              onClick={() => onNavigate('tasks')}
              className="text-xs text-[#1E3A5F] dark:text-sky-400 hover:underline flex items-center gap-1 cursor-pointer"
            >
              إدارة المهام <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {metrics.openTasks.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                لا توجد مهام معلقة حالياً.
              </div>
            ) : (
              metrics.openTasks.map((t) => (
                <div key={t.id} className="px-5 py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-white truncate">{t.title}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {t.assignedToName || 'عضو المكتب'} · أولوية: {TASK_PRIORITY_LABELS[t.priority]}
                    </div>
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                    {t.dueDate}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">أحدث نشاطات القضايا</h2>
            <Clock className="w-4 h-4 text-slate-400" />
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.timeline.length === 0 ? (
              data.cases
                .filter((c) => !c.isDeleted)
                .slice(0, 5)
                .map((c) => (
                  <div
                    key={c.id}
                    onClick={() => onOpenCase(c.id)}
                    className="px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 dark:text-white truncate">{c.title}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {c.caseNumber} · {c.clientNameSnapshot}
                      </div>
                    </div>
                    <StatusLabel tone="info" text={CASE_STATUS_LABELS[c.status]} />
                  </div>
                ))
            ) : (
              [...data.timeline]
                .sort((a, b) => timestampToMillis(b.occurredAt) - timestampToMillis(a.occurredAt))
                .slice(0, 6)
                .map((ev) => (
                  <div
                    key={ev.id}
                    onClick={() => onOpenCase(ev.caseId)}
                    className="px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {ev.summaryAr}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {ev.actorName} · {formatTimestamp(ev.occurredAt)}
                      </div>
                    </div>
                  </div>
                ))
            )}
            {data.timeline.length === 0 && data.cases.filter((c) => !c.isDeleted).length === 0 && (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                ابدأ بإضافة أول موكل وقضية لتظهر التحديثات هنا تلقائياً.
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
```

---

## 7. جدول عكس الأنماط لبقية الوحدات (`src/modules/*.tsx` والمكونات الفرعية)

لاسترجاع التصميم الكحلي القديم في `src/modules/*.tsx` و`GlobalSearchModal` و`NotificationsPopover` و`ClientStatementModal` و`ErrorBoundary` و`App.tsx`:

| التصميم الجديد (الطين الرخامي والحجر الوردي) | التصميم القديم المسترجَع (الكحلي الملكي و Slate) |
|---|---|
| `clay-card` | `bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl` |
| `clay-card-sm` | `bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg` |
| `clay-btn-primary rounded-xl` | `bg-[#1E3A5F] text-white rounded-lg hover:bg-[#162C49]` |
| `clay-btn-primary` | `bg-[#1E3A5F] text-white hover:bg-[#162C49]` |
| `bg-[#9E4735]` / `hover:bg-[#853828]` | `bg-[#1E3A5F]` / `hover:bg-[#162C49]` |
| `text-[#9E4735] dark:text-[#DF8671]` | `text-[#1E3A5F] dark:text-sky-400` |
| `text-[#9E4735] dark:text-[#E5937F]` | `text-[#1E3A5F] dark:text-sky-300` |
| `border-[#9E4735]` | `border-[#1E3A5F]` |
| `bg-[#EFE4D8]/65 dark:bg-[#1A161C]/75` | `bg-slate-50/70 dark:bg-slate-950/60` |
| `bg-[#EFE4D8]/65 dark:bg-[#1A161C]` | `bg-slate-50 dark:bg-slate-950` |
| `bg-[#EFE4D8] dark:bg-[#1A161C]` | `bg-slate-100 dark:bg-slate-800` |
| `border-[#8E5C4A]/15 dark:border-[#EBD0C0]/10` | `border-slate-200 dark:border-slate-800` |
| `divide-[#8E5C4A]/10 dark:divide-[#EBD0C0]/10` | `divide-slate-100 dark:divide-slate-800` |

> **ملاحظة GitHub:** بمجرد عمل **Commit** للتغييرات الحالية على GitHub، ستبقى هذه النسخة الاحتياطية محفوظة في `/docs/LEGACY_NAVY_DESIGN_BACKUP.md` إلى جانب سجل الـ Commits السابق في المستودع.
