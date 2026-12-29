import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { AlertTriangle, CheckCircle2, Lock, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { auth, googleProvider, verifyFirestoreConnection } from './lib/firebase';
import {
  bootstrapOrLoadUserProfile,
  CORE_OFFICE_DATA_SLICES,
  DEFAULT_AUDIT_LOGS_LIMIT,
  loadOfficeData,
  loadOfficeDataSlices,
  MODULE_REFRESH_SLICES,
  runAutomaticRetentionCleanup,
  type OfficeDataSlice,
} from './lib/firestoreService';
import { canAccessModule, canInviteTeamMembers, canManageBackups } from './lib/permissions';
import {
  runActivityTriggeredDailyBackup,
  shouldTriggerAutoDailyBackupForToday,
} from './lib/autoDailyBackupManager';
import { loadAutoBackupDevicePassphrase } from './lib/localBackupArchiveDb';
import { formatAmmanDateKey, sanitizeBackupErrorMessage } from './lib/backupEngine';
import type {
  LegalDocument,
  ModuleId,
  ModuleNavigationOptions,
  OfficeDataBundle,
  UserProfile,
} from './types/legal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AppShell, MODULE_TITLES, getSubmenuLabel, type BreadcrumbItem } from './components/AppShell';
import { LoginView } from './components/LoginView';
import { ConfirmActionModal, DashboardSkeleton, ModuleViewSkeleton } from './components/UiPrimitives';
import { DashboardView } from './modules/DashboardView';
import { useThemeMode } from './hooks/useThemeMode';
import { useCalendarMode } from './hooks/useCalendarMode';

const ClientsView = lazy(() => import('./modules/ClientsView').then((m) => ({ default: m.ClientsView })));
const CasesView = lazy(() => import('./modules/CasesView').then((m) => ({ default: m.CasesView })));
const HearingsView = lazy(() => import('./modules/HearingsView').then((m) => ({ default: m.HearingsView })));
const ProceduresView = lazy(() => import('./modules/ProceduresView').then((m) => ({ default: m.ProceduresView })));
const DocumentsView = lazy(() => import('./modules/DocumentsView').then((m) => ({ default: m.DocumentsView })));
const PoaView = lazy(() => import('./modules/PoaView').then((m) => ({ default: m.PoaView })));
const MojPortalView = lazy(() => import('./modules/MojPortalView').then((m) => ({ default: m.MojPortalView })));
const TasksView = lazy(() => import('./modules/TasksView').then((m) => ({ default: m.TasksView })));
const FinancesView = lazy(() => import('./modules/FinancesView').then((m) => ({ default: m.FinancesView })));
const ReportsView = lazy(() => import('./modules/ReportsView').then((m) => ({ default: m.ReportsView })));
const UsersView = lazy(() => import('./modules/UsersView').then((m) => ({ default: m.UsersView })));
const AiAssistantView = lazy(() => import('./modules/AiAssistantView').then((m) => ({ default: m.AiAssistantView })));
const AuditLogsView = lazy(() => import('./modules/AuditLogsView').then((m) => ({ default: m.AuditLogsView })));
const SettingsView = lazy(() => import('./modules/SettingsView').then((m) => ({ default: m.SettingsView })));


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
  const [activeSubmenuKey, setActiveSubmenuKey] = useState<string | null>(null);
  const [navIntent, setNavIntent] = useState<ModuleNavigationOptions | null>(null);
  const [navIntentNonce, setNavIntentNonce] = useState(0);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'general' | 'trash' | 'backup'>('general');
  const [settingsTabNonce, setSettingsTabNonce] = useState(0);
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [aiPreloadCaseId, setAiPreloadCaseId] = useState<string | null>(null);
  const [aiPreloadDoc, setAiPreloadDoc] = useState<LegalDocument | null>(null);
  const [hasUnsavedDraft, setHasUnsavedDraft] = useState(false);
  const [pendingNavAction, setPendingNavAction] = useState<(() => void) | null>(null);
  const [isScreenLocked, setIsScreenLocked] = useState(false);
  const [discardDraftNonce, setDiscardDraftNonce] = useState(0);

  // Activity-triggered automatic daily backup banner (Owner-only, strictly non-blocking)
  const [autoBackupBanner, setAutoBackupBanner] = useState<AutoBackupBannerState | null>(null);
  const [autoBackupDismissed, setAutoBackupDismissed] = useState(false);
  const autoBackupCheckedUidRef = useRef<string | null>(null);
  const autoBackupInFlightRef = useRef(false);
  const autoBackupLastCheckMsRef = useRef(0);
  const approvedAmmanDateRef = useRef<string | null>(null);
  const scheduledBackupTimerRef = useRef<number | null>(null);

  // Track which deferred heavy slices (documents, caseNotes, auditLogs, aiInteractions, invites, backupStatus) have been loaded
  const loadedDeferredRef = useRef<Set<OfficeDataSlice>>(new Set());
  const sliceSeqRef = useRef<Partial<Record<OfficeDataSlice, number>>>({});
  const timelineStaleRef = useRef(false);
  const lastManualRefreshMsRef = useRef(0);
  const [auditLogsLimit, setAuditLogsLimit] = useState(DEFAULT_AUDIT_LOGS_LIMIT);
  const auditLogsLimitRef = useRef(auditLogsLimit);
  auditLogsLimitRef.current = auditLogsLimit;
  const [loadingDeferred, setLoadingDeferred] = useState(false);
  const [hasLoadedCoreOnce, setHasLoadedCoreOnce] = useState(false);

  const [darkMode, setDarkMode] = useThemeMode();
  const [calendarMode, setCalendarMode] = useCalendarMode();

  // Privacy Auto-Lock after 15 minutes of inactivity to protect client & case confidentiality
  useEffect(() => {
    if (!userProfile || isScreenLocked) return;
    const IDLE_LOCK_MS = 15 * 60 * 1000;
    let timerId = window.setTimeout(() => setIsScreenLocked(true), IDLE_LOCK_MS);
    const resetTimer = () => {
      window.clearTimeout(timerId);
      timerId = window.setTimeout(() => setIsScreenLocked(true), IDLE_LOCK_MS);
    };
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
    for (const ev of events) {
      window.addEventListener(ev, resetTimer, { passive: true });
    }
    return () => {
      window.clearTimeout(timerId);
      for (const ev of events) {
        window.removeEventListener(ev, resetTimer);
      }
    };
  }, [userProfile, isScreenLocked]);

  useEffect(() => {
    void verifyFirestoreConnection();
  }, []);

  const refreshOfficeData = useCallback(async (profile: UserProfile) => {
    setLoadingData(true);
    try {
      // Load core operational collections immediately; defer documents, caseNotes, audit/AI/invites/backupStatus until opened
      const bundle = await loadOfficeData(profile, { includeDeferred: false });
      loadedDeferredRef.current.clear();
      sliceSeqRef.current = {};
      timelineStaleRef.current = false;
      setAuditLogsLimit(DEFAULT_AUDIT_LOGS_LIMIT);
      setData(bundle);
    } finally {
      setLoadingData(false);
      setHasLoadedCoreOnce(true);
    }
  }, []);

  const refreshOfficeSlices = useCallback(
    async (
      profile: UserProfile,
      slices: readonly OfficeDataSlice[],
      options?: { auditLogsLimit?: number; silent?: boolean }
    ) => {
      const seqBySlice: Partial<Record<OfficeDataSlice, number>> = {};
      for (const s of slices) {
        const nextSeq = (sliceSeqRef.current[s] ?? 0) + 1;
        sliceSeqRef.current[s] = nextSeq;
        seqBySlice[s] = nextSeq;
      }
      if (!options?.silent) setLoadingData(true);
      try {
        const partial = await loadOfficeDataSlices(profile, slices, {
          auditLogsLimit: options?.auditLogsLimit ?? auditLogsLimitRef.current,
        });
        // Merge only slices whose sequence number is still the latest (prevents stale overwrites)
        setData((prev) => {
          const next = { ...prev };
          for (const s of slices) {
            if (sliceSeqRef.current[s] === seqBySlice[s] && s in partial) {
              (next as Record<string, unknown>)[s] = (partial as Record<string, unknown>)[s];
            }
          }
          return next;
        });
        for (const s of slices) {
          if (
            s === 'documents' ||
            s === 'caseNotes' ||
            s === 'auditLogs' ||
            s === 'aiInteractions' ||
            s === 'invites' ||
            s === 'backupStatus'
          ) {
            loadedDeferredRef.current.add(s);
          }
        }
        if (slices.includes('timeline')) {
          timelineStaleRef.current = false;
        } else if (
          slices.some((s) =>
            ['cases', 'hearings', 'procedures', 'documents', 'poas', 'financialEntries', 'judgments', 'caseNotes'].includes(s)
          )
        ) {
          // Mark timeline stale instead of re-reading 80 timeline docs on every mutation
          timelineStaleRef.current = true;
        }
        // Any non-audit mutation writes a new audit entry, so mark auditLogs stale until Owner opens that tab
        if (!slices.includes('auditLogs')) {
          loadedDeferredRef.current.delete('auditLogs');
        }
      } finally {
        if (!options?.silent) setLoadingData(false);
      }
    },
    []
  );

  // Capture-phase keyboard guard while privacy-locked so Escape/Ctrl+K/Ctrl+P never reach hidden modals
  useEffect(() => {
    if (!isScreenLocked) return;
    const blockKeysWhileLocked = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (key === 'escape' || ((e.ctrlKey || e.metaKey) && (key === 'k' || key === 'p'))) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener('keydown', blockKeysWhileLocked, true);
    return () => window.removeEventListener('keydown', blockKeysWhileLocked, true);
  }, [isScreenLocked]);

  const handleEnsureDocumentsLoaded = useCallback(() => {
    if (!userProfile || loadedDeferredRef.current.has('documents')) return;
    void refreshOfficeSlices(userProfile, ['documents'], { silent: true }).catch(() => {});
  }, [userProfile, refreshOfficeSlices]);

  const handleEnsureTimelineFresh = useCallback(() => {
    if (!userProfile || !timelineStaleRef.current) return;
    void refreshOfficeSlices(userProfile, ['timeline'], { silent: true }).catch(() => {});
  }, [userProfile, refreshOfficeSlices]);

  // Lazily fetch heavy deferred collections ONLY when the user navigates to their screen
  useEffect(() => {
    if (!userProfile || isScreenLocked) return;
    const needed: OfficeDataSlice[] = [];
    if (
      (activeModule === 'cases' ||
        activeModule === 'documents' ||
        activeModule === 'ai_assistant' ||
        activeModule === 'settings') &&
      !loadedDeferredRef.current.has('documents')
    ) {
      needed.push('documents');
    }
    if (
      (activeModule === 'cases' || activeModule === 'settings') &&
      !loadedDeferredRef.current.has('caseNotes')
    ) {
      needed.push('caseNotes');
    }
    if (
      (activeModule === 'dashboard' || (activeModule === 'cases' && Boolean(selectedCaseId))) &&
      timelineStaleRef.current
    ) {
      needed.push('timeline');
    }
    if (
      activeModule === 'audit_logs' &&
      userProfile.role === 'owner' &&
      !loadedDeferredRef.current.has('auditLogs')
    ) {
      needed.push('auditLogs');
    }
    if (
      activeModule === 'ai_assistant' &&
      userProfile.role !== 'accountant' &&
      !loadedDeferredRef.current.has('aiInteractions')
    ) {
      needed.push('aiInteractions');
    }
    if (
      activeModule === 'users' &&
      canInviteTeamMembers(userProfile) &&
      !loadedDeferredRef.current.has('invites')
    ) {
      needed.push('invites');
    }
    if (
      activeModule === 'settings' &&
      canManageBackups(userProfile) &&
      !loadedDeferredRef.current.has('backupStatus')
    ) {
      needed.push('backupStatus');
    }
    if (needed.length === 0) return;

    const seqBySlice: Partial<Record<OfficeDataSlice, number>> = {};
    for (const s of needed) {
      const nextSeq = (sliceSeqRef.current[s] ?? 0) + 1;
      sliceSeqRef.current[s] = nextSeq;
      seqBySlice[s] = nextSeq;
    }

    let cancelled = false;
    setLoadingDeferred(true);
    void loadOfficeDataSlices(userProfile, needed, { auditLogsLimit })
      .then((partial) => {
        if (cancelled) return;
        for (const s of needed) {
          if (sliceSeqRef.current[s] !== seqBySlice[s]) continue;
          if (s === 'timeline') {
            timelineStaleRef.current = false;
          } else {
            loadedDeferredRef.current.add(s);
          }
        }
        setData((prev) => {
          const next = { ...prev };
          for (const s of needed) {
            if (sliceSeqRef.current[s] === seqBySlice[s] && s in partial) {
              (next as Record<string, unknown>)[s] = (partial as Record<string, unknown>)[s];
            }
          }
          return next;
        });
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingDeferred(false);
      });

    return () => {
      cancelled = true;
    };
  }, [userProfile, activeModule, selectedCaseId, auditLogsLimit, isScreenLocked]);

  const executeBackgroundDailyBackup = useCallback(
    async (profile: UserProfile, forceRetry = false) => {
      if (!canManageBackups(profile)) return;
      if (autoBackupInFlightRef.current) return;
      autoBackupInFlightRef.current = true;
      autoBackupLastCheckMsRef.current = Date.now();
      try {
        const check = await shouldTriggerAutoDailyBackupForToday({ actor: profile });
        if (!check.needed && !forceRetry) {
          if (check.reason === 'ALREADY_BACKED_UP_TODAY' && check.ammanDate) {
            approvedAmmanDateRef.current = check.ammanDate;
          } else if (
            check.reason === 'BEFORE_SCHEDULED_TIME' &&
            typeof check.msUntilScheduledTime === 'number' &&
            check.msUntilScheduledTime > 0
          ) {
            // Arm ONE exact client timer for 3:00 PM Asia/Amman (zero polling, zero extra Firestore reads)
            if (scheduledBackupTimerRef.current !== null) {
              window.clearTimeout(scheduledBackupTimerRef.current);
            }
            const waitMs = Math.min(check.msUntilScheduledTime + 1500, 24 * 60 * 60 * 1000);
            scheduledBackupTimerRef.current = window.setTimeout(() => {
              scheduledBackupTimerRef.current = null;
              void executeBackgroundDailyBackup(profile, false);
            }, waitMs);
          }
          return;
        }
        const ammanDate = check.ammanDate || '';
        const passphrase = await loadAutoBackupDevicePassphrase();
        if (!passphrase) {
          setAutoBackupDismissed(false);
          setAutoBackupBanner({
            kind: 'needs_unlock',
            ammanDate,
            messageAr: `حان موعد النسخة الاحتياطية اليومية (الساعة 3:00 عصراً بتوقيت الأردن — ${ammanDate}). فعّل النسخ التلقائي على هذا الجهاز أو أنشئ نسخة كاملة من إعدادات النسخ الاحتياطي — لن يتأثر عملك اليومي.`,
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
          approvedAmmanDateRef.current = result.ammanDate;
          setAutoBackupBanner({
            kind: 'success',
            ammanDate: result.ammanDate,
            backupId: result.backupId,
            messageAr: `تم إنشاء واعتماد النسخة الاحتياطية اليومية الكاملة ليوم ${result.ammanDate} بنجاح (${result.artifact?.totalAllFirestoreDocs ?? 0} سجل Firestore + ${result.artifact?.attachmentsCount ?? 0} مرفق ثنائي).`,
          });
          // Targeted 2-doc refresh instead of re-reading all 16 collections
          void refreshOfficeSlices(profile, ['settings', 'backupStatus'], { silent: true }).catch(
            () => {}
          );
        } else {
          if (result.status === 'skipped_already_done' && result.ammanDate) {
            approvedAmmanDateRef.current = result.ammanDate;
          }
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
    [refreshOfficeSlices]
  );

  // Trigger non-blocking automatic daily backup check on Admin / authorized backup manager's first activity
  // of a new Jordan day (including when an already-open tab resumes activity after midnight Asia/Amman).
  useEffect(() => {
    if (!userProfile || !canManageBackups(userProfile)) {
      autoBackupCheckedUidRef.current = null;
      autoBackupInFlightRef.current = false;
      approvedAmmanDateRef.current = null;
      if (scheduledBackupTimerRef.current !== null) {
        window.clearTimeout(scheduledBackupTimerRef.current);
        scheduledBackupTimerRef.current = null;
      }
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
      // Zero Firestore reads on visibilitychange if today's Jordan day is already confirmed backed up
      try {
        if (approvedAmmanDateRef.current && approvedAmmanDateRef.current === formatAmmanDateKey(Date.now())) {
          return;
        }
      } catch {
        // Fallback to server check if Date formatting fails
      }
      void executeBackgroundDailyBackup(userProfile, false);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      if (scheduledBackupTimerRef.current !== null) {
        window.clearTimeout(scheduledBackupTimerRef.current);
        scheduledBackupTimerRef.current = null;
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [userProfile, executeBackgroundDailyBackup]);

  // Background retention cleanup: purge expired soft-deleted trash and old AI logs (>90 days)
  // once every 24h for Admin/Owner accounts without blocking UI rendering.
  useEffect(() => {
    if (!userProfile || userProfile.role !== 'owner' || !data.settings) return;
    const timer = window.setTimeout(() => {
      void runAutomaticRetentionCleanup(userProfile, data.settings).catch(() => {});
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [userProfile, data.settings]);

  const handleAuthenticatedUser = useCallback(
    async (fbUser: User | null) => {
      if (!fbUser) {
        try {
          window.localStorage.removeItem('hamzehlaw_moj_doc_studio_draft_v1');
          window.localStorage.removeItem('hamzehlaw_moj_contract_draft_v1');
        } catch {
          // Ignore storage access errors
        }
        setUserProfile(null);
        setData(EMPTY_BUNDLE);
        setAutoBackupBanner(null);
        setIsScreenLocked(false);
        setHasUnsavedDraft(false);
        setPendingNavAction(null);
        autoBackupCheckedUidRef.current = null;
        approvedAmmanDateRef.current = null;
        loadedDeferredRef.current.clear();
        sliceSeqRef.current = {};
        timelineStaleRef.current = false;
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
    password: string
  ) => {
    setSigningIn(true);
    setAuthError(null);
    setNeedsConsoleEnableHint(false);

    const normalizedUser = username.trim().toLowerCase();
    if (normalizedUser === 'admin' || normalizedUser === 'admin@hamza-law.jo') {
      setAuthError(
        'تم إلغاء حساب التجربة نهائياً. يُرجى الدخول بحساب Google المصرّح به لمكتب المحاماة.'
      );
      setSigningIn(false);
      return;
    }

    try {
      await signInWithEmailAndPassword(auth, normalizedUser, password);
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/operation-not-allowed') {
        setNeedsConsoleEnableHint(true);
        setAuthError(
          'مزوّد الدخول بالبريد وكلمة المرور (Email/Password) غير مفعّل بعد في مشروع Firebase.'
        );
      } else if (code === 'auth/invalid-credential' || code === 'auth/user-not-found' || code === 'auth/wrong-password') {
        setAuthError(
          'بيانات الدخول غير صحيحة. يُرجى التحقق من اسم المستخدم وكلمة المرور أو الدخول بحساب Google المصرّح به.'
        );
      } else if (
        err instanceof Error &&
        (err.message.includes('auth/network-request-failed') || err.message.toLowerCase().includes('network'))
      ) {
        setAuthError('تعذّر الاتصال بخادم المصادقة حالياً. يُرجى التحقق من اتصال الإنترنت ثم المحاولة مجدداً.');
      } else {
        setAuthError('تعذّر تسجيل الدخول. يُرجى التحقق من البيانات والمحاولة مجدداً.');
      }
    } finally {
      setSigningIn(false);
    }
  };

  const performLogout = async () => {
    try {
      window.localStorage.removeItem('hamzehlaw_moj_doc_studio_draft_v1');
      window.localStorage.removeItem('hamzehlaw_moj_contract_draft_v1');
    } catch {
      // Ignore storage errors
    }
    await signOut(auth);
    setUserProfile(null);
    setData(EMPTY_BUNDLE);
    setActiveModule('dashboard');
    setSelectedCaseId(null);
    setAutoBackupBanner(null);
    setIsScreenLocked(false);
    setHasUnsavedDraft(false);
    setPendingNavAction(null);
    setHasLoadedCoreOnce(false);
    loadedDeferredRef.current.clear();
    sliceSeqRef.current = {};
    timelineStaleRef.current = false;
    autoBackupCheckedUidRef.current = null;
  };

  const runWithUnsavedGuard = (action: () => void) => {
    if (hasUnsavedDraft) {
      setPendingNavAction(() => action);
      return;
    }
    action();
  };

  const handleLogout = () => {
    runWithUnsavedGuard(() => {
      void performLogout();
    });
  };

  const handleSelectModule = (mod: ModuleId, options?: ModuleNavigationOptions) => {
    if (!canAccessModule(userProfile, mod)) return;
    runWithUnsavedGuard(() => {
      if (mod === 'settings') {
        const nextTab = userProfile?.role === 'owner' ? (options?.settingsTab ?? 'general') : 'backup';
        setSettingsInitialTab(nextTab);
        setSettingsTabNonce((n) => n + 1);
      }
      setActiveSubmenuKey(options?.submenuKey ?? null);
      if (options) {
        setNavIntent(options);
        setNavIntentNonce((n) => n + 1);
      } else if (mod === 'moj_studio') {
        setNavIntent({ mojTab: 'overview' });
        setNavIntentNonce((n) => n + 1);
      } else {
        setNavIntent(null);
      }
      setActiveModule(mod);
      if (mod !== 'cases' || options?.casesStatus !== undefined || options?.openCreate) {
        setSelectedCaseId(null);
      }
    });
  };

  const handleOpenBackupSettings = () => {
    if (!canAccessModule(userProfile, 'settings')) return;
    runWithUnsavedGuard(() => {
      setSettingsInitialTab('backup');
      setSettingsTabNonce((n) => n + 1);
      setActiveModule('settings');
    });
  };

  const handleOpenCase = (caseId: string) => {
    runWithUnsavedGuard(() => {
      setSelectedCaseId(caseId);
      setActiveModule('cases');
    });
  };

  const handleOpenAiForCase = (caseId: string) => {
    if (!canAccessModule(userProfile, 'ai_assistant')) return;
    runWithUnsavedGuard(() => {
      setAiPreloadCaseId(caseId);
      setAiPreloadDoc(null);
      setActiveModule('ai_assistant');
    });
  };

  const handleSendDocumentToAi = (docItem: LegalDocument) => {
    if (!canAccessModule(userProfile, 'ai_assistant')) return;
    runWithUnsavedGuard(() => {
      setAiPreloadDoc(docItem);
      setAiPreloadCaseId(null);
      setActiveModule('ai_assistant');
    });
  };

  const handleOpenMojForCase = (caseId: string) => {
    handleSelectModule('moj_studio', {
      mojTab: 'studio',
      mojPreloadCaseId: caseId,
      submenuKey: 'moj:studio',
    });
  };

  const handleOpenSmsParser = () => {
    handleSelectModule('moj_studio', {
      mojTab: 'parser',
      submenuKey: 'moj:parser',
    });
  };

  if (!authReady) {
    return (
      <div className="min-h-screen clay-canvas-bg flex items-center justify-center p-6" dir="rtl">
        <div className="text-center space-y-2.5">
          <div className="w-8 h-8 border-2 border-[#9E4735] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs text-[#6E5F5A] dark:text-[#B6A69E]">جارٍ تهيئة نظام مكتبي القانوني...</p>
        </div>
      </div>
    );
  }

  if (!userProfile) {
    return (
      <LoginView
        onGoogleSignIn={() => void handleGoogleSignIn()}
        onPasswordSignIn={(u, p) => void handlePasswordSignIn(u, p)}
        loading={signingIn}
        errorMessage={authError}
        needsConsoleEnableHint={needsConsoleEnableHint}
      />
    );
  }

  const effectiveModule: ModuleId = canAccessModule(userProfile, activeModule) ? activeModule : 'dashboard';
  const activeCase = selectedCaseId ? data.cases.find((c) => c.id === selectedCaseId) : undefined;
  const officeName = data.settings?.officeName || 'مكتب المحامي حمزه الشرعة';

  const breadcrumbs: BreadcrumbItem[] = (() => {
    if (effectiveModule === 'dashboard') {
      return [{ label: MODULE_TITLES.dashboard }];
    }
    const items: BreadcrumbItem[] = [
      {
        label: MODULE_TITLES.dashboard,
        onClick: () => handleSelectModule('dashboard'),
      },
    ];
    const submenuLabel =
      activeSubmenuKey && !activeSubmenuKey.endsWith(':all') && !activeSubmenuKey.endsWith(':list')
        ? getSubmenuLabel(effectiveModule, activeSubmenuKey)
        : undefined;
    if (effectiveModule === 'cases' && activeCase) {
      items.push({
        label: MODULE_TITLES.cases,
        onClick: () => handleSelectModule('cases'),
      });
      items.push({ label: `قضية رقم ${activeCase.caseNumber}` });
    } else if (submenuLabel) {
      items.push({
        label: MODULE_TITLES[effectiveModule],
        onClick: () => handleSelectModule(effectiveModule),
      });
      items.push({ label: submenuLabel });
    } else {
      items.push({ label: MODULE_TITLES[effectiveModule] });
    }
    return items;
  })();

  const isInitialCoreLoading = loadingData && !hasLoadedCoreOnce;
  const isDeferredOrInitialLoading = loadingDeferred || isInitialCoreLoading;

  const handleModuleRefresh = async (
    moduleId: ModuleId,
    customSlices?: readonly OfficeDataSlice[]
  ) => {
    const slices =
      customSlices && customSlices.length > 0
        ? customSlices
        : MODULE_REFRESH_SLICES[moduleId] ?? CORE_OFFICE_DATA_SLICES;
    await refreshOfficeSlices(userProfile, slices);
  };

  const handleTopBarRefresh = async () => {
    const now = Date.now();
    if (now - lastManualRefreshMsRef.current < 2000) return;
    lastManualRefreshMsRef.current = now;
    // Refresh active module's minimal slices (or core operational slices on dashboard/reports)
    const activeSlices = MODULE_REFRESH_SLICES[effectiveModule] ?? CORE_OFFICE_DATA_SLICES;
    await refreshOfficeSlices(userProfile, activeSlices);
  };

  const handleLoadMoreAuditLogs = async () => {
    const nextLimit = auditLogsLimit + DEFAULT_AUDIT_LOGS_LIMIT;
    setAuditLogsLimit(nextLimit);
    await refreshOfficeSlices(userProfile, ['auditLogs'], { auditLogsLimit: nextLimit });
  };

  return (
    <>
      {isScreenLocked && (
        <div
          className="fixed inset-0 z-[100] bg-[#1E1918] flex items-center justify-center p-4"
          dir="rtl"
          role="dialog"
          aria-modal="true"
          aria-label="قفل الشاشة التلقائي لحماية الخصوصية"
        >
          <div className="clay-card max-w-md w-full p-6 text-center space-y-4">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-[#9E4735]/15 text-[#9E4735] dark:text-[#DF8671] flex items-center justify-center">
              <Lock className="w-7 h-7" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-bold text-[#2C2422] dark:text-[#F5EDE4]">
                تم قفل الشاشة تلقائياً لحماية سرية الملفات
              </h2>
              <p className="text-xs text-[#574843] dark:text-[#C7B8B0] leading-relaxed">
                لم يُسجّل أي نشاط لمدة 15 دقيقة. تم إخفاء محتوى الشاشة ومنع البحث والطباعة مؤقتاً مع الاحتفاظ بأي نموذج كنت تعمل عليه دون فقدان.
              </p>
              <p className="text-xs font-semibold text-[#9E4735] dark:text-[#DF8671]">
                المستخدم الحالي: {userProfile.fullName}
              </p>
            </div>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-2 pt-2">
              <button
                type="button"
                autoFocus
                onClick={() => setIsScreenLocked(false)}
                className="w-full sm:w-auto px-5 py-2.5 text-xs font-semibold clay-btn-primary rounded-xl cursor-pointer"
              >
                متابعة العمل (إلغاء القفل)
              </button>
              <button
                type="button"
                onClick={() => void performLogout()}
                className="w-full sm:w-auto px-4 py-2.5 text-xs font-semibold clay-btn-secondary rounded-xl cursor-pointer"
              >
                تسجيل الخروج
              </button>
            </div>
          </div>
        </div>
      )}

      <div className={isScreenLocked ? 'hidden no-print' : undefined} aria-hidden={isScreenLocked || undefined}>
        <AppShell
          activeModule={effectiveModule}
          activeSubmenuKey={activeSubmenuKey}
          onSelectModule={handleSelectModule}
          onOpenCase={handleOpenCase}
          breadcrumbs={breadcrumbs}
          calendarMode={calendarMode}
          onChangeCalendarMode={setCalendarMode}
          user={userProfile}
          data={data}
          officeName={officeName}
          darkMode={darkMode}
          onToggleDark={() => setDarkMode((d) => !d)}
          onRefresh={() => void handleTopBarRefresh()}
          refreshing={loadingData || loadingDeferred}
          onLogout={() => handleLogout()}
          isScreenLocked={isScreenLocked}
          onEnsureDocumentsLoaded={handleEnsureDocumentsLoaded}
        >
      {canManageBackups(userProfile) && autoBackupBanner && !autoBackupDismissed && (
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

      {isInitialCoreLoading ? (
        effectiveModule === 'dashboard' ? <DashboardSkeleton /> : <ModuleViewSkeleton />
      ) : (
      <Suspense fallback={<ModuleViewSkeleton />}>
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
            onRefresh={(slices) => handleModuleRefresh('clients', slices)}
            onOpenCase={handleOpenCase}
            navIntent={navIntent}
            navIntentNonce={navIntentNonce}
          />
        )}
        {effectiveModule === 'cases' && (
          <CasesView
            user={userProfile}
            data={data}
            selectedCaseId={selectedCaseId}
            onSelectCase={setSelectedCaseId}
            onRefresh={(slices) => handleModuleRefresh('cases', slices)}
            onOpenAiForCase={handleOpenAiForCase}
            onOpenMojForCase={handleOpenMojForCase}
            onUnsavedDraftChange={setHasUnsavedDraft}
            discardDraftNonce={discardDraftNonce}
            onEnsureTimelineFresh={handleEnsureTimelineFresh}
            navIntent={navIntent}
            navIntentNonce={navIntentNonce}
          />
        )}
        {effectiveModule === 'hearings' && (
          <HearingsView
            user={userProfile}
            data={data}
            onRefresh={() => handleModuleRefresh('hearings')}
            onOpenCase={handleOpenCase}
            onOpenSmsParser={handleOpenSmsParser}
            navIntent={navIntent}
            navIntentNonce={navIntentNonce}
          />
        )}
        {effectiveModule === 'procedures' && (
          <ProceduresView
            user={userProfile}
            data={data}
            onRefresh={() => handleModuleRefresh('procedures')}
            onOpenCase={handleOpenCase}
            onOpenSmsParser={handleOpenSmsParser}
            navIntent={navIntent}
            navIntentNonce={navIntentNonce}
          />
        )}
        {effectiveModule === 'documents' && (
          <DocumentsView
            user={userProfile}
            data={data}
            loading={isDeferredOrInitialLoading}
            onRefresh={() => handleModuleRefresh('documents')}
            onOpenCase={handleOpenCase}
            onSendDocumentToAi={handleSendDocumentToAi}
            navIntent={navIntent}
            navIntentNonce={navIntentNonce}
          />
        )}
        {effectiveModule === 'poa' && (
          <PoaView
            user={userProfile}
            data={data}
            onRefresh={(slices) => handleModuleRefresh('poa', slices)}
            navIntent={navIntent}
            navIntentNonce={navIntentNonce}
          />
        )}
        {effectiveModule === 'moj_studio' && (
          <MojPortalView
            user={userProfile}
            data={data}
            onRefresh={() => handleModuleRefresh('moj_studio')}
            navIntent={navIntent}
            navIntentNonce={navIntentNonce}
            onSyncSubmenu={(tab) => {
              setActiveSubmenuKey(tab === 'overview' ? null : `moj:${tab}`);
            }}
          />
        )}
        {effectiveModule === 'tasks' && (
          <TasksView user={userProfile} data={data} onRefresh={() => handleModuleRefresh('tasks')} />
        )}
        {effectiveModule === 'finances' && (
          <FinancesView
            user={userProfile}
            data={data}
            onRefresh={() => handleModuleRefresh('finances')}
            onOpenCase={handleOpenCase}
            navIntent={navIntent}
            navIntentNonce={navIntentNonce}
          />
        )}
        {effectiveModule === 'reports' && (
          <ReportsView user={userProfile} data={data} />
        )}
        {effectiveModule === 'users' && (
          <UsersView
            user={userProfile}
            data={data}
            onRefresh={(slices) => handleModuleRefresh('users', slices)}
          />
        )}
        {effectiveModule === 'ai_assistant' && (
          <AiAssistantView
            user={userProfile}
            data={data}
            loadingHistory={isDeferredOrInitialLoading}
            preloadedCaseId={aiPreloadCaseId}
            preloadedDoc={aiPreloadDoc}
            onClearPreload={() => {
              setAiPreloadCaseId(null);
              setAiPreloadDoc(null);
            }}
            onRefresh={() => handleModuleRefresh('ai_assistant')}
          />
        )}
        {effectiveModule === 'audit_logs' && (
          <AuditLogsView
            data={data}
            loading={isDeferredOrInitialLoading}
            currentLimit={auditLogsLimit}
            onLoadMore={() => void handleLoadMoreAuditLogs()}
          />
        )}
        {effectiveModule === 'settings' && (
          <SettingsView
            user={userProfile}
            data={data}
            onRefresh={(slices) => handleModuleRefresh('settings', slices)}
            initialTab={settingsInitialTab}
            initialTabNonce={settingsTabNonce}
          />
        )}
      </Suspense>
      )}

      <ConfirmActionModal
        open={Boolean(pendingNavAction)}
        onClose={() => setPendingNavAction(null)}
        onConfirm={() => {
          const action = pendingNavAction;
          setPendingNavAction(null);
          setHasUnsavedDraft(false);
          setDiscardDraftNonce((n) => n + 1);
          action?.();
        }}
        title="تنبيه: بيانات غير محفوظة"
        description="لديك بيانات قمت بتعبئتها في نموذج القضية ولم تُحفظ بعد. هل أنت متأكد من الانتقال وتجاهل هذه البيانات؟"
        confirmLabel="نعم، الانتقال بدون حفظ"
        cancelLabel="البقاء وإكمال التعبئة"
        danger
      />
        </AppShell>
      </div>
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
