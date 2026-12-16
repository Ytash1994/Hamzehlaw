import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { auth, googleProvider, verifyFirestoreConnection } from './lib/firebase';
import { bootstrapOrLoadUserProfile, loadOfficeData } from './lib/firestoreService';
import { canAccessModule } from './lib/permissions';
import {
  runActivityTriggeredDailyBackup,
  shouldTriggerAutoDailyBackupForToday,
} from './lib/autoDailyBackupManager';
import { loadAutoBackupDevicePassphrase } from './lib/localBackupArchiveDb';
import { sanitizeBackupErrorMessage } from './lib/backupEngine';
import type { LegalDocument, ModuleId, OfficeDataBundle, UserProfile } from './types/legal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AppShell } from './components/AppShell';
import { LoginView } from './components/LoginView';
import { DashboardView } from './modules/DashboardView';
import { ClientsView } from './modules/ClientsView';
import { CasesView } from './modules/CasesView';
import { HearingsView } from './modules/HearingsView';
import { ProceduresView } from './modules/ProceduresView';
import { DocumentsView } from './modules/DocumentsView';
import { PoaView } from './modules/PoaView';
import { TasksView } from './modules/TasksView';
import { FinancesView } from './modules/FinancesView';
import { ReportsView } from './modules/ReportsView';
import { UsersView } from './modules/UsersView';
import { AiAssistantView } from './modules/AiAssistantView';
import { AuditLogsView } from './modules/AuditLogsView';
import { SettingsView } from './modules/SettingsView';

const TRIAL_ADMIN_EMAIL = 'admin@hamza-law.jo';

interface AutoBackupBannerState {
  kind: 'running' | 'success' | 'needs_unlock' | 'failed';
  ammanDate: string;
  messageAr: string;
  backupId?: string;
}

const EMPTY_BUNDLE: OfficeDataBundle = {
  settings: null,
  users: [],
  invites: [],
  clients: [],
  opponents: [],
  cases: [],
  hearings: [],
  procedures: [],
  documents: [],
  judgments: [],
  caseNotes: [],
  timeline: [],
  poas: [],
  tasks: [],
  financialEntries: [],
  aiInteractions: [],
  auditLogs: [],
};

