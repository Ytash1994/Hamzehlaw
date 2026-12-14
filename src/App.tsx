import { useCallback, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, googleProvider, verifyFirestoreConnection } from './lib/firebase';
import { bootstrapOrLoadUserProfile, loadOfficeData } from './lib/firestoreService';
import { canAccessModule } from './lib/permissions';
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
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [aiPreloadCaseId, setAiPreloadCaseId] = useState<string | null>(null);
  const [aiPreloadDoc, setAiPreloadDoc] = useState<LegalDocument | null>(null);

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

  const handleAuthenticatedUser = useCallback(
    async (fbUser: User | null) => {
      if (!fbUser) {
        setUserProfile(null);
        setData(EMPTY_BUNDLE);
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
  };

  const handleSelectModule = (mod: ModuleId) => {
    if (!canAccessModule(userProfile, mod)) return;
    setActiveModule(mod);
    if (mod !== 'cases') {
      setSelectedCaseId(null);
    }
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
        <SettingsView user={userProfile} data={data} onRefresh={handleRefresh} />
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