function AppContent() {
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [needsConsoleEnableHint, setNeedsConsoleEnableHint] = useState(false);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);

  const [data, setData] = useState<OfficeDataBundle>(EMPTY_BUNDLE);
  const [loadingData, setLoadingData] = useState(false);
  const [activeModule, setActiveModule] = useState<ModuleId>('dashboard');
  const [settingsInitialTab, setSettingsInitialTab] = useState<'general' | 'trash' | 'backup'>('general');
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [aiPreloadCaseId, setAiPreloadCaseId] = useState<string | null>(null);
  const [aiPreloadDoc, setAiPreloadDoc] = useState<LegalDocument | null>(null);

  // Activity-triggered automatic daily backup banner (Owner-only, strictly non-blocking)
  const [autoBackupBanner, setAutoBackupBanner] = useState<AutoBackupBannerState | null>(null);
  const [autoBackupDismissed, setAutoBackupDismissed] = useState(false);
  const autoBackupCheckedUidRef = useRef<string | null>(null);
  const autoBackupInFlightRef = useRef(false);
  const autoBackupLastCheckMsRef = useRef(0);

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
    void verifyFirestoreConnection();
  }, []);

  const refreshOfficeData = useCallback(async (profile: UserProfile) => {
    setLoadingData(true);
    try {
      const bundle = await loadOfficeData(profile);
      setData(bundle);
    } finally {
      setLoadingData(false);
    }
  }, []);

  const executeBackgroundDailyBackup = useCallback(
    async (profile: UserProfile, forceRetry = false) => {
      if (profile.role !== 'owner' || !profile.isActive) return;
      if (autoBackupInFlightRef.current) return;
      autoBackupInFlightRef.current = true;
      autoBackupLastCheckMsRef.current = Date.now();
      try {
        const check = await shouldTriggerAutoDailyBackupForToday({ actor: profile });
        if (!check.needed && !forceRetry) {
          return;
        }
        const ammanDate = check.ammanDate || '';
        const passphrase = await loadAutoBackupDevicePassphrase();
        if (!passphrase) {
          setAutoBackupDismissed(false);
          setAutoBackupBanner({
            kind: 'needs_unlock',
            ammanDate,
            messageAr: `لم تُنشأ نسخة احتياطية كاملة ليوم ${ammanDate} (توقيت الأردن) بعد. فعّل النسخ التلقائي على هذا الجهاز أو أنشئ نسخة كاملة من إعدادات النسخ الاحتياطي — لن يتأثر عملك اليومي.`,
          });
          return;
        }

        setAutoBackupDismissed(false);
        setAutoBackupBanner({
          kind: 'running',
          ammanDate,
          messageAr: `جارٍ إنشاء النسخة الاحتياطية اليومية الكاملة (${ammanDate} — توقيت الأردن) في الخلفية دون تعطيل العمل...`,
        });

        const result = await runActivityTriggeredDailyBackup({
          actor: profile,
          passphrase,
          mode: 'daily_auto_activity',
        });

        if (result.status === 'verified_approved') {
          setAutoBackupBanner({
            kind: 'success',
            ammanDate: result.ammanDate,
            backupId: result.backupId,
            messageAr: `تم إنشاء واعتماد النسخة الاحتياطية اليومية الكاملة ليوم ${result.ammanDate} بنجاح (${result.artifact?.totalAllFirestoreDocs ?? 0} سجل Firestore + ${result.artifact?.attachmentsCount ?? 0} مرفق ثنائي).`,
          });
          // Silently update data bundle in background without blocking interaction
          void loadOfficeData(profile)
            .then((bundle) => setData(bundle))
            .catch(() => {});
        } else {
          // Already backed up today, superseded by newer valid backup, or another device holds lock
          setAutoBackupBanner(null);
        }
      } catch (err) {
        const safeMsg = sanitizeBackupErrorMessage(
          err,
          'تعذّر إكمال النسخة الاحتياطية اليومية التلقائية.'
        );
        setAutoBackupDismissed(false);
        setAutoBackupBanner({
          kind: 'failed',
          ammanDate: '',
          messageAr: `فشل النسخ الاحتياطي اليومي التلقائي: ${safeMsg} (تم الحفاظ على آخر نسخة احتياطية صالحة ومعتمدة دون أي تعديل أو فقدان).`,
        });
      } finally {
        autoBackupInFlightRef.current = false;
      }
    },
    []
  );

  // Trigger non-blocking automatic daily backup check on Admin's first activity of a new Jordan day
  // (including when an already-open Admin tab resumes activity after midnight Asia/Amman).
  useEffect(() => {
    if (!userProfile || userProfile.role !== 'owner' || !userProfile.isActive) {
      autoBackupCheckedUidRef.current = null;
      autoBackupInFlightRef.current = false;
      setAutoBackupBanner(null);
      return;
    }

    let timer: number | undefined;
    if (autoBackupCheckedUidRef.current !== userProfile.uid) {
      autoBackupCheckedUidRef.current = userProfile.uid;
      timer = window.setTimeout(() => {
        void executeBackgroundDailyBackup(userProfile, false);
      }, 1200);
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      const elapsedMs = Date.now() - autoBackupLastCheckMsRef.current;
      if (elapsedMs < 10 * 60 * 1000) return;
      void executeBackgroundDailyBackup(userProfile, false);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [userProfile, executeBackgroundDailyBackup]);

  const handleAuthenticatedUser = useCallback(
    async (fbUser: User | null) => {
      if (!fbUser) {
        setUserProfile(null);
        setData(EMPTY_BUNDLE);
        setAutoBackupBanner(null);
        autoBackupCheckedUidRef.current = null;
        setAuthReady(true);
        return;
      }

      setAuthError(null);
      setNeedsConsoleEnableHint(false);
      try {
        const { profile, unauthorizedReason } = await bootstrapOrLoadUserProfile(fbUser);
        if (!profile) {
          setAuthError(unauthorizedReason || 'غير مصرّح لهذا الحساب بالدخول إلى مكتب المحامي حمزه الشرعة.');
          await signOut(auth);
          setUserProfile(null);
          setData(EMPTY_BUNDLE);
          return;
        }
        setUserProfile(profile);
        await refreshOfficeData(profile);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'تعذّر تحميل بيانات الحساب.';
        setAuthError(msg);
        setUserProfile(null);
      } finally {
        setAuthReady(true);
      }
    },
    [refreshOfficeData]
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      void handleAuthenticatedUser(fbUser);
    });
    return () => unsub();
  }, [handleAuthenticatedUser]);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    setNeedsConsoleEnableHint(false);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذّر إتمام تسجيل الدخول بحساب Google.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(msg);
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handlePasswordSignIn = async (
    username: string,
    password: string,
    mode: 'login' | 'register_admin'
  ) => {
    setSigningIn(true);
    setAuthError(null);
    setNeedsConsoleEnableHint(false);

    const normalizedUser = username.trim().toLowerCase();
    const resolvedEmail = normalizedUser === 'admin' ? TRIAL_ADMIN_EMAIL : normalizedUser;

    if (mode === 'register_admin' && resolvedEmail !== TRIAL_ADMIN_EMAIL) {
      setAuthError('التفعيل لأول مرة مخصّص لاسم المستخدم التجريبي Admin فقط.');
      setSigningIn(false);
      return;
    }

    try {
      if (mode === 'register_admin') {
        await createUserWithEmailAndPassword(auth, resolvedEmail, password);
      } else {
        await signInWithEmailAndPassword(auth, resolvedEmail, password);
      }
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/operation-not-allowed') {
        setNeedsConsoleEnableHint(true);
        setAuthError(
          'مزوّد الدخول بالبريد وكلمة المرور (Email/Password) غير مفعّل بعد في مشروع Firebase.'
        );
      } else if (code === 'auth/email-already-in-use') {
        setAuthError('حساب Admin مفعّل مسبقاً — انتقل إلى تبويب «دخول (Admin)» لتسجيل الدخول.');
      } else if (code === 'auth/invalid-credential' || code === 'auth/user-not-found' || code === 'auth/wrong-password') {
        setAuthError(
          'بيانات الدخول غير صحيحة أو لم يتم تفعيل حساب Admin بعد (جرّب تبويب «تفعيل Admin لأول مرة» عند الاستخدام الأول).'
        );
      } else if (code === 'auth/weak-password') {
        setAuthError('كلمة المرور ضعيفة — يُرجى إدخال 6 أحرف على الأقل.');
      } else {
        setAuthError(err instanceof Error ? err.message : 'تعذّر تسجيل الدخول.');
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleLogout = async () => {
    await signOut(auth);
    setUserProfile(null);
    setData(EMPTY_BUNDLE);
    setActiveModule('dashboard');
    setSelectedCaseId(null);
    setAutoBackupBanner(null);
    autoBackupCheckedUidRef.current = null;
  };

  const handleSelectModule = (mod: ModuleId) => {
    if (!canAccessModule(userProfile, mod)) return;
    if (mod === 'settings') {
      setSettingsInitialTab('general');
    }
    setActiveModule(mod);
    if (mod !== 'cases') {
      setSelectedCaseId(null);
    }
  };

  const handleOpenBackupSettings = () => {
    if (!canAccessModule(userProfile, 'settings')) return;
    setSettingsInitialTab('backup');
    setActiveModule('settings');
  };

  const handleOpenCase = (caseId: string) => {
    setSelectedCaseId(caseId);
    setActiveModule('cases');
  };

  const handleOpenAiForCase = (caseId: string) => {
    if (!canAccessModule(userProfile, 'ai_assistant')) return;
    setAiPreloadCaseId(caseId);
    setAiPreloadDoc(null);
    setActiveModule('ai_assistant');
  };

  const handleSendDocumentToAi = (docItem: LegalDocument) => {
    if (!canAccessModule(userProfile, 'ai_assistant')) return;
    setAiPreloadDoc(docItem);
    setAiPreloadCaseId(null);
    setActiveModule('ai_assistant');
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6" dir="rtl">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 border-2 border-[#1E3A5F] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs text-slate-600 dark:text-slate-400">جارٍ تهيئة نظام مكتبي القانوني...</p>
        </div>
      </div>
    );
  }

  if (!userProfile) {
    return (
      <LoginView
        onGoogleSignIn={() => void handleGoogleSignIn()}
        onPasswordSignIn={(u, p, m) => void handlePasswordSignIn(u, p, m)}
        loading={signingIn}
        errorMessage={authError}
        needsConsoleEnableHint={needsConsoleEnableHint}
      />
    );
  }

  const effectiveModule: ModuleId = canAccessModule(userProfile, activeModule) ? activeModule : 'dashboard';
  const activeCase = selectedCaseId ? data.cases.find((c) => c.id === selectedCaseId) : undefined;
  const officeName = data.settings?.officeName || 'مكتب المحامي حمزه الشرعة';

  const handleRefresh = async () => {
    await refreshOfficeData(userProfile);
  };

  return (
    <AppShell
      activeModule={effectiveModule}
      onSelectModule={handleSelectModule}
      onOpenCase={handleOpenCase}
      breadcrumbSub={effectiveModule === 'cases' && activeCase ? `قضية رقم ${activeCase.caseNumber}` : undefined}
      user={userProfile}
      data={data}
      officeName={officeName}
      darkMode={darkMode}
      onToggleDark={() => setDarkMode((d) => !d)}
      onRefresh={() => void handleRefresh()}
      refreshing={loadingData}
      onLogout={() => void handleLogout()}
    >
      {userProfile.role === 'owner' && autoBackupBanner && !autoBackupDismissed && (
        <div
          className={`mb-4 p-3 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2.5 ${
            autoBackupBanner.kind === 'failed'
              ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-800 dark:text-red-200'
              : autoBackupBanner.kind === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                : autoBackupBanner.kind === 'running'
                  ? 'bg-sky-50 dark:bg-sky-950/30 border-sky-200 dark:border-sky-900 text-sky-900 dark:text-sky-200'
                  : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {autoBackupBanner.kind === 'failed' ? (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            ) : autoBackupBanner.kind === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : autoBackupBanner.kind === 'running' ? (
              <RefreshCw className="w-4 h-4 shrink-0 animate-spin" />
            ) : (
              <ShieldCheck className="w-4 h-4 shrink-0" />
            )}
            <span>{autoBackupBanner.messageAr}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {autoBackupBanner.kind === 'failed' && (
              <button
                type="button"
                onClick={() => void executeBackgroundDailyBackup(userProfile, true)}
                className="px-3 py-1 rounded-lg bg-red-700 text-white font-semibold hover:bg-red-800 cursor-pointer"
              >
                إعادة المحاولة
              </button>
            )}
            {(autoBackupBanner.kind === 'needs_unlock' ||
              autoBackupBanner.kind === 'failed' ||
              autoBackupBanner.kind === 'success') && (
              <button
                type="button"
                onClick={handleOpenBackupSettings}
                className="px-3 py-1 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-current/25 font-semibold hover:bg-white cursor-pointer"
              >
                إعدادات النسخ الاحتياطي
              </button>
            )}
            {autoBackupBanner.kind !== 'running' && (
              <button
                type="button"
                onClick={() => setAutoBackupDismissed(true)}
                aria-label="إغلاق التنبيه"
                className="p-1 rounded-md hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {effectiveModule === 'dashboard' && (
        <DashboardView
          user={userProfile}
          data={data}
          onNavigate={handleSelectModule}
          onOpenCase={handleOpenCase}
        />
      )}
      {effectiveModule === 'clients' && (
        <ClientsView
          user={userProfile}
          data={data}
          onRefresh={handleRefresh}
          onOpenCase={handleOpenCase}
        />
      )}
      {effectiveModule === 'cases' && (
        <CasesView
          user={userProfile}
          data={data}
          selectedCaseId={selectedCaseId}
          onSelectCase={setSelectedCaseId}
          onRefresh={handleRefresh}
          onOpenAiForCase={handleOpenAiForCase}
        />
      )}
      {effectiveModule === 'hearings' && (
        <HearingsView
          user={userProfile}
          data={data}
          onRefresh={handleRefresh}
          onOpenCase={handleOpenCase}
        />
      )}
      {effectiveModule === 'procedures' && (
        <ProceduresView
          user={userProfile}
          data={data}
          onRefresh={handleRefresh}
          onOpenCase={handleOpenCase}
        />
      )}
      {effectiveModule === 'documents' && (
        <DocumentsView
          user={userProfile}
          data={data}
          onRefresh={handleRefresh}
          onOpenCase={handleOpenCase}
          onSendDocumentToAi={handleSendDocumentToAi}
        />
      )}
      {effectiveModule === 'poa' && (
        <PoaView user={userProfile} data={data} onRefresh={handleRefresh} />
      )}
      {effectiveModule === 'tasks' && (
        <TasksView user={userProfile} data={data} onRefresh={handleRefresh} />
      )}
      {effectiveModule === 'finances' && (
        <FinancesView
          user={userProfile}
          data={data}
          onRefresh={handleRefresh}
          onOpenCase={handleOpenCase}
        />
      )}
      {effectiveModule === 'reports' && (
        <ReportsView user={userProfile} data={data} />
      )}
      {effectiveModule === 'users' && (
        <UsersView user={userProfile} data={data} onRefresh={handleRefresh} />
      )}
      {effectiveModule === 'ai_assistant' && (
        <AiAssistantView
          user={userProfile}
          data={data}
          preloadedCaseId={aiPreloadCaseId}
          preloadedDoc={aiPreloadDoc}
          onClearPreload={() => {
            setAiPreloadCaseId(null);
            setAiPreloadDoc(null);
          }}
          onRefresh={handleRefresh}
        />
      )}
      {effectiveModule === 'audit_logs' && <AuditLogsView data={data} />}
      {effectiveModule === 'settings' && (
        <SettingsView
          user={userProfile}
          data={data}
          onRefresh={handleRefresh}
          initialTab={settingsInitialTab}
        />
      )}
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
