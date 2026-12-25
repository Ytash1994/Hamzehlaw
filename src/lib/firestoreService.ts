import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  documentId,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Firestore,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import { normalizeArabic, timestampToMillis, todayIso } from './jordanCatalog';
import { getDefaultPermissionsForRole, canDeleteTeamMember } from './permissions';
import { deleteLocalAttachment, getLocalAttachment, parseAttachmentsJson } from './localAttachmentsDb';
import {
  caseReferencesParty,
  executeCoordinatedCasePartyMutation,
  makePartyLedgerId,
  PARTY_ASSIGNMENT_LEDGERS_COLLECTION,
  type CasePartySnapshot,
  type CoordinatedCaseWrite,
  type CoordinatedPartyStore,
  type CoordinatedTransactionContext,
  type PartyCollection,
  type PartyRef,
  type PartySyncResult,
} from './partyAssignmentSync';
import {
  assertOwnerBackupAuthority,
  BackupSecurityError,
  bytesToBase64,
  createVerifiedCompleteBackup,
  createVerifiedEncryptedBackup,
  FIREBASE_AUTH_BACKUP_SCOPE_NOTICE_AR,
  formatAmmanDateKey,
  generateBackupId,
  hasBackupAuthority,
  inspectBackupLocalAttachmentRefs,
  isValidFirestoreDocId,
  LEGACY_OFFICE_SETTINGS_SENSITIVE_BACKUP_KEYS,
  RESTORABLE_BACKUP_COLLECTIONS,
  sanitizeBackupErrorMessage,
  sha256BytesHex,
  validatePayloadForRestore,
  verifyAndDecryptBackup,
  type BackupMode,
  type BackupPayload,
  type CreateBackupSourceData,
  type CreatedCompleteBackupArtifact,
  type RawBinaryAttachmentInput,
  type RestorableBackupCollection,
  type VerifiedBackupResult,
} from './backupEngine';
import {
  AttachmentsVaultPartialImportError,
  defaultIndexedDbVaultStore,
  type AttachmentsVaultImportReport,
  type LocalAttachmentVaultStore,
} from './attachmentsVault';
import {
  buildUserOffboardingArchivePayload,
  collectUserOffboardingInventory,
  computeTransferredCaseUpdate,
  DEFAULT_TRANSFER_SCOPES,
  type ExportedAttachmentBlob,
  type OffboardingMode,
  type TransferScopes,
  type UserOffboardingInventory,
} from './userOffboarding';
import type {
  AccessScope,
  AiInteraction,
  AuditAction,
  AuditLog,
  BackupOperationalStatus,
  BackupRunRecord,
  CaseNote,
  CaseTimelineEvent,
  Client,
  FinancialEntry,
  Hearing,
  Judgment,
  LegalCase,
  LegalDocument,
  LegalProcedure,
  OfficeDataBundle,
  OfficeSettings,
  OfficeTask,
  Opponent,
  PowerOfAttorney,
  TimelineEventType,
  UserInvite,
  UserProfile,
} from '../types/legal';

const BOOTSTRAP_OWNER_EMAIL = 'xtashtoush@gmail.com';

export function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function cleanText(value: string | undefined, maxLen: number): string {
  return (value ?? '').trim().slice(0, maxLen);
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

export async function logAudit(
  actor: UserProfile,
  action: AuditAction,
  resourceType: string,
  resourceId: string,
  summaryAr: string
): Promise<void> {
  const id = makeSafeId('aud');
  try {
    await setDoc(doc(db, 'audit_logs', id), {
      actorId: actor.uid,
      actorEmail: cleanText(actor.email.toLowerCase(), 160),
      actorName: cleanText(actor.fullName, 120),
      actorRole: actor.role,
      action,
      resourceType: cleanText(resourceType, 60),
      resourceId: cleanText(resourceId, 128),
      summaryAr: cleanText(summaryAr, 400),
      timestamp: serverTimestamp(),
    });
  } catch (err) {
    console.error('Failed to write audit log:', err);
  }
}

const CASE_CONFIDENTIALITY_CHILD_COLLECTIONS = new Set([
  'hearings',
  'procedures',
  'judgments',
  'case_notes',
  'tasks',
]);

async function resolveCaseConfidentialityLevel(
  caseId: string,
  provided?: unknown
): Promise<'normal' | 'restricted' | 'owner_only'> {
  if (provided === 'normal' || provided === 'restricted' || provided === 'owner_only') {
    return provided;
  }
  const cleanCaseId = cleanText(caseId, 128);
  if (!cleanCaseId) return 'normal';
  try {
    const snap = await getDoc(doc(db, 'cases', cleanCaseId));
    if (snap.exists()) {
      const level = (snap.data() as { confidentialityLevel?: unknown })?.confidentialityLevel;
      if (level === 'normal' || level === 'restricted' || level === 'owner_only') {
        return level;
      }
    }
  } catch {
    // Fallback to 'normal' if case lookup fails; Firestore rules will still enforce parent case match
  }
  return 'normal';
}

export async function addTimelineEvent(
  actor: UserProfile,
  caseId: string,
  assignedLawyerId: string,
  eventType: TimelineEventType,
  summaryAr: string,
  entityId?: string,
  caseConfidentialityLevel?: 'normal' | 'restricted' | 'owner_only'
): Promise<void> {
  const id = makeSafeId('tl');
  try {
    const resolvedConf = await resolveCaseConfidentialityLevel(caseId, caseConfidentialityLevel);
    await setDoc(
      doc(db, 'case_timeline', id),
      stripUndefined({
        caseId: cleanText(caseId, 128),
        caseConfidentialityLevel: resolvedConf,
        assignedLawyerId: cleanText(assignedLawyerId, 128),
        eventType,
        entityId: entityId ? cleanText(entityId, 128) : undefined,
        summaryAr: cleanText(summaryAr, 400),
        actorId: actor.uid,
        actorName: cleanText(actor.fullName, 120),
        occurredAt: serverTimestamp(),
      })
    );
  } catch (err) {
    console.error('Failed to write timeline event:', err);
  }
}

export async function bootstrapOrLoadUserProfile(
  fbUser: User
): Promise<{ profile: UserProfile | null; unauthorizedReason?: string }> {
  const email = (fbUser.email ?? '').trim().toLowerCase();

  // Explicitly block deprecated trial admin login
  if (email === 'admin@hamza-law.jo') {
    return {
      profile: null,
      unauthorizedReason:
        'تم إلغاء حساب التجربة (admin@hamza-law.jo) نهائياً. الدخول محصور بالمالك عبر حساب Google (xtashtoush@gmail.com) أو أعضاء الفريق المعتمدين.',
    };
  }

  if (!email || !fbUser.emailVerified) {
    return { profile: null, unauthorizedReason: 'يجب استخدام حساب بريد إلكتروني موثّق للدخول.' };
  }

  const isBootstrapOwner = email === BOOTSTRAP_OWNER_EMAIL;
  const userRef = doc(db, 'users', fbUser.uid);
  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      const data = snap.data() as UserProfile;

      // Ensure bootstrapped owner always holds full active ownership
      if (isBootstrapOwner) {
        if (
          data.role !== 'owner' ||
          data.scope !== 'all_office' ||
          !data.isActive ||
          !data.canManageBackups
        ) {
          const ownerUpgrade: Partial<UserProfile> = {
            role: 'owner',
            scope: 'all_office',
            isActive: true,
            canExport: true,
            canUseAi: true,
            canViewFinancials: true,
            canManageBackups: true,
          };
          await updateDoc(userRef, {
            ...ownerUpgrade,
            updatedAt: serverTimestamp(),
          });
          data.role = 'owner';
          data.scope = 'all_office';
          data.isActive = true;
          data.canExport = true;
          data.canUseAi = true;
          data.canViewFinancials = true;
          data.canManageBackups = true;
        }

        // Auto-cleanup legacy trial admin from Firestore once (guarded by localStorage sentinel)
        const cleanupSentinelKey = 'maktabi_trial_admin_cleaned_v1';
        const alreadyCleaned =
          typeof window !== 'undefined' && window.localStorage.getItem(cleanupSentinelKey) === '1';
        if (!alreadyCleaned) {
          try {
            const trialQ = query(collection(db, 'users'), where('email', '==', 'admin@hamza-law.jo'));
            const trialSnap = await getDocs(trialQ);
            await Promise.all([
              ...trialSnap.docs.map((trialDoc) => deleteDoc(trialDoc.ref)),
              deleteDoc(doc(db, 'user_invites', 'admin@hamza-law.jo')).catch(() => {}),
            ]);
            if (typeof window !== 'undefined') {
              window.localStorage.setItem(cleanupSentinelKey, '1');
            }
          } catch {
            // Non-blocking cleanup
          }
        }

        return { profile: data };
      }

      if (!data.isActive) {
        return { profile: null, unauthorizedReason: 'تم تعطيل هذا الحساب من قبل إدارة المكتب.' };
      }
      return { profile: data };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${fbUser.uid}`);
  }

  // First-time login: check if bootstrapped owner
  if (isBootstrapOwner) {
    const ownerProfile: UserProfile = {
      uid: fbUser.uid,
      email,
      fullName: 'مدير الصيانة والنظام (Admin)',
      role: 'owner',
      scope: 'all_office',
      isActive: true,
      canExport: true,
      canUseAi: true,
      canViewFinancials: true,
      canManageBackups: true,
    };
    try {
      await setDoc(userRef, {
        ...ownerProfile,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const settingsRef = doc(db, 'office_settings', 'primary');
      const settingsSnap = await getDoc(settingsRef);
      if (!settingsSnap.exists()) {
        await setDoc(settingsRef, {
          officeName: 'مكتب المحامي حمزه الشرعة',
          appDisplayName: 'مكتبي القانوني',
          barAssociationNumber: '',
          phone: '',
          email,
          address: 'عمّان — المملكة الأردنية الهاشمية',
          city: 'عمّان',
          taxNumber: '',
          currency: 'JOD',
          trashRetentionDays: 30,
          closedCaseArchiveYears: 10,
          auditLogRetentionYears: 7,
          aiEnabled: true,
          aiRequirePiiRedaction: true,
          aiAllowLegislationWebSearch: true,
          aiCrossBorderNoticeAccepted: false,
          storageMode: 'spark_metadata_only',
          updatedAt: serverTimestamp(),
          updatedBy: fbUser.uid,
        });
      }

      // Auto-cleanup legacy trial admin from Firestore if present
      try {
        const trialQ = query(collection(db, 'users'), where('email', '==', 'admin@hamza-law.jo'));
        const trialSnap = await getDocs(trialQ);
        for (const trialDoc of trialSnap.docs) {
          await deleteDoc(trialDoc.ref);
        }
        await deleteDoc(doc(db, 'user_invites', 'admin@hamza-law.jo')).catch(() => {});
      } catch {
        // Non-blocking cleanup
      }

      await logAudit(
        ownerProfile,
        'login',
        'user',
        fbUser.uid,
        'تأسيس حساب مدير الصيانة والنظام (Admin) وتشغيل مكتب المحامي حمزه الشرعة'
      );
      return { profile: ownerProfile };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${fbUser.uid}`);
    }
  }

  // Check allowlist invite
  try {
    const inviteRef = doc(db, 'user_invites', email);
    const inviteSnap = await getDoc(inviteRef);
    if (!inviteSnap.exists()) {
      return {
        profile: null,
        unauthorizedReason:
          'هذا البريد الإلكتروني غير مُدرج في قائمة فريق مكتب المحامي حمزه الشرعة. يُرجى طلب دعوة من مدير المكتب.',
      };
    }
    const invite = inviteSnap.data() as UserInvite;
    if (!invite.isActive) {
      return { profile: null, unauthorizedReason: 'الدعوة المرتبطة بهذا البريد غير فعالة حالياً.' };
    }

    const defaults = getDefaultPermissionsForRole(invite.role);
    const effectiveScope: AccessScope =
      invite.role === 'owner'
        ? 'all_office'
        : invite.role === 'associate_lawyer'
          ? 'assigned_only'
          : invite.scope;
    const effectiveCanExport =
      typeof invite.canExport === 'boolean' ? invite.canExport : defaults.canExport;
    const effectiveCanUseAi =
      invite.role === 'accountant'
        ? false
        : typeof invite.canUseAi === 'boolean'
          ? invite.canUseAi
          : defaults.canUseAi;
    const effectiveCanViewFinancials =
      effectiveScope === 'all_office' &&
      ['owner', 'senior_lawyer', 'second_lawyer', 'accountant'].includes(invite.role)
        ? typeof invite.canViewFinancials === 'boolean'
          ? invite.canViewFinancials
          : defaults.canViewFinancials
        : false;
    const effectiveCanManageBackups =
      invite.canManageBackups === true &&
      invite.role === 'senior_lawyer' &&
      effectiveScope === 'all_office';

    const newProfile: UserProfile = {
      uid: fbUser.uid,
      email,
      fullName: cleanText(invite.fullName || fbUser.displayName || email, 120),
      role: invite.role,
      ...(invite.professionalRank ? { professionalRank: invite.professionalRank } : {}),
      scope: effectiveScope,
      isActive: true,
      canExport: effectiveCanExport,
      canUseAi: effectiveCanUseAi,
      canViewFinancials: effectiveCanViewFinancials,
      ...(effectiveCanManageBackups ? { canManageBackups: true } : {}),
    };

    await setDoc(userRef, {
      ...newProfile,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAudit(newProfile, 'login', 'user', fbUser.uid, `تفعيل حساب عضو جديد بدور ${newProfile.role}`);
    return { profile: newProfile };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `user_invites/${email}`);
  }
}

const CLIENT_QUERY_PAGE_SIZE = 500;
const CLIENT_QUERY_MAX_PAGES = 100;

/**
 * Complete cursor-paginated collection fetch ordered deterministically by `documentId()`
 * so no records are silently dropped when a collection exceeds a single page.
 */
async function fetchCollectionFromDb<T>(
  firestoreInstance: Firestore,
  collectionName: string,
  constraints: QueryConstraint[]
): Promise<T[]> {
  const items: T[] = [];
  let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;

  for (let page = 0; page < CLIENT_QUERY_MAX_PAGES; page += 1) {
    const pageConstraints: QueryConstraint[] = [
      ...constraints,
      orderBy(documentId()),
      ...(lastDoc ? [startAfter(lastDoc)] : []),
      limit(CLIENT_QUERY_PAGE_SIZE),
    ];
    const q = query(collection(firestoreInstance, collectionName), ...pageConstraints);
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      items.push({ id: d.id, ...d.data() } as T);
    }
    if (snap.docs.length < CLIENT_QUERY_PAGE_SIZE) {
      return items;
    }
    lastDoc = snap.docs[snap.docs.length - 1];
  }

  throw new Error(`Pagination incomplete for collection ${collectionName}`);
}

export const DEFAULT_UI_PAGE_SIZE = 20;

export interface FirestorePageResult<T> {
  items: T[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

/**
 * Cursor-paginated single-page fetch (defaults to 20 results per page)
 * for scalable server-side pagination using `startAfter` + `limit(pageSize + 1)`.
 */
export async function fetchCollectionPage<T>(
  collectionName: string,
  constraints: QueryConstraint[],
  options: {
    pageSize?: number;
    cursor?: QueryDocumentSnapshot<DocumentData> | null;
    firestoreInstance?: Firestore;
  } = {}
): Promise<FirestorePageResult<T>> {
  const firestoreInstance = options.firestoreInstance ?? db;
  const pageSize = Math.max(1, Math.min(options.pageSize ?? DEFAULT_UI_PAGE_SIZE, 100));
  const pageConstraints: QueryConstraint[] = [
    ...constraints,
    orderBy(documentId()),
    ...(options.cursor ? [startAfter(options.cursor)] : []),
    limit(pageSize + 1),
  ];
  const q = query(collection(firestoreInstance, collectionName), ...pageConstraints);
  const snap = await getDocs(q);
  const hasMore = snap.docs.length > pageSize;
  const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
  return {
    items: pageDocs.map((d) => ({ id: d.id, ...d.data() }) as T),
    lastDoc: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
    hasMore,
  };
}

/**
 * Single-page bounded collection fetch that strictly honors the caller's `limit(n)`
 * and `orderBy(...)` constraints without overriding them with a larger page size
 * or looping across subsequent pages.
 */
async function fetchBoundedCollectionFromDb<T>(
  firestoreInstance: Firestore,
  collectionName: string,
  constraints: QueryConstraint[]
): Promise<T[]> {
  const q = query(collection(firestoreInstance, collectionName), ...constraints);
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T);
}

function mergeUniqueById<T extends { id: string }>(...lists: T[][]): T[] {
  const map = new Map<string, T>();
  for (const list of lists) {
    for (const item of list) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

/**
 * Generates the next sequential office code (e.g. CL-2026-004 or HS-2026-0012)
 * using the highest existing sequence number rather than `array.length + 1`,
 * preventing duplicates after permanent deletions.
 */
export function computeNextSequentialCode(
  prefix: string,
  existingCodes: Array<string | undefined | null>,
  padWidth = 3
): string {
  const year = new Date().getFullYear();
  const base = `${prefix}-${year}-`;
  let maxSeq = 0;
  for (const code of existingCodes) {
    if (!code || !code.startsWith(base)) continue;
    const tail = code.slice(base.length);
    const num = Number.parseInt(tail, 10);
    if (Number.isFinite(num) && num > maxSeq) {
      maxSeq = num;
    }
  }
  return `${base}${String(maxSeq + 1).padStart(padWidth, '0')}`;
}

/**
 * Converts Firestore or runtime errors (including structured JSON errors thrown by
 * `handleFirestoreError`) into clear, user-friendly Arabic alerts for UI forms.
 */
export function formatUserFriendlyError(
  err: unknown,
  fallback = 'تعذّر إتمام العملية حالياً. يُرجى التحقق من الاتصال والصلاحيات ثم المحاولة مجدداً.'
): string {
  let rawMessage = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  if (rawMessage.startsWith('{') && rawMessage.endsWith('}')) {
    try {
      const parsed = JSON.parse(rawMessage) as { error?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        rawMessage = parsed.error;
      }
    } catch {
      // Keep rawMessage
    }
  }
  const lower = rawMessage.toLowerCase();
  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
    return 'لا تملك الصلاحية الكافية لتنفيذ هذا التعديل أو أن بعض الحقول تخالف قواعد الحماية.';
  }
  if (lower.includes('resource-exhausted') || lower.includes('quota exceeded')) {
    return 'تم الوصول مؤقتاً إلى الحد اليومي المجاني لقاعدة البيانات. تُعاد الحصة تلقائياً في اليوم التالي.';
  }
  if (lower.includes('unavailable') || lower.includes('offline') || lower.includes('network')) {
    return 'تعذّر الاتصال بقاعدة البيانات. يُرجى التحقق من اتصال الإنترنت ثم المحاولة مجدداً.';
  }
  if (lower.includes('failed-precondition') || lower.includes('requires an index')) {
    return 'يتطلب هذا الاستعلام تفعيل فهرس قاعدة البيانات (Firestore Index) في المشروع.';
  }
  if (lower.includes('not-found')) {
    return 'السجل المطلوب غير موجود أو تم حذفه مسبقاً.';
  }
  return fallback;
}

async function fetchCollection<T>(
  collectionName: string,
  constraints: QueryConstraint[]
): Promise<T[]> {
  try {
    return await fetchCollectionFromDb<T>(db, collectionName, constraints);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, collectionName);
  }
}

export type OfficeDataSlice =
  | 'settings'
  | 'backupStatus'
  | 'users'
  | 'invites'
  | 'clients'
  | 'opponents'
  | 'cases'
  | 'hearings'
  | 'procedures'
  | 'documents'
  | 'judgments'
  | 'caseNotes'
  | 'timeline'
  | 'poas'
  | 'tasks'
  | 'financialEntries'
  | 'aiInteractions'
  | 'auditLogs';

export const CORE_OFFICE_DATA_SLICES: readonly OfficeDataSlice[] = [
  'settings',
  'users',
  'clients',
  'opponents',
  'cases',
  'hearings',
  'procedures',
  'judgments',
  'timeline',
  'poas',
  'tasks',
  'financialEntries',
] as const;

export const DEFERRED_OFFICE_DATA_SLICES: readonly OfficeDataSlice[] = [
  'documents',
  'caseNotes',
  'backupStatus',
  'invites',
  'aiInteractions',
  'auditLogs',
] as const;

export const ALL_OFFICE_DATA_SLICES: readonly OfficeDataSlice[] = [
  ...CORE_OFFICE_DATA_SLICES,
  ...DEFERRED_OFFICE_DATA_SLICES,
] as const;

export const DEFAULT_AUDIT_LOGS_LIMIT = 80;
export const DEFAULT_AI_INTERACTIONS_LIMIT = 50;
export const DEFAULT_TIMELINE_LIMIT = 80;

/**
 * Minimal per-module slice map so mutations inside a single screen only re-read
 * the 1-2 directly affected Firestore collections instead of re-reading heavy logs/timelines.
 */
export const MODULE_REFRESH_SLICES: Record<string, readonly OfficeDataSlice[]> = {
  dashboard: CORE_OFFICE_DATA_SLICES,
  clients: ['clients', 'opponents'],
  cases: [
    'cases',
    'clients',
    'opponents',
    'poas',
    'hearings',
    'procedures',
    'documents',
    'judgments',
    'caseNotes',
    'timeline',
    'tasks',
    'financialEntries',
  ],
  hearings: ['hearings', 'cases'],
  procedures: ['procedures'],
  documents: ['documents'],
  poa: ['poas'],
  moj_studio: ['hearings', 'procedures', 'cases'],
  tasks: ['tasks'],
  finances: ['financialEntries'],
  reports: ['cases', 'hearings', 'procedures', 'tasks', 'financialEntries', 'users'],
  users: ['users', 'invites'],
  ai_assistant: ['aiInteractions'],
  audit_logs: ['auditLogs'],
  settings: ['settings', 'backupStatus'],
};

export interface LoadOfficeDataOptions {
  /** When false, defers auditLogs, aiInteractions, invites, and backupStatus until their screens open. */
  includeDeferred?: boolean;
  auditLogsLimit?: number;
  aiInteractionsLimit?: number;
  timelineLimit?: number;
  dbInstance?: Firestore;
}

/**
 * Fetches ONLY the requested `OfficeDataSlice` entries under exact RBAC constraints
 * matching `firestore.rules`. Keeps read usage minimal without sacrificing freshness or speed.
 */
export async function loadOfficeDataSlices(
  user: UserProfile,
  slices: readonly OfficeDataSlice[],
  options?: Omit<LoadOfficeDataOptions, 'includeDeferred'>
): Promise<Partial<OfficeDataBundle>> {
  const requested = new Set<OfficeDataSlice>(slices);
  if (requested.size === 0) return {};

  const firestoreInstance = options?.dbInstance ?? db;
  const role = user.role;
  const uid = user.uid;
  const hasOfficeWideScope = role === 'owner' || user.scope === 'all_office';
  const isOfficeWideManager = role === 'owner' || (role === 'senior_lawyer' && hasOfficeWideScope);
  const isOfficeWideLegal =
    role === 'owner' || ((role === 'senior_lawyer' || role === 'second_lawyer') && hasOfficeWideScope);
  const isOfficeWideSecretary = role === 'secretary' && hasOfficeWideScope;
  const isOfficeWideAccountant = role === 'accountant' && hasOfficeWideScope;
  const isScopedToAssigned = role === 'associate_lawyer' || !hasOfficeWideScope;

  const canReadAllClients =
    role === 'owner' || isOfficeWideLegal || isOfficeWideSecretary || isOfficeWideAccountant;
  const canReadAllOpponentsOrPoas = role === 'owner' || isOfficeWideLegal || isOfficeWideSecretary;

  const auditLogsLimit = Math.max(1, options?.auditLogsLimit ?? DEFAULT_AUDIT_LOGS_LIMIT);
  const aiInteractionsLimit = Math.max(1, options?.aiInteractionsLimit ?? DEFAULT_AI_INTERACTIONS_LIMIT);
  const timelineLimit = Math.max(1, options?.timelineLimit ?? DEFAULT_TIMELINE_LIMIT);

  const partial: Partial<OfficeDataBundle> = {};
  const tasks: Array<Promise<void>> = [];

  if (requested.has('settings')) {
    tasks.push(
      (async () => {
        let settings: OfficeSettings | null = null;
        try {
          const sSnap = await getDoc(doc(firestoreInstance, 'office_settings', 'primary'));
          if (sSnap.exists()) {
            settings = { id: sSnap.id, ...(sSnap.data() as Omit<OfficeSettings, 'id'>) };
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.GET, 'office_settings/primary');
        }
        partial.settings = settings;
      })()
    );
  }

  if (requested.has('backupStatus')) {
    tasks.push(
      (async () => {
        let backupStatus: BackupOperationalStatus | null = null;
        if (hasBackupAuthority(user)) {
          try {
            const bsSnap = await getDoc(doc(firestoreInstance, 'office_backup_status', 'primary'));
            if (bsSnap.exists()) {
              backupStatus = {
                id: bsSnap.id,
                ...(bsSnap.data() as Omit<BackupOperationalStatus, 'id'>),
              };
            }
          } catch {
            backupStatus = null;
          }
        }
        partial.backupStatus = backupStatus;
      })()
    );
  }

  if (requested.has('users')) {
    tasks.push(
      (async () => {
        const rawUsers = isOfficeWideManager
          ? await fetchCollectionFromDb<UserProfile>(firestoreInstance, 'users', [])
          : [user];
        partial.users = rawUsers
          .filter((u) => u.email?.toLowerCase() !== 'admin@hamza-law.jo')
          .map((u) => {
            if (u.email?.toLowerCase() === BOOTSTRAP_OWNER_EMAIL) {
              return {
                ...u,
                role: 'owner',
                scope: 'all_office',
                isActive: true,
                canExport: true,
                canUseAi: true,
                canViewFinancials: true,
                canManageBackups: true,
              };
            }
            return u;
          });
      })()
    );
  }

  if (requested.has('invites')) {
    tasks.push(
      (async () => {
        let rawInvites: UserInvite[] = [];
        if (role === 'owner') {
          rawInvites = await fetchCollectionFromDb<UserInvite>(firestoreInstance, 'user_invites', []);
        } else if (role === 'senior_lawyer' && hasOfficeWideScope) {
          rawInvites = await fetchBoundedCollectionFromDb<UserInvite>(firestoreInstance, 'user_invites', [
            where('role', 'in', ['second_lawyer', 'associate_lawyer', 'secretary', 'accountant']),
            limit(50),
          ]);
        }
        partial.invites = rawInvites.filter((inv) => inv.email?.toLowerCase() !== 'admin@hamza-law.jo');
      })()
    );
  }

  if (requested.has('clients')) {
    tasks.push(
      (async () => {
        if (canReadAllClients) {
          partial.clients = await fetchCollectionFromDb<Client>(firestoreInstance, 'clients', []);
        } else {
          const [assigned, created] = await Promise.all([
            fetchCollectionFromDb<Client>(firestoreInstance, 'clients', [
              where('assignedLawyerIds', 'array-contains', uid),
            ]),
            fetchCollectionFromDb<Client>(firestoreInstance, 'clients', [
              where('createdBy', '==', uid),
            ]),
          ]);
          partial.clients = mergeUniqueById(assigned, created);
        }
      })()
    );
  }

  if (requested.has('opponents')) {
    tasks.push(
      (async () => {
        if (role === 'accountant') {
          partial.opponents = [];
        } else if (canReadAllOpponentsOrPoas) {
          partial.opponents = await fetchCollectionFromDb<Opponent>(firestoreInstance, 'opponents', []);
        } else {
          const [assigned, created] = await Promise.all([
            fetchCollectionFromDb<Opponent>(firestoreInstance, 'opponents', [
              where('assignedLawyerIds', 'array-contains', uid),
            ]),
            fetchCollectionFromDb<Opponent>(firestoreInstance, 'opponents', [
              where('createdBy', '==', uid),
            ]),
          ]);
          partial.opponents = mergeUniqueById(assigned, created);
        }
      })()
    );
  }

  if (requested.has('cases')) {
    tasks.push(
      (async () => {
        const casesConstraints: QueryConstraint[] =
          role === 'owner'
            ? []
            : isScopedToAssigned
              ? [where('confidentialityLevel', 'in', ['normal', 'restricted']), where('assignedLawyerId', '==', uid)]
              : [where('confidentialityLevel', 'in', ['normal', 'restricted'])];
        partial.cases = await fetchCollectionFromDb<LegalCase>(firestoreInstance, 'cases', casesConstraints);
      })()
    );
  }

  if (requested.has('hearings')) {
    tasks.push(
      (async () => {
        const hearingsConstraints: QueryConstraint[] =
          role === 'owner'
            ? []
            : isScopedToAssigned
              ? [where('caseConfidentialityLevel', 'in', ['normal', 'restricted']), where('assignedLawyerId', '==', uid)]
              : [where('caseConfidentialityLevel', 'in', ['normal', 'restricted'])];
        partial.hearings =
          role === 'accountant'
            ? []
            : await fetchCollectionFromDb<Hearing>(firestoreInstance, 'hearings', hearingsConstraints);
      })()
    );
  }

  if (requested.has('procedures')) {
    tasks.push(
      (async () => {
        const proceduresConstraints: QueryConstraint[] =
          role === 'owner'
            ? []
            : isScopedToAssigned
              ? [where('caseConfidentialityLevel', 'in', ['normal', 'restricted']), where('assignedLawyerId', '==', uid)]
              : [where('caseConfidentialityLevel', 'in', ['normal', 'restricted'])];
        partial.procedures =
          role === 'accountant'
            ? []
            : await fetchCollectionFromDb<LegalProcedure>(firestoreInstance, 'procedures', proceduresConstraints);
      })()
    );
  }

  if (requested.has('documents')) {
    tasks.push(
      (async () => {
        const documentsConstraints: QueryConstraint[] =
          role === 'owner'
            ? []
            : isOfficeWideLegal
              ? [where('confidentialityLevel', 'in', ['normal', 'restricted'])]
              : isOfficeWideSecretary
                ? [where('confidentialityLevel', '==', 'normal')]
                : isOfficeWideAccountant
                  ? [where('category', '==', 'receipt'), where('confidentialityLevel', '==', 'normal')]
                  : [where('confidentialityLevel', '==', 'normal'), where('assignedLawyerId', '==', uid)];
        partial.documents =
          role === 'accountant' && !isOfficeWideAccountant
            ? []
            : await fetchCollectionFromDb<LegalDocument>(firestoreInstance, 'documents', documentsConstraints);
      })()
    );
  }

  if (requested.has('judgments')) {
    tasks.push(
      (async () => {
        const judgmentsConstraints: QueryConstraint[] =
          role === 'owner'
            ? []
            : isScopedToAssigned
              ? [where('caseConfidentialityLevel', 'in', ['normal', 'restricted']), where('assignedLawyerId', '==', uid)]
              : [where('caseConfidentialityLevel', 'in', ['normal', 'restricted'])];
        partial.judgments =
          role === 'accountant'
            ? []
            : await fetchCollectionFromDb<Judgment>(firestoreInstance, 'judgments', judgmentsConstraints);
      })()
    );
  }

  if (requested.has('caseNotes')) {
    tasks.push(
      (async () => {
        const notesConstraints: QueryConstraint[] =
          role === 'owner'
            ? []
            : isOfficeWideLegal
              ? [where('caseConfidentialityLevel', 'in', ['normal', 'restricted']), where('visibility', 'in', ['case_team', 'lawyers_only'])]
              : isOfficeWideSecretary
                ? [where('caseConfidentialityLevel', 'in', ['normal', 'restricted']), where('visibility', '==', 'case_team')]
                : role === 'secretary'
                  ? [where('caseConfidentialityLevel', 'in', ['normal', 'restricted']), where('visibility', '==', 'case_team'), where('assignedLawyerId', '==', uid)]
                  : [where('caseConfidentialityLevel', 'in', ['normal', 'restricted']), where('visibility', 'in', ['case_team', 'lawyers_only']), where('assignedLawyerId', '==', uid)];
        partial.caseNotes =
          role === 'accountant'
            ? []
            : await fetchCollectionFromDb<CaseNote>(firestoreInstance, 'case_notes', notesConstraints);
      })()
    );
  }

  if (requested.has('timeline')) {
    tasks.push(
      (async () => {
        if (role === 'accountant') {
          partial.timeline = [];
          return;
        }
        const timelineFilterConstraints: QueryConstraint[] =
          role === 'owner'
            ? []
            : isScopedToAssigned
              ? [where('caseConfidentialityLevel', 'in', ['normal', 'restricted']), where('assignedLawyerId', '==', uid)]
              : [where('caseConfidentialityLevel', 'in', ['normal', 'restricted'])];
        const timelineConstraints: QueryConstraint[] = [
          ...timelineFilterConstraints,
          orderBy('occurredAt', 'desc'),
          limit(timelineLimit),
        ];
        let timeline: CaseTimelineEvent[];
        try {
          timeline = await fetchBoundedCollectionFromDb<CaseTimelineEvent>(
            firestoreInstance,
            'case_timeline',
            timelineConstraints
          );
        } catch {
          // Graceful fallback if composite index is still building in Firestore
          timeline = await fetchBoundedCollectionFromDb<CaseTimelineEvent>(
            firestoreInstance,
            'case_timeline',
            [...timelineFilterConstraints, limit(timelineLimit)]
          );
        }
        partial.timeline = [...timeline].sort(
          (a, b) => timestampToMillis(b.occurredAt) - timestampToMillis(a.occurredAt)
        );
      })()
    );
  }

  if (requested.has('poas')) {
    tasks.push(
      (async () => {
        if (role === 'accountant') {
          partial.poas = [];
        } else if (canReadAllOpponentsOrPoas) {
          partial.poas = await fetchCollectionFromDb<PowerOfAttorney>(firestoreInstance, 'power_of_attorneys', []);
        } else {
          const [assigned, created] = await Promise.all([
            fetchCollectionFromDb<PowerOfAttorney>(firestoreInstance, 'power_of_attorneys', [
              where('assignedLawyerIds', 'array-contains', uid),
            ]),
            fetchCollectionFromDb<PowerOfAttorney>(firestoreInstance, 'power_of_attorneys', [
              where('createdBy', '==', uid),
            ]),
          ]);
          partial.poas = mergeUniqueById(assigned, created);
        }
      })()
    );
  }

  if (requested.has('tasks')) {
    tasks.push(
      (async () => {
        const tasksConstraints: QueryConstraint[] =
          role === 'owner'
            ? []
            : isOfficeWideLegal || isOfficeWideSecretary
              ? [where('caseConfidentialityLevel', 'in', ['normal', 'restricted'])]
              : [where('caseConfidentialityLevel', 'in', ['normal', 'restricted']), where('assignedToUserId', '==', uid)];
        partial.tasks = await fetchCollectionFromDb<OfficeTask>(
          firestoreInstance,
          'tasks',
          tasksConstraints
        );
      })()
    );
  }

  if (requested.has('financialEntries')) {
    tasks.push(
      (async () => {
        const canReadFinancesSlice =
          role === 'owner' ||
          (hasOfficeWideScope &&
            (isOfficeWideSecretary ||
              (role === 'accountant' && user.canViewFinancials !== false) ||
              (role === 'senior_lawyer' && user.canViewFinancials !== false) ||
              (role === 'second_lawyer' && user.canViewFinancials === true)));
        partial.financialEntries = !canReadFinancesSlice
          ? []
          : await fetchCollectionFromDb<FinancialEntry>(
              firestoreInstance,
              'financial_entries',
              isOfficeWideSecretary ? [where('entryType', '==', 'court_expense')] : []
            );
      })()
    );
  }

  if (requested.has('aiInteractions')) {
    tasks.push(
      (async () => {
        if (role === 'accountant') {
          partial.aiInteractions = [];
          return;
        }
        const aiConstraints: QueryConstraint[] =
          role === 'owner'
            ? [orderBy('createdAt', 'desc'), limit(aiInteractionsLimit)]
            : [where('userId', '==', uid), orderBy('createdAt', 'desc'), limit(aiInteractionsLimit)];
        let aiInteractions: AiInteraction[];
        try {
          aiInteractions = await fetchBoundedCollectionFromDb<AiInteraction>(
            firestoreInstance,
            'ai_interactions',
            aiConstraints
          );
        } catch {
          aiInteractions = await fetchBoundedCollectionFromDb<AiInteraction>(
            firestoreInstance,
            'ai_interactions',
            role === 'owner'
              ? [limit(aiInteractionsLimit)]
              : [where('userId', '==', uid), limit(aiInteractionsLimit)]
          );
        }
        partial.aiInteractions = [...aiInteractions].sort(
          (a, b) => timestampToMillis(b.createdAt) - timestampToMillis(a.createdAt)
        );
      })()
    );
  }

  if (requested.has('auditLogs')) {
    tasks.push(
      (async () => {
        if (role !== 'owner') {
          partial.auditLogs = [];
          return;
        }
        const auditLogs = await fetchBoundedCollectionFromDb<AuditLog>(firestoreInstance, 'audit_logs', [
          orderBy('timestamp', 'desc'),
          limit(auditLogsLimit),
        ]);
        partial.auditLogs = [...auditLogs].sort(
          (a, b) => timestampToMillis(b.timestamp) - timestampToMillis(a.timestamp)
        );
      })()
    );
  }

  await Promise.all(tasks);
  return partial;
}

export async function loadOfficeData(
  user: UserProfile,
  options?: LoadOfficeDataOptions
): Promise<OfficeDataBundle> {
  const includeDeferred = options?.includeDeferred ?? true;
  const slices = includeDeferred ? ALL_OFFICE_DATA_SLICES : CORE_OFFICE_DATA_SLICES;
  const loaded = await loadOfficeDataSlices(user, slices, options);

  return {
    settings: loaded.settings ?? null,
    backupStatus: loaded.backupStatus ?? null,
    users: loaded.users ?? [],
    invites: loaded.invites ?? [],
    clients: loaded.clients ?? [],
    opponents: loaded.opponents ?? [],
    cases: loaded.cases ?? [],
    hearings: loaded.hearings ?? [],
    procedures: loaded.procedures ?? [],
    documents: loaded.documents ?? [],
    judgments: loaded.judgments ?? [],
    caseNotes: loaded.caseNotes ?? [],
    timeline: loaded.timeline ?? [],
    poas: loaded.poas ?? [],
    tasks: loaded.tasks ?? [],
    financialEntries: loaded.financialEntries ?? [],
    aiInteractions: loaded.aiInteractions ?? [],
    auditLogs: loaded.auditLogs ?? [],
  };
}

export interface ConflictMatch {
  source: 'client' | 'opponent';
  id: string;
  name: string;
  nationalOrCommercialId?: string;
  reason: string;
}

export function checkConflictOfInterest(
  queryName: string,
  queryNationalId: string | undefined,
  clients: Client[],
  opponents: Opponent[]
): ConflictMatch[] {
  const matches: ConflictMatch[] = [];
  const normName = normalizeArabic(queryName);
  const normId = (queryNationalId ?? '').trim();

  if (normName.length < 3 && normId.length < 4) return matches;

  for (const opp of opponents.filter((o) => !o.isDeleted)) {
    const oppNorm = normalizeArabic(opp.fullName);
    const idMatch = normId.length >= 4 && opp.nationalOrCommercialId?.trim() === normId;
    const nameMatch = normName.length >= 3 && (oppNorm.includes(normName) || normName.includes(oppNorm));
    if (idMatch || nameMatch) {
      matches.push({
        source: 'opponent',
        id: opp.id,
        name: opp.fullName,
        nationalOrCommercialId: opp.nationalOrCommercialId,
        reason: idMatch ? 'تطابق الرقم الوطني/التجاري مع خصم مسجّل في المكتب' : 'تشابه الاسم مع خصم مسجّل في المكتب',
      });
    }
  }

  for (const cl of clients.filter((c) => !c.isDeleted)) {
    const clNorm = normalizeArabic(cl.fullName);
    const idMatch = normId.length >= 4 && cl.nationalOrCommercialId?.trim() === normId;
    const nameMatch = normName.length >= 3 && (clNorm.includes(normName) || normName.includes(clNorm));
    if (idMatch || nameMatch) {
      matches.push({
        source: 'client',
        id: cl.id,
        name: cl.fullName,
        nationalOrCommercialId: cl.nationalOrCommercialId,
        reason: idMatch ? 'تطابق الرقم الوطني/التجاري مع موكل قائم' : 'تشابه الاسم مع موكل مسجّل سابقاً',
      });
    }
  }

  return matches;
}

// ---------------------------------------------------------------------------
// Generic Create / Update / SoftDelete / Restore / HardDelete Helpers
// ---------------------------------------------------------------------------

const COORDINATED_ONLY_COLLECTIONS = new Set(['cases', 'party_assignment_ledgers']);

function assertNotCoordinatedOnlyCollection(collectionName: string, operation: string): void {
  if (COORDINATED_ONLY_COLLECTIONS.has(collectionName)) {
    throw new Error(
      `SEC-02: Direct ${operation} on "${collectionName}" is forbidden; use the atomic coordinated case-party mutation helpers.`
    );
  }
}

export async function saveEntity(
  actor: UserProfile,
  collectionName: string,
  id: string,
  payload: Record<string, unknown>,
  isNew: boolean,
  auditSummaryAr: string
): Promise<void> {
  assertNotCoordinatedOnlyCollection(collectionName, isNew ? 'create' : 'update');
  const path = `${collectionName}/${id}`;
  const enrichedPayload: Record<string, unknown> = { ...payload };
  if (isNew && CASE_CONFIDENTIALITY_CHILD_COLLECTIONS.has(collectionName)) {
    if (typeof enrichedPayload.caseId === 'string' && enrichedPayload.caseId.trim()) {
      enrichedPayload.caseConfidentialityLevel = await resolveCaseConfidentialityLevel(
        enrichedPayload.caseId,
        enrichedPayload.caseConfidentialityLevel
      );
    } else if (collectionName === 'tasks') {
      enrichedPayload.caseConfidentialityLevel = 'normal';
    }
  }
  const sanitized = stripUndefined({
    ...enrichedPayload,
    ...(isNew ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });
  try {
    if (isNew) {
      await setDoc(doc(db, collectionName, id), sanitized);
    } else {
      await updateDoc(doc(db, collectionName, id), sanitized);
    }
    await logAudit(actor, isNew ? 'create' : 'update', collectionName, id, auditSummaryAr);
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

const COLLECTIONS_WITH_DELETE_META = new Set(['clients', 'cases', 'documents', 'financial_entries']);

export async function softDeleteEntity(
  actor: UserProfile,
  collectionName: string,
  id: string,
  label: string
): Promise<void> {
  assertNotCoordinatedOnlyCollection(collectionName, 'soft_delete');
  const path = `${collectionName}/${id}`;
  const patch: Record<string, unknown> = {
    isDeleted: true,
    updatedAt: serverTimestamp(),
  };
  if (COLLECTIONS_WITH_DELETE_META.has(collectionName)) {
    patch.deletedAt = new Date().toISOString();
    patch.deletedBy = actor.uid;
  }
  try {
    await updateDoc(doc(db, collectionName, id), patch);
    await logAudit(actor, 'soft_delete', collectionName, id, `نقل إلى سلة المحذوفات: ${label}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function restoreEntity(
  actor: UserProfile,
  collectionName: string,
  id: string,
  label: string
): Promise<void> {
  assertNotCoordinatedOnlyCollection(collectionName, 'restore');
  const path = `${collectionName}/${id}`;
  const patch: Record<string, unknown> = {
    isDeleted: false,
    updatedAt: serverTimestamp(),
  };
  if (COLLECTIONS_WITH_DELETE_META.has(collectionName)) {
    patch.deletedAt = '';
    patch.deletedBy = '';
  }
  try {
    await updateDoc(doc(db, collectionName, id), patch);
    await logAudit(actor, 'restore', collectionName, id, `استعادة من سلة المحذوفات: ${label}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function syncCaseNextHearingDate(
  caseId: string,
  nextDate: string,
  existingHearings?: Array<{ id?: string; caseId: string; hearingDate: string; status: string; isDeleted?: boolean }>
): Promise<void> {
  if (!caseId) return;
  const today = todayIso();
  const candidates: string[] = [];
  if (nextDate && nextDate >= today) {
    candidates.push(nextDate);
  }
  if (Array.isArray(existingHearings)) {
    for (const h of existingHearings) {
      if (!h.isDeleted && h.caseId === caseId && h.status === 'scheduled' && h.hearingDate >= today) {
        candidates.push(h.hearingDate);
      }
    }
  }
  const effectiveNextDate = candidates.length > 0 ? [...candidates].sort()[0] : nextDate;
  try {
    await updateDoc(doc(db, 'cases', caseId), {
      nextHearingDate: effectiveNextDate,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Could not sync case nextHearingDate:', err);
  }
}

export type { CasePartySnapshot, PartySyncResult } from './partyAssignmentSync';

function actorCanSyncParties(actor: Pick<UserProfile, 'role' | 'scope'>): boolean {
  return (
    actor.role === 'owner' ||
    ((actor.role === 'senior_lawyer' || actor.role === 'second_lawyer' || actor.role === 'secretary') &&
      actor.scope === 'all_office')
  );
}

function docDataToCaseSnapshot(id: string, data: DocumentData | undefined): CasePartySnapshot | null {
  if (!data) return null;
  const rawOpps = Array.isArray(data.opponentIds)
    ? data.opponentIds.filter((item): item is string => typeof item === 'string')
    : [];
  return {
    id,
    clientId: typeof data.clientId === 'string' ? data.clientId : undefined,
    opponentIds: rawOpps,
    poaId: typeof data.poaId === 'string' ? data.poaId : undefined,
    assignedLawyerId: typeof data.assignedLawyerId === 'string' ? data.assignedLawyerId : undefined,
    status: typeof data.status === 'string' ? data.status : undefined,
    isDeleted: Boolean(data.isDeleted),
  };
}

/**
 * SEC-02: Builds the authoritative Firestore-backed `CoordinatedPartyStore`
 * used by ALL case create/edit/soft-delete/restore/purge/sync flows AND live
 * Firestore Emulator tests.
 */
export function buildFirestoreCoordinatedPartyStore(
  firestoreInstance: Firestore,
  actor: Pick<UserProfile, 'uid' | 'role'>
): CoordinatedPartyStore {
  return {
    async getPartyLedgerVersion(party: PartyRef): Promise<number> {
      const snap = await getDoc(
        doc(firestoreInstance, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, makePartyLedgerId(party))
      );
      if (!snap.exists()) return 0;
      const v = snap.data()?.version;
      return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0;
    },

    async findOtherActiveCaseIdsForLawyer({
      lawyerId,
      party,
      excludedCaseId,
    }: {
      lawyerId: string;
      party: PartyRef;
      excludedCaseId: string;
    }): Promise<string[]> {
      const constraints: QueryConstraint[] = [where('assignedLawyerId', '==', lawyerId)];
      if (actor.role !== 'owner') {
        constraints.push(where('confidentialityLevel', 'in', ['normal', 'restricted']));
      }
      const lawyerCases = await fetchCollectionFromDb<LegalCase>(
        firestoreInstance,
        'cases',
        constraints
      );
      return lawyerCases
        .filter((c) => !c.isDeleted && c.id !== excludedCaseId && caseReferencesParty(c, party))
        .map((c) => c.id);
    },

    ...(actor.role === 'owner'
      ? {
          async findActiveOwnerOnlyCaseIdsForParty({
            party,
            excludedCaseId,
          }: {
            party: PartyRef;
            excludedCaseId: string;
          }): Promise<string[]> {
            const ownerOnlyCases = await fetchCollectionFromDb<LegalCase>(
              firestoreInstance,
              'cases',
              [where('confidentialityLevel', '==', 'owner_only')]
            );
            return ownerOnlyCases
              .filter((c) => !c.isDeleted && c.id !== excludedCaseId && caseReferencesParty(c, party))
              .map((c) => c.id);
          },
        }
      : {}),

    async runCoordinatedTransaction<T>(
      updateFn: (tx: CoordinatedTransactionContext) => Promise<T>
    ): Promise<T> {
      return runTransaction(firestoreInstance, async (tx) => {
        return updateFn({
          async getCase(caseId: string) {
            const snap = await tx.get(doc(firestoreInstance, 'cases', caseId));
            if (!snap.exists()) {
              return { exists: false, caseSnapshot: null };
            }
            return {
              exists: true,
              caseSnapshot: docDataToCaseSnapshot(snap.id, snap.data()),
            };
          },

          async getPartyAssignedLawyerIds(collectionName: PartyCollection, id: string) {
            const snap = await tx.get(doc(firestoreInstance, collectionName, id));
            if (!snap.exists()) {
              return { exists: false, assignedLawyerIds: [] };
            }
            const raw = snap.data()?.assignedLawyerIds;
            const assignedLawyerIds = Array.isArray(raw)
              ? raw.filter((item): item is string => typeof item === 'string')
              : [];
            return { exists: true, assignedLawyerIds };
          },

          async getPartyLedger(party: PartyRef) {
            const snap = await tx.get(
              doc(firestoreInstance, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, makePartyLedgerId(party))
            );
            if (!snap.exists()) {
              return {
                exists: false,
                partyCollection: party.collection,
                partyId: party.id,
                version: 0,
                activeCaseLawyers: {},
                ownerOnlyVerified: false,
              };
            }
            const data = snap.data();
            const rawMap = data?.activeCaseLawyers;
            const activeCaseLawyers: Record<string, string> = {};
            if (rawMap && typeof rawMap === 'object' && !Array.isArray(rawMap)) {
              for (const [k, v] of Object.entries(rawMap as Record<string, unknown>)) {
                if (typeof v === 'string' && v.trim()) {
                  activeCaseLawyers[k] = v.trim();
                }
              }
            }
            return {
              exists: true,
              partyCollection: party.collection,
              partyId: party.id,
              version: typeof data?.version === 'number' ? data.version : 0,
              activeCaseLawyers,
              lastCaseId: typeof data?.lastCaseId === 'string' ? data.lastCaseId : undefined,
              ownerOnlyVerified: Boolean(data?.ownerOnlyVerified),
            };
          },

          async writeCase(mutation: CoordinatedCaseWrite) {
            const caseRef = doc(firestoreInstance, 'cases', mutation.caseId);
            if (mutation.kind === 'create') {
              tx.set(caseRef, mutation.payload);
            } else if (mutation.kind === 'update') {
              tx.update(caseRef, mutation.payload);
            } else {
              tx.delete(caseRef);
            }
          },

          async setPartyAssignedLawyerIds(
            collectionName: PartyCollection,
            id: string,
            nextAssignedLawyerIds: string[]
          ) {
            tx.update(doc(firestoreInstance, collectionName, id), {
              assignedLawyerIds: nextAssignedLawyerIds,
              updatedAt: serverTimestamp(),
            });
          },

          async setPartyLedger(
            party: PartyRef,
            nextLedger: Parameters<CoordinatedTransactionContext['setPartyLedger']>[1]
          ) {
            const ledgerRef = doc(
              firestoreInstance,
              PARTY_ASSIGNMENT_LEDGERS_COLLECTION,
              makePartyLedgerId(party)
            );
            if (nextLedger.exists) {
              if (!/^[a-zA-Z0-9_-]+$/.test(nextLedger.lastCaseId)) {
                throw new Error('SEC-02: Invalid caseId format for ledger field update.');
              }
              const hasEntry = Object.prototype.hasOwnProperty.call(
                nextLedger.activeCaseLawyers,
                nextLedger.lastCaseId
              );
              tx.update(ledgerRef, {
                partyCollection: nextLedger.partyCollection,
                partyId: nextLedger.partyId,
                version: increment(1),
                [`activeCaseLawyers.${nextLedger.lastCaseId}`]: hasEntry
                  ? nextLedger.activeCaseLawyers[nextLedger.lastCaseId]
                  : deleteField(),
                lastCaseId: nextLedger.lastCaseId,
                ownerOnlyVerified: nextLedger.ownerOnlyVerified,
                updatedBy: nextLedger.updatedBy,
                updatedAt: serverTimestamp(),
              });
            } else {
              tx.set(ledgerRef, {
                partyCollection: nextLedger.partyCollection,
                partyId: nextLedger.partyId,
                version: 1,
                activeCaseLawyers: nextLedger.activeCaseLawyers,
                lastCaseId: nextLedger.lastCaseId,
                ownerOnlyVerified: nextLedger.ownerOnlyVerified,
                updatedBy: nextLedger.updatedBy,
                updatedAt: serverTimestamp(),
              });
            }
          },
        });
      });
    },
  };
}

/**
 * SEC-02: Atomically creates or updates a case TOGETHER with its coordination ledgers
 * and linked client/opponent/POA `assignedLawyerIds` inside ONE Firestore `runTransaction`.
 */
async function cascadeCaseConfidentialityLevel(
  caseId: string,
  level: 'normal' | 'restricted' | 'owner_only'
): Promise<void> {
  const childCols = ['hearings', 'procedures', 'judgments', 'case_notes', 'tasks'] as const;
  for (const colName of childCols) {
    try {
      const snap = await getDocs(query(collection(db, colName), where('caseId', '==', caseId)));
      if (snap.empty) continue;
      let batch = writeBatch(db);
      let ops = 0;
      for (const d of snap.docs) {
        if ((d.data() as { caseConfidentialityLevel?: unknown })?.caseConfidentialityLevel === level) {
          continue;
        }
        batch.update(d.ref, { caseConfidentialityLevel: level, updatedAt: serverTimestamp() });
        ops += 1;
        if (ops >= 400) {
          await batch.commit();
          batch = writeBatch(db);
          ops = 0;
        }
      }
      if (ops > 0) {
        await batch.commit();
      }
    } catch (err) {
      console.error(`Failed to cascade caseConfidentialityLevel for ${colName}/${caseId}:`, err);
    }
  }
}

export async function saveCaseWithPartySync(params: {
  actor: UserProfile;
  caseId: string;
  casePayload: Record<string, unknown>;
  isNew: boolean;
  previousCaseHint: CasePartySnapshot | null;
  nextCaseSnapshot: CasePartySnapshot;
  auditSummaryAr: string;
}): Promise<PartySyncResult> {
  const { actor, caseId, casePayload, isNew, previousCaseHint, nextCaseSnapshot, auditSummaryAr } = params;
  const sanitized = stripUndefined({
    ...casePayload,
    ...(isNew ? { createdAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  });

  const canSync = actorCanSyncParties(actor);
  const store = buildFirestoreCoordinatedPartyStore(db, actor);
  const result = await executeCoordinatedCasePartyMutation(
    {
      caseId,
      actorUid: actor.uid,
      actorIsOwner: actor.role === 'owner',
      previousCaseHint,
      nextCase: nextCaseSnapshot,
      caseWrite: {
        kind: isNew ? 'create' : 'update',
        caseId,
        payload: sanitized,
      },
      canSyncParties: canSync,
      allowCaseOnlyWhenUnchanged: !canSync,
    },
    store
  );

  if (result.ok) {
    const nextConf = casePayload.confidentialityLevel;
    if (
      !isNew &&
      actor.role === 'owner' &&
      (nextConf === 'normal' || nextConf === 'restricted' || nextConf === 'owner_only')
    ) {
      await cascadeCaseConfidentialityLevel(caseId, nextConf);
    }
    await logAudit(actor, isNew ? 'create' : 'update', 'cases', caseId, auditSummaryAr);
  }
  return result;
}

/**
 * SEC-02: Atomically soft-deletes a case AND revokes party assignments (only if no
 * other live active case exists) inside ONE Firestore `runTransaction`.
 */
export async function softDeleteCaseWithPartySync(params: {
  actor: UserProfile;
  targetCase: CasePartySnapshot;
  label: string;
}): Promise<PartySyncResult> {
  const { actor, targetCase, label } = params;
  const patch: Record<string, unknown> = {
    isDeleted: true,
    deletedAt: new Date().toISOString(),
    deletedBy: actor.uid,
    updatedAt: serverTimestamp(),
  };

  const store = buildFirestoreCoordinatedPartyStore(db, actor);
  const result = await executeCoordinatedCasePartyMutation(
    {
      caseId: targetCase.id,
      actorUid: actor.uid,
      actorIsOwner: actor.role === 'owner',
      previousCaseHint: targetCase,
      nextCase: { ...targetCase, isDeleted: true },
      caseWrite: {
        kind: 'update',
        caseId: targetCase.id,
        payload: patch,
      },
      canSyncParties: actorCanSyncParties(actor),
    },
    store
  );

  if (result.ok) {
    await logAudit(actor, 'soft_delete', 'cases', targetCase.id, `نقل إلى سلة المحذوفات: ${label}`);
  }
  return result;
}

/**
 * SEC-02: Atomically restores a case from Trash AND re-grants party assignments
 * inside ONE Firestore `runTransaction`.
 */
export async function restoreCaseWithPartySync(params: {
  actor: UserProfile;
  targetCase: CasePartySnapshot;
  label: string;
}): Promise<PartySyncResult> {
  const { actor, targetCase, label } = params;
  const patch: Record<string, unknown> = {
    isDeleted: false,
    deletedAt: '',
    deletedBy: '',
    updatedAt: serverTimestamp(),
  };

  const store = buildFirestoreCoordinatedPartyStore(db, actor);
  const result = await executeCoordinatedCasePartyMutation(
    {
      caseId: targetCase.id,
      actorUid: actor.uid,
      actorIsOwner: actor.role === 'owner',
      previousCaseHint: { ...targetCase, isDeleted: true },
      nextCase: { ...targetCase, isDeleted: false },
      caseWrite: {
        kind: 'update',
        caseId: targetCase.id,
        payload: patch,
      },
      canSyncParties: actorCanSyncParties(actor),
    },
    store
  );

  if (result.ok) {
    await logAudit(actor, 'restore', 'cases', targetCase.id, `استعادة من سلة المحذوفات: ${label}`);
  }
  return result;
}

/**
 * SEC-02: Atomically purges a soft-deleted case permanently AND cleans any residual
 * ledger/party references inside ONE Firestore `runTransaction`.
 */
export async function purgeCaseWithPartySync(params: {
  actor: UserProfile;
  targetCase: CasePartySnapshot;
  label: string;
}): Promise<PartySyncResult> {
  const { actor, targetCase, label } = params;
  const store = buildFirestoreCoordinatedPartyStore(db, actor);
  const result = await executeCoordinatedCasePartyMutation(
    {
      caseId: targetCase.id,
      actorUid: actor.uid,
      actorIsOwner: actor.role === 'owner',
      previousCaseHint: targetCase,
      nextCase: null,
      caseWrite: {
        kind: 'delete',
        caseId: targetCase.id,
      },
      canSyncParties: actorCanSyncParties(actor),
    },
    store
  );

  if (result.ok) {
    await logAudit(actor, 'permanent_purge', 'cases', targetCase.id, `حذف نهائي بصلاحية المالك: ${label}`);
  }
  return result;
}

/**
 * SEC-02: Synchronizes `assignedLawyerIds` on linked clients, opponents, and POAs
 * using the atomic epoch-guarded coordination ledger transaction engine.
 */
export async function syncCasePartyAssignments(params: {
  actor: UserProfile;
  previousCase: CasePartySnapshot | null;
  nextCase: CasePartySnapshot | null;
  allCases: CasePartySnapshot[];
}): Promise<PartySyncResult> {
  const { actor, previousCase, nextCase } = params;
  const caseId = nextCase?.id ?? previousCase?.id ?? '';
  if (!caseId) {
    return { ok: true, updatedCount: 0, skippedCount: 0, failures: [] };
  }

  const canSync = actorCanSyncParties(actor);
  const store = buildFirestoreCoordinatedPartyStore(db, actor);
  return executeCoordinatedCasePartyMutation(
    {
      caseId,
      actorUid: actor.uid,
      actorIsOwner: actor.role === 'owner',
      previousCaseHint: previousCase,
      nextCase,
      canSyncParties: canSync,
      allowCaseOnlyWhenUnchanged: !canSync,
    },
    store
  );
}

export async function purgeEntityPermanently(
  actor: UserProfile,
  collectionName: string,
  id: string,
  label: string,
  attachmentsJson?: string
): Promise<void> {
  assertNotCoordinatedOnlyCollection(collectionName, 'permanent_purge');
  const path = `${collectionName}/${id}`;
  try {
    await deleteDoc(doc(db, collectionName, id));
    if (collectionName === 'documents' && attachmentsJson) {
      const items = parseAttachmentsJson(attachmentsJson);
      for (const att of items) {
        if (att.storageKind === 'local_device') {
          await deleteLocalAttachment(att.id).catch(() => {});
        }
      }
    }
    await logAudit(actor, 'permanent_purge', collectionName, id, `حذف نهائي بصلاحية المالك: ${label}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Encrypted Backup & Guided Restore (AES-256-GCM + PBKDF2-SHA256 + Double SHA-256)
// ---------------------------------------------------------------------------

export type { BackupPayload, BackupMode, VerifiedBackupResult };

export type RestoreMode = 'skip_existing' | 'merge_existing';

export interface RestoreDocumentConflict {
  collection: string;
  docId: string;
  differingFieldNames: string[];
}

export interface RestoreCollectionPreview {
  collection: string;
  inBackup: number;
  newCount: number;
  existingCount: number;
  missingCount: number;
  identicalExistingCount: number;
  divergentExistingCount: number;
  conflictingDocumentIds: string[];
  differingFieldNames: string[];
}

export interface RestorePreview {
  valid: boolean;
  validationErrors: string[];
  totalInBackup: number;
  newDocumentsCount: number;
  existingDocumentsCount: number;
  missingCount: number;
  identicalExistingCount: number;
  divergentExistingCount: number;
  conflictingDocumentIds: string[];
  differingFieldNames: string[];
  conflicts: RestoreDocumentConflict[];
  includesOfficeSettings: boolean;
  officeSettingsExists: boolean;
  officeSettingsDivergent: boolean;
  officeSettingsDifferingFields: string[];
  localAttachmentRefsCount: number;
  perCollection: RestoreCollectionPreview[];
}

export interface RestoreCollectionResult {
  collection: string;
  created: number;
  merged: number;
  skippedExisting: number;
  identicalExistingCount: number;
  divergentExistingCount: number;
  conflictingDocumentIds: string[];
  differingFieldNames: string[];
}

export interface OrphanedRestoreRecord {
  collection: string;
  docId: string;
  missingCaseId: string;
  missingClientId?: string;
}

export interface PartialRestoreReport {
  mode: RestoreMode;
  failedAt: string;
  phaseFailed: 'core_parties' | 'cases' | 'case_children' | 'office_settings';
  failedCollection: string;
  failedDocId?: string;
  failedBatchDocIds?: string[];
  reasonAr: string;
  createdCount: number;
  mergedCount: number;
  skippedExistingCount: number;
  restoredIdsByCollection: Record<string, string[]>;
  remainingIdsByCollection: Record<string, string[]>;
  orphanedBlocked: OrphanedRestoreRecord[];
  resumableWithSkipExisting: true;
  perCollection: RestoreCollectionResult[];
}

export class BackupRestorePartialError extends Error {
  code = 'RESTORE_PARTIAL_FAILURE' as const;
  partialReport: PartialRestoreReport;

  constructor(message: string, partialReport: PartialRestoreReport) {
    super(message);
    this.name = 'BackupRestorePartialError';
    this.partialReport = partialReport;
  }
}

export interface RestoreReport {
  mode: RestoreMode;
  restoredAt: string;
  totalProcessed: number;
  createdCount: number;
  mergedCount: number;
  skippedExistingCount: number;
  missingCount: number;
  identicalExistingCount: number;
  divergentExistingCount: number;
  conflictingDocumentIds: string[];
  differingFieldNames: string[];
  conflicts: RestoreDocumentConflict[];
  reconciledPartyCount: number;
  orphanedBlockedCount: number;
  localAttachmentRefsCount: number;
  officeSettingsRestored: boolean;
  perCollection: RestoreCollectionResult[];
}

export async function logAuditToDb(
  firestoreInstance: Firestore,
  actor: UserProfile,
  action: AuditAction,
  resourceType: string,
  resourceId: string,
  summaryAr: string
): Promise<void> {
  const id = makeSafeId('aud');
  try {
    await setDoc(doc(firestoreInstance, 'audit_logs', id), {
      actorId: actor.uid,
      actorEmail: cleanText(actor.email.toLowerCase(), 160),
      actorName: cleanText(actor.fullName, 120),
      actorRole: actor.role,
      action,
      resourceType: cleanText(resourceType, 60),
      resourceId: cleanText(resourceId, 128),
      summaryAr: cleanText(summaryAr, 400),
      timestamp: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Audit log write warning:', err);
  }
}

/**
 * Exports fresh, complete, cursor-paginated data directly from Firestore under
 * live `firestore.rules` (strictly Owner-only). Prevents stale UI snapshots and
 * guarantees zero rule bypass.
 */
export async function exportFreshBackupSourceFromDb(
  actor: UserProfile,
  firestoreInstance: Firestore = db
): Promise<CreateBackupSourceData> {
  assertOwnerBackupAuthority(actor, 'backup');

  const settingsSnap = await getDoc(doc(firestoreInstance, 'office_settings', 'primary'));
  const settings: OfficeSettings | null = settingsSnap.exists()
    ? { id: settingsSnap.id, ...(settingsSnap.data() as Omit<OfficeSettings, 'id'>) }
    : null;

  const isOwnerActor = actor.role === 'owner';

  const [
    users,
    invites,
    clients,
    opponents,
    cases,
    hearings,
    procedures,
    documents,
    judgments,
    caseNotes,
    timeline,
    poas,
    tasks,
    financialEntries,
  ] = await Promise.all([
    fetchCollectionFromDb<UserProfile>(firestoreInstance, 'users', []),
    isOwnerActor
      ? fetchCollectionFromDb<UserInvite>(firestoreInstance, 'user_invites', [])
      : Promise.resolve([] as UserInvite[]),
    fetchCollectionFromDb<Client>(firestoreInstance, 'clients', []),
    fetchCollectionFromDb<Opponent>(firestoreInstance, 'opponents', []),
    fetchCollectionFromDb<LegalCase>(
      firestoreInstance,
      'cases',
      isOwnerActor ? [] : [where('confidentialityLevel', 'in', ['normal', 'restricted'])]
    ),
    fetchCollectionFromDb<Hearing>(
      firestoreInstance,
      'hearings',
      isOwnerActor ? [] : [where('caseConfidentialityLevel', 'in', ['normal', 'restricted'])]
    ),
    fetchCollectionFromDb<LegalProcedure>(
      firestoreInstance,
      'procedures',
      isOwnerActor ? [] : [where('caseConfidentialityLevel', 'in', ['normal', 'restricted'])]
    ),
    fetchCollectionFromDb<LegalDocument>(
      firestoreInstance,
      'documents',
      isOwnerActor ? [] : [where('confidentialityLevel', 'in', ['normal', 'restricted'])]
    ),
    fetchCollectionFromDb<Judgment>(
      firestoreInstance,
      'judgments',
      isOwnerActor ? [] : [where('caseConfidentialityLevel', 'in', ['normal', 'restricted'])]
    ),
    fetchCollectionFromDb<CaseNote>(
      firestoreInstance,
      'case_notes',
      isOwnerActor
        ? []
        : [
            where('caseConfidentialityLevel', 'in', ['normal', 'restricted']),
            where('visibility', 'in', ['case_team', 'lawyers_only']),
          ]
    ),
    fetchCollectionFromDb<CaseTimelineEvent>(
      firestoreInstance,
      'case_timeline',
      isOwnerActor ? [] : [where('caseConfidentialityLevel', 'in', ['normal', 'restricted'])]
    ),
    fetchCollectionFromDb<PowerOfAttorney>(firestoreInstance, 'power_of_attorneys', []),
    fetchCollectionFromDb<OfficeTask>(
      firestoreInstance,
      'tasks',
      isOwnerActor ? [] : [where('caseConfidentialityLevel', 'in', ['normal', 'restricted'])]
    ),
    isOwnerActor || actor.canViewFinancials !== false
      ? fetchCollectionFromDb<FinancialEntry>(firestoreInstance, 'financial_entries', [])
      : Promise.resolve([] as FinancialEntry[]),
  ]);

  return {
    settings,
    users,
    invites,
    clients,
    opponents,
    cases,
    hearings,
    procedures,
    documents,
    judgments,
    caseNotes,
    timeline,
    poas,
    tasks,
    financialEntries,
  };
}

/**
 * Builds a mandatory AES-256-GCM encrypted backup (V2), runs automatic round-trip
 * decryption & SHA-256 integrity verification BEFORE returning success, updates
 * office operational telemetry, and writes an audit entry.
 */
export async function buildBackupFile(
  actor: UserProfile,
  data: OfficeDataBundle | CreateBackupSourceData,
  passphrase: string,
  options?: {
    dbInstance?: Firestore;
    mode?: BackupMode;
    skipAudit?: boolean;
  }
): Promise<{
  fileName: string;
  content: string;
  checksum: string;
  envelopeSha256: string;
  totalRecords: number;
  collectionCounts: Record<string, number>;
  localAttachmentRefsCount: number;
  includesBinaryAttachments: false;
  exportedAt: string;
  verified: true;
}> {
  if (!actor || !actor.isActive || actor.role !== 'owner') {
    throw new Error('تصدير أرشيف إنهاء خدمة العضو محصور بمدير النظام (Owner) فقط.');
  }
  const firestoreInstance = options?.dbInstance ?? db;
  const mode: BackupMode = options?.mode ?? 'manual';

  try {
    const artifact = await createVerifiedEncryptedBackup({
      actor,
      data: data as unknown as CreateBackupSourceData,
      passphrase,
      mode,
    });
    const localAttachmentRefsCount = inspectBackupLocalAttachmentRefs(
      (data.documents ?? []) as Array<Record<string, unknown>>
    ).length;

    // Write detailed operational status EXCLUSIVELY to Owner-only `office_backup_status/primary`
    try {
      await setDoc(
        doc(firestoreInstance, 'office_backup_status', 'primary'),
        {
          lastBackupAt: artifact.exportedAt,
          lastBackupStatus: 'success',
          lastBackupMode: mode,
          lastBackupFileName: artifact.fileName.slice(0, 180),
          lastBackupChecksum: artifact.payloadSha256.slice(0, 64),
          lastBackupRecordCount: artifact.totalRecords,
          lastBackupError: '',
          storageTargetKind: 'local_persistent',
          storageLocationHint: 'نسخة يدوية مشفّرة محفوظة على جهاز المسؤول',
          updatedAt: serverTimestamp(),
          updatedBy: actor.uid,
        },
        { merge: true }
      );
    } catch (telemetryErr) {
      console.warn('Owner backup status update warning:', telemetryErr);
    }

    // Keep ONLY non-sensitive `lastBackupAt` on `office_settings/primary` (NEVER write error details there)
    try {
      const settingsRef = doc(firestoreInstance, 'office_settings', 'primary');
      const settingsSnap = await getDoc(settingsRef);
      if (settingsSnap.exists()) {
        await updateDoc(settingsRef, {
          lastBackupAt: artifact.exportedAt,
          updatedAt: serverTimestamp(),
          updatedBy: actor.uid,
        });
      }
    } catch (telemetryErr) {
      console.warn('Office settings lastBackupAt update warning:', telemetryErr);
    }

    if (!options?.skipAudit) {
      await logAuditToDb(
        firestoreInstance,
        actor,
        'backup',
        'office_backup_status',
        'primary',
        `إنشاء نسخة احتياطية مشفّرة ومحقّقة (${artifact.totalRecords} سجل — ${artifact.fileName})`
      );
    }

    return {
      fileName: artifact.fileName,
      content: artifact.content,
      checksum: artifact.payloadSha256,
      envelopeSha256: artifact.envelopeSha256,
      totalRecords: artifact.totalRecords,
      collectionCounts: artifact.collectionCounts,
      localAttachmentRefsCount,
      includesBinaryAttachments: false,
      exportedAt: artifact.exportedAt,
      verified: true,
    };
  } catch (err) {
    const safeMsg = sanitizeBackupErrorMessage(err, 'فشلت عملية إنشاء النسخة الاحتياطية.');
    try {
      await setDoc(
        doc(firestoreInstance, 'office_backup_status', 'primary'),
        {
          lastBackupStatus: 'failed',
          lastBackupMode: mode,
          lastBackupError: safeMsg,
          updatedAt: serverTimestamp(),
          updatedBy: actor.uid,
        },
        { merge: true }
      );
    } catch {
      // Do not obscure the primary error
    }
    throw err;
  }
}

export async function parseAndVerifyBackup(
  rawText: string,
  passphrase?: string
): Promise<VerifiedBackupResult> {
  return verifyAndDecryptBackup(rawText, passphrase);
}

const PARTY_COLLECTIONS_FOR_BACKUP = new Set(['clients', 'opponents', 'power_of_attorneys']);

function reviveSerializedValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => reviveSerializedValue(item));
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (obj.__backupType === 'timestamp' && typeof obj.seconds === 'number') {
      const nanos = typeof obj.nanoseconds === 'number' ? obj.nanoseconds : 0;
      return new Timestamp(obj.seconds, nanos);
    }
    if (obj.__backupType === 'date' && typeof obj.iso === 'string') {
      return obj.iso;
    }
    // Legacy serialized Timestamp objects ({ seconds, nanoseconds })
    if (
      'seconds' in obj &&
      typeof obj.seconds === 'number' &&
      Object.keys(obj).every((k) => k === 'seconds' || k === 'nanoseconds')
    ) {
      const nanos = typeof obj.nanoseconds === 'number' ? obj.nanoseconds : 0;
      return new Timestamp(obj.seconds, nanos);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined) {
        out[k] = reviveSerializedValue(v);
      }
    }
    return out;
  }
  return value;
}

function reviveBackupDocumentForCollection(
  collectionName: string,
  record: Record<string, unknown>,
  actorUid: string
): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === 'id' || value === undefined) continue;
    copy[key] = reviveSerializedValue(value);
  }

  // `case_timeline` has a dedicated immutable schema without createdAt/createdBy/updatedAt.
  // Preserve historical `actorId` transparently via `originalActorId` + `restoredByActorId`
  // (enforced for Owner-only in firestore.rules) without forging event authorship!
  if (collectionName === 'case_timeline') {
    delete copy.createdAt;
    delete copy.createdBy;
    delete copy.updatedAt;
    const rawOriginalActorId =
      typeof copy.originalActorId === 'string' && copy.originalActorId.trim()
        ? copy.originalActorId.trim()
        : typeof copy.actorId === 'string' && copy.actorId.trim()
          ? copy.actorId.trim()
          : actorUid;

    if (rawOriginalActorId !== actorUid) {
      copy.actorId = rawOriginalActorId;
      copy.originalActorId = rawOriginalActorId;
      copy.restoredByActorId = actorUid;
    } else {
      copy.actorId = actorUid;
      delete copy.originalActorId;
      delete copy.restoredByActorId;
    }
    if (!copy.occurredAt) {
      copy.occurredAt = serverTimestamp();
    }
    return copy;
  }

  // `tasks` schema uses assignedByUserId rather than createdBy
  if (collectionName === 'tasks') {
    delete copy.createdBy;
    if (!copy.createdAt) {
      copy.createdAt = serverTimestamp();
    }
    copy.updatedAt = serverTimestamp();
    return copy;
  }

  if (!copy.createdAt) {
    copy.createdAt = serverTimestamp();
  }
  if (!copy.createdBy || typeof copy.createdBy !== 'string') {
    copy.createdBy = actorUid;
  }
  copy.updatedAt = serverTimestamp();
  return copy;
}

const DIFF_IGNORED_SYSTEM_KEYS = new Set<string>([
  'id',
  'createdAt',
  'updatedAt',
  'updatedBy',
  'occurredAt',
  'originalActorId',
  'restoredByActorId',
  'assignedLawyerIds',
]);

const OFFICE_SETTINGS_DIFF_IGNORED_KEYS = new Set<string>([
  ...DIFF_IGNORED_SYSTEM_KEYS,
  'lastBackupAt',
  ...LEGACY_OFFICE_SETTINGS_SENSITIVE_BACKUP_KEYS,
]);

function normalizeValueForDiff(value: unknown): unknown {
  if (value === undefined || value === '') return undefined;
  if (value === null) return null;
  if (value instanceof Date) {
    return `__ts:${value.getTime()}`;
  }
  if (value instanceof Timestamp) {
    return `__ts:${value.seconds}.${value.nanoseconds}`;
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeValueForDiff(item));
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (obj.__backupType === 'timestamp' && typeof obj.seconds === 'number') {
      const nanos = typeof obj.nanoseconds === 'number' ? obj.nanoseconds : 0;
      return `__ts:${obj.seconds}.${nanos}`;
    }
    if (obj.__backupType === 'date' && typeof obj.iso === 'string') {
      const ms = Date.parse(obj.iso);
      return Number.isNaN(ms) ? obj.iso : `__ts:${ms}`;
    }
    if (typeof obj.toMillis === 'function') {
      try {
        const secs = typeof obj.seconds === 'number' ? obj.seconds : Math.floor((obj.toMillis as () => number)() / 1000);
        const nanos = typeof obj.nanoseconds === 'number' ? obj.nanoseconds : 0;
        return `__ts:${secs}.${nanos}`;
      } catch {
        // fall through
      }
    }
    if (
      'seconds' in obj &&
      typeof obj.seconds === 'number' &&
      Object.keys(obj).every((k) => k === 'seconds' || k === 'nanoseconds')
    ) {
      const nanos = typeof obj.nanoseconds === 'number' ? obj.nanoseconds : 0;
      return `__ts:${obj.seconds}.${nanos}`;
    }
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(obj).sort()) {
      const norm = normalizeValueForDiff(obj[k]);
      if (norm !== undefined) {
        sorted[k] = norm;
      }
    }
    return sorted;
  }
  return value;
}

/**
 * Compares live Firestore document fields vs backup document fields and returns
 * ONLY differing field names (never raw field values) so reports & audit logs
 * never leak sensitive legal/client data.
 */
function computeDifferingFieldNames(
  liveData: Record<string, unknown>,
  backupRecord: Record<string, unknown>,
  ignoredKeys: ReadonlySet<string> = DIFF_IGNORED_SYSTEM_KEYS
): string[] {
  const keys = new Set<string>([...Object.keys(liveData), ...Object.keys(backupRecord)]);
  const differing: string[] = [];

  for (const key of keys) {
    if (ignoredKeys.has(key)) continue;
    const liveNorm = normalizeValueForDiff(liveData[key]);
    const backupNorm = normalizeValueForDiff(backupRecord[key]);
    if (JSON.stringify(liveNorm) !== JSON.stringify(backupNorm)) {
      differing.push(key);
    }
  }

  return differing.sort();
}

/**
 * Inspects backup schema compatibility, live target Firestore document existence,
 * and content divergence BEFORE executing any write so the Owner sees exact
 * missing, identical, and divergent existing counts + conflicting document IDs
 * and differing field names (never exposing sensitive raw values).
 */
export async function previewRestoreImpact(
  actor: UserProfile,
  payload: BackupPayload,
  firestoreInstance: Firestore = db
): Promise<RestorePreview> {
  assertOwnerBackupAuthority(actor, 'restore');

  const validation = validatePayloadForRestore(payload);
  const perCollection: RestoreCollectionPreview[] = [];
  const allConflicts: RestoreDocumentConflict[] = [];
  const allConflictingIds: string[] = [];
  const allDifferingFieldSet = new Set<string>();
  let totalInBackup = 0;
  let newDocumentsCount = 0;
  let existingDocumentsCount = 0;
  let identicalExistingCount = 0;
  let divergentExistingCount = 0;

  const isOwnerActor = actor.role === 'owner';

  for (const colName of RESTORABLE_BACKUP_COLLECTIONS) {
    const rawDocs = payload.collections[colName];
    const docs = Array.isArray(rawDocs) ? (rawDocs as Array<Record<string, unknown>>) : [];
    let newCount = 0;
    let existingCount = 0;
    let colIdenticalCount = 0;
    let colDivergentCount = 0;
    const colConflictingIds: string[] = [];
    const colDifferingFieldSet = new Set<string>();

    const eligibleRows = docs.filter((row) => {
      if (!row || typeof row !== 'object' || !isValidFirestoreDocId(row.id)) return false;
      if (
        !isOwnerActor &&
        (row.confidentialityLevel === 'owner_only' || row.visibility === 'owner_only')
      ) {
        return false;
      }
      return true;
    });

    // Batched parallel reads (chunks of 25) to eliminate N+1 sequential getDoc round-trips
    const READ_CHUNK_SIZE = 25;
    for (let i = 0; i < eligibleRows.length; i += READ_CHUNK_SIZE) {
      const chunk = eligibleRows.slice(i, i + READ_CHUNK_SIZE);
      const snaps = await Promise.all(
        chunk.map((row) => getDoc(doc(firestoreInstance, colName, row.id as string)))
      );
      for (let j = 0; j < chunk.length; j += 1) {
        const row = chunk[j];
        const rowId = row.id as string;
        const snap = snaps[j];
        if (snap.exists()) {
          existingCount += 1;
          const diffFields = computeDifferingFieldNames(
            snap.data() as Record<string, unknown>,
            row,
            DIFF_IGNORED_SYSTEM_KEYS
          );
          if (diffFields.length === 0) {
            colIdenticalCount += 1;
          } else {
            colDivergentCount += 1;
            const qualifiedId = `${colName}/${rowId}`;
            colConflictingIds.push(rowId);
            allConflictingIds.push(qualifiedId);
            for (const field of diffFields) {
              colDifferingFieldSet.add(field);
              allDifferingFieldSet.add(field);
            }
            allConflicts.push({
              collection: colName,
              docId: rowId,
              differingFieldNames: diffFields,
            });
          }
        } else {
          newCount += 1;
        }
      }
    }

    totalInBackup += docs.length;
    newDocumentsCount += newCount;
    existingDocumentsCount += existingCount;
    identicalExistingCount += colIdenticalCount;
    divergentExistingCount += colDivergentCount;
    perCollection.push({
      collection: colName,
      inBackup: docs.length,
      newCount,
      existingCount,
      missingCount: newCount,
      identicalExistingCount: colIdenticalCount,
      divergentExistingCount: colDivergentCount,
      conflictingDocumentIds: colConflictingIds,
      differingFieldNames: Array.from(colDifferingFieldSet).sort(),
    });
  }

  const includesOfficeSettings = Boolean(payload.officeSettings && typeof payload.officeSettings === 'object');
  const settingsSnap = includesOfficeSettings
    ? await getDoc(doc(firestoreInstance, 'office_settings', 'primary'))
    : null;
  let officeSettingsDivergent = false;
  let officeSettingsDifferingFields: string[] = [];
  if (includesOfficeSettings && settingsSnap?.exists() && payload.officeSettings) {
    officeSettingsDifferingFields = computeDifferingFieldNames(
      settingsSnap.data() as Record<string, unknown>,
      payload.officeSettings as Record<string, unknown>,
      OFFICE_SETTINGS_DIFF_IGNORED_KEYS
    );
    officeSettingsDivergent = officeSettingsDifferingFields.length > 0;
  }

  const localAttachmentRefsCount = inspectBackupLocalAttachmentRefs(
    payload.collections.documents as Array<Record<string, unknown>> | undefined
  ).length;

  return {
    valid: validation.valid,
    validationErrors: validation.errors,
    totalInBackup,
    newDocumentsCount,
    existingDocumentsCount,
    missingCount: newDocumentsCount,
    identicalExistingCount,
    divergentExistingCount,
    conflictingDocumentIds: allConflictingIds,
    differingFieldNames: Array.from(allDifferingFieldSet).sort(),
    conflicts: allConflicts,
    includesOfficeSettings,
    officeSettingsExists: Boolean(settingsSnap?.exists()),
    officeSettingsDivergent,
    officeSettingsDifferingFields,
    localAttachmentRefsCount,
    perCollection,
  };
}

const PHASE1_CORE_PARTY_COLLECTIONS: readonly PartyCollection[] = [
  'clients',
  'opponents',
  'power_of_attorneys',
];

const PHASE3_CASE_LINKED_COLLECTIONS: readonly RestorableBackupCollection[] = [
  'hearings',
  'procedures',
  'documents',
  'judgments',
  'case_notes',
  'case_timeline',
  'tasks',
  'financial_entries',
];

const COLLECTIONS_REQUIRING_CASE_ID = new Set<RestorableBackupCollection>([
  'hearings',
  'procedures',
  'judgments',
  'case_notes',
  'case_timeline',
]);

function sameStringSet(a: string[], b: string[]): boolean {
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size !== sb.size) return false;
  for (const item of sa) {
    if (!sb.has(item)) return false;
  }
  return true;
}

/**
 * SEC-02-compliant atomic reconciliation for a party document (`clients`, `opponents`,
 * `power_of_attorneys`) that was recreated in Phase 1 (with `assignedLawyerIds: []`)
 * while one or more live active cases (and/or their `party_assignment_ledgers`) already
 * exist in Firestore and were skipped in Phase 2 (`skip_existing`).
 *
 * - NEVER weakens `firestore.rules`, NEVER forges `ownerOnlyVerified`, and NEVER grants
 *   access for soft-deleted cases.
 * - First checks active non-deleted live cases referencing the party; if any active case
 *   is missing or out-of-date in the ledger, triggers `executeCoordinatedCasePartyMutation`
 *   so the case, ledger, and party sync atomically under `getAfter()`.
 * - Then runs an atomic `runTransaction` verifying `party` against `party_assignment_ledgers`
 *   and updating ONLY `['assignedLawyerIds', 'updatedAt']` to match `ledger.activeCaseLawyers`.
 */
async function reconcilePartyAssignmentsAtomically(params: {
  firestoreInstance: Firestore;
  actor: UserProfile;
  party: PartyRef;
}): Promise<boolean> {
  const { firestoreInstance, actor, party } = params;
  const ledgerId = makePartyLedgerId(party);
  const ledgerRef = doc(firestoreInstance, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, ledgerId);
  const partyRef = doc(firestoreInstance, party.collection, party.id);

  // 1. Discover any live active (non-deleted) cases referencing this party
  const partyQueryConstraint: QueryConstraint =
    party.collection === 'clients'
      ? where('clientId', '==', party.id)
      : party.collection === 'power_of_attorneys'
        ? where('poaId', '==', party.id)
        : where('opponentIds', 'array-contains', party.id);

  const caseQueryConstraints: QueryConstraint[] =
    actor.role === 'owner'
      ? [partyQueryConstraint]
      : [where('confidentialityLevel', 'in', ['normal', 'restricted']), partyQueryConstraint];

  const referencingCases = await fetchCollectionFromDb<LegalCase>(
    firestoreInstance,
    'cases',
    caseQueryConstraints
  );
  const activeReferencingCases = referencingCases.filter(
    (c) => !c.isDeleted && typeof c.assignedLawyerId === 'string' && c.assignedLawyerId.trim().length > 0
  );

  // 2. If the ledger already exists and any live active case is missing/out-of-date in
  //    `ledger.activeCaseLawyers`, reconcile each missing active case atomically inside ONE
  //    `runTransaction` covering `ledger` + `party` (strictly keeping `ownerOnlyVerified`
  //    unchanged to comply with SEC-02 `canUpdateLedger` + `partyAssignedMatchesLedgerAfter`).
  let updatedPartyAssignments = false;
  const initialLedgerSnap = await getDoc(ledgerRef);
  if (initialLedgerSnap.exists()) {
    for (const activeCase of activeReferencingCases) {
      const targetLawyerId = activeCase.assignedLawyerId.trim();
      const caseRef = doc(firestoreInstance, 'cases', activeCase.id);
      const patched = await runTransaction(firestoreInstance, async (tx) => {
        const [caseSnap, ledgerSnap, partySnap] = await Promise.all([
          tx.get(caseRef),
          tx.get(ledgerRef),
          tx.get(partyRef),
        ]);
        if (!caseSnap.exists() || !ledgerSnap.exists() || !partySnap.exists()) return false;
        const cData = caseSnap.data();
        if (cData.isDeleted === true || cData.assignedLawyerId !== targetLawyerId) return false;

        const lData = ledgerSnap.data();
        const prevMap: Record<string, string> = {};
        if (lData.activeCaseLawyers && typeof lData.activeCaseLawyers === 'object' && !Array.isArray(lData.activeCaseLawyers)) {
          for (const [k, v] of Object.entries(lData.activeCaseLawyers as Record<string, unknown>)) {
            if (typeof v === 'string' && v.trim()) prevMap[k] = v.trim();
          }
        }
        if (prevMap[activeCase.id] === targetLawyerId) return false;

        const nextMap: Record<string, string> = { ...prevMap, [activeCase.id]: targetLawyerId };
        const nextLawyers = Array.from(new Set(Object.values(nextMap))).sort();
        const currentLawyers = Array.isArray(partySnap.data()?.assignedLawyerIds)
          ? (partySnap.data()!.assignedLawyerIds as unknown[]).filter(
              (x): x is string => typeof x === 'string' && x.trim().length > 0
            )
          : [];

        tx.update(ledgerRef, {
          version: (typeof lData.version === 'number' ? lData.version : 0) + 1,
          activeCaseLawyers: nextMap,
          lastCaseId: activeCase.id,
          updatedBy: actor.uid,
          updatedAt: serverTimestamp(),
        });

        if (!sameStringSet(currentLawyers, nextLawyers)) {
          tx.update(partyRef, {
            assignedLawyerIds: nextLawyers,
            updatedAt: serverTimestamp(),
          });
          return true;
        }
        return false;
      });
      if (patched) {
        updatedPartyAssignments = true;
      }
    }
  }

  // 3. Atomic transaction: align `party.assignedLawyerIds` strictly with `ledger.activeCaseLawyers`
  //    (updates ONLY `['assignedLawyerIds', 'updatedAt']` — verified by `partyAssignedMatchesLedgerAfter`).
  const txUpdated = await runTransaction(firestoreInstance, async (tx) => {
    const [partySnap, ledgerSnap] = await Promise.all([tx.get(partyRef), tx.get(ledgerRef)]);
    if (!partySnap.exists() || !ledgerSnap.exists()) {
      return false;
    }
    const rawCurrent = partySnap.data()?.assignedLawyerIds;
    const currentLawyers = Array.isArray(rawCurrent)
      ? rawCurrent.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : [];

    const rawLedgerMap = ledgerSnap.data()?.activeCaseLawyers;
    const expectedLawyersSet = new Set<string>();
    if (rawLedgerMap && typeof rawLedgerMap === 'object' && !Array.isArray(rawLedgerMap)) {
      for (const val of Object.values(rawLedgerMap as Record<string, unknown>)) {
        if (typeof val === 'string' && val.trim()) {
          expectedLawyersSet.add(val.trim());
        }
      }
    }
    const targetLawyers = Array.from(expectedLawyersSet).sort();

    if (sameStringSet(currentLawyers, targetLawyers)) {
      return false;
    }

    tx.update(partyRef, {
      assignedLawyerIds: targetLawyers,
      updatedAt: serverTimestamp(),
    });
    return true;
  });

  return updatedPartyAssignments || txUpdated;
}

/**
 * Restores a verified backup payload safely in 4 strict dependency-ordered phases:
 * 1. Core parties (`clients`, `opponents`, `power_of_attorneys`)
 * 2. Cases via atomic `executeCoordinatedCasePartyMutation` (case + `party_assignment_ledgers` + party `assignedLawyerIds`)
 *    + SEC-02 atomic party-ledger reconciliation for newly recreated parties under `skip_existing`
 * 3. Pre-flight verification of ALL Phase 3 child references (`cases/{caseId}` and `clients/{clientId}`)
 *    BEFORE writing a single Phase 3 document (zero orphan writes!)
 * 4. `office_settings/primary` last (stripping any legacy sensitive backup operational keys)
 *
 * On mid-execution interruption, stops immediately, records a protected `audit_logs` entry,
 * and throws `BackupRestorePartialError` with exact progress and safe `skip_existing` resume info.
 */
export async function restoreBackupPayload(
  actor: UserProfile,
  payload: BackupPayload,
  options?: {
    mode?: RestoreMode;
    dbInstance?: Firestore;
    skipAudit?: boolean;
    onBeforeCaseRestore?: (caseId: string, index: number) => Promise<void> | void;
  }
): Promise<RestoreReport> {
  assertOwnerBackupAuthority(actor, 'restore');

  const validation = validatePayloadForRestore(payload);
  if (!validation.valid) {
    throw new BackupSecurityError(
      'RESTORE_PREFLIGHT_FAILED',
      `تم إلغاء الاستعادة قبل كتابة أي سجل بسبب أخطاء توافق في النسخة: ${validation.errors.slice(0, 3).join(' | ')}`
    );
  }

  const mode: RestoreMode = options?.mode ?? 'skip_existing';
  const firestoreInstance = options?.dbInstance ?? db;
  const perCollectionMap = new Map<string, RestoreCollectionResult>();
  const perCollectionFieldDiffSets = new Map<string, Set<string>>();
  const restoredIdsByCollection: Record<string, string[]> = {};
  const remainingIdsByCollection: Record<string, Set<string>> = {};
  const orphanedBlocked: OrphanedRestoreRecord[] = [];
  const allConflicts: RestoreDocumentConflict[] = [];
  const allConflictingIds: string[] = [];
  const allDifferingFieldSet = new Set<string>();
  const newlyCreatedParties: PartyRef[] = [];

  for (const colName of RESTORABLE_BACKUP_COLLECTIONS) {
    const rawDocs = payload.collections[colName];
    const docs = Array.isArray(rawDocs) ? (rawDocs as Array<Record<string, unknown>>) : [];
    perCollectionMap.set(colName, {
      collection: colName,
      created: 0,
      merged: 0,
      skippedExisting: 0,
      identicalExistingCount: 0,
      divergentExistingCount: 0,
      conflictingDocumentIds: [],
      differingFieldNames: [],
    });
    perCollectionFieldDiffSets.set(colName, new Set<string>());
    restoredIdsByCollection[colName] = [];
    remainingIdsByCollection[colName] = new Set(docs.map((d) => String(d.id)));
  }

  let createdCount = 0;
  let mergedCount = 0;
  let skippedExistingCount = 0;
  let identicalExistingCount = 0;
  let divergentExistingCount = 0;
  let reconciledPartyCount = 0;

  let currentPhase: PartialRestoreReport['phaseFailed'] = 'core_parties';
  let currentCollection = 'clients';
  let currentDocId: string | undefined;
  let currentBatchDocIds: string[] | undefined;

  const recordExistingComparison = (
    colName: string,
    docId: string,
    liveData: Record<string, unknown>,
    backupItem: Record<string, unknown>
  ): void => {
    const stats = perCollectionMap.get(colName)!;
    const diffFields = computeDifferingFieldNames(liveData, backupItem, DIFF_IGNORED_SYSTEM_KEYS);
    if (diffFields.length === 0) {
      stats.identicalExistingCount += 1;
      identicalExistingCount += 1;
    } else {
      stats.divergentExistingCount += 1;
      divergentExistingCount += 1;
      stats.conflictingDocumentIds.push(docId);
      allConflictingIds.push(`${colName}/${docId}`);
      const colFieldSet = perCollectionFieldDiffSets.get(colName)!;
      for (const f of diffFields) {
        colFieldSet.add(f);
        allDifferingFieldSet.add(f);
      }
      stats.differingFieldNames = Array.from(colFieldSet).sort();
      allConflicts.push({
        collection: colName,
        docId,
        differingFieldNames: diffFields,
      });
    }
  };

  const buildPartialReport = (reasonAr: string): PartialRestoreReport => {
    const remainingOut: Record<string, string[]> = {};
    for (const [col, set] of Object.entries(remainingIdsByCollection)) {
      if (set.size > 0) {
        remainingOut[col] = Array.from(set);
      }
    }
    return {
      mode,
      failedAt: new Date().toISOString(),
      phaseFailed: currentPhase,
      failedCollection: currentCollection,
      ...(currentDocId ? { failedDocId: currentDocId } : {}),
      ...(currentBatchDocIds && currentBatchDocIds.length > 0
        ? { failedBatchDocIds: [...currentBatchDocIds] }
        : {}),
      reasonAr,
      createdCount,
      mergedCount,
      skippedExistingCount,
      restoredIdsByCollection,
      remainingIdsByCollection: remainingOut,
      orphanedBlocked,
      resumableWithSkipExisting: true,
      perCollection: RESTORABLE_BACKUP_COLLECTIONS.map((c) => perCollectionMap.get(c)!),
    };
  };

  const knownExistingCaseIds = new Set<string>();
  const ensureReferencedCaseExists = async (caseId: string): Promise<boolean> => {
    if (knownExistingCaseIds.has(caseId)) return true;
    const snap = await getDoc(doc(firestoreInstance, 'cases', caseId));
    if (snap.exists()) {
      knownExistingCaseIds.add(caseId);
      return true;
    }
    return false;
  };

  const knownExistingClientIds = new Set<string>();
  const ensureReferencedClientExists = async (clientId: string): Promise<boolean> => {
    if (knownExistingClientIds.has(clientId)) return true;
    const snap = await getDoc(doc(firestoreInstance, 'clients', clientId));
    if (snap.exists()) {
      knownExistingClientIds.add(clientId);
      return true;
    }
    return false;
  };

  try {
    // PHASE 1: Core Parties (`clients`, `opponents`, `power_of_attorneys`)
    currentPhase = 'core_parties';
    for (const colName of PHASE1_CORE_PARTY_COLLECTIONS) {
      currentCollection = colName;
      const rawDocs = payload.collections[colName];
      const docs = Array.isArray(rawDocs) ? (rawDocs as Array<Record<string, unknown>>) : [];
      const stats = perCollectionMap.get(colName)!;

      for (let i = 0; i < docs.length; i += 200) {
        const slice = docs.slice(i, i + 200);
        const batch = writeBatch(firestoreInstance);
        let batchOps = 0;
        const batchPendingIds: Array<{ id: string; op: 'created' | 'merged' }> = [];

        for (const item of slice) {
          const docId = item.id as string;
          currentDocId = docId;
          currentBatchDocIds = undefined;
          const targetRef = doc(firestoreInstance, colName, docId);
          const existingSnap = await getDoc(targetRef);
          const exists = existingSnap.exists();

          if (exists) {
            recordExistingComparison(colName, docId, existingSnap.data() as Record<string, unknown>, item);
          }

          if (exists && mode === 'skip_existing') {
            stats.skippedExisting += 1;
            skippedExistingCount += 1;
            if (colName === 'clients') knownExistingClientIds.add(docId);
            remainingIdsByCollection[colName].delete(docId);
            continue;
          }

          const revived = reviveBackupDocumentForCollection(colName, item, actor.uid);
          if (actor.role !== 'owner') {
            if (exists && typeof existingSnap.data()?.createdBy === 'string') {
              revived.createdBy = existingSnap.data()!.createdBy;
            } else if (!exists) {
              revived.createdBy = actor.uid;
            }
          }
          if (PARTY_COLLECTIONS_FOR_BACKUP.has(colName)) {
            if (exists) {
              delete revived.assignedLawyerIds;
            } else {
              revived.assignedLawyerIds = [];
            }
          }

          batch.set(targetRef, stripUndefined(revived), exists ? { merge: true } : {});
          batchOps += 1;
          batchPendingIds.push({ id: docId, op: exists ? 'merged' : 'created' });
        }

        if (batchOps > 0) {
          // Do NOT blame the last doc in a multi-doc batch if commit fails!
          currentBatchDocIds = batchPendingIds.map((e) => e.id);
          currentDocId = batchPendingIds.length === 1 ? batchPendingIds[0].id : undefined;
          await batch.commit();
          currentBatchDocIds = undefined;

          for (const entry of batchPendingIds) {
            if (entry.op === 'merged') {
              stats.merged += 1;
              mergedCount += 1;
            } else {
              stats.created += 1;
              createdCount += 1;
              newlyCreatedParties.push({ collection: colName, id: entry.id });
            }
            if (colName === 'clients') knownExistingClientIds.add(entry.id);
            restoredIdsByCollection[colName].push(entry.id);
            remainingIdsByCollection[colName].delete(entry.id);
          }
        }
      }
    }

    // PHASE 2: Restore EVERY case atomically via coordinated case+ledger+party transaction
    currentPhase = 'cases';
    currentCollection = 'cases';
    const caseDocs = Array.isArray(payload.collections.cases)
      ? (payload.collections.cases as Array<Record<string, unknown>>)
      : [];
    const caseStats = perCollectionMap.get('cases')!;
    const coordinatedStore = buildFirestoreCoordinatedPartyStore(firestoreInstance, actor);

    for (let idx = 0; idx < caseDocs.length; idx += 1) {
      const item = caseDocs[idx];
      const docId = item.id as string;
      currentDocId = docId;
      currentBatchDocIds = undefined;

      if (actor.role !== 'owner' && item.confidentialityLevel === 'owner_only') {
        caseStats.skippedExisting += 1;
        skippedExistingCount += 1;
        remainingIdsByCollection.cases.delete(docId);
        continue;
      }

      const existingCaseSnap = await getDoc(doc(firestoreInstance, 'cases', docId));
      const exists = existingCaseSnap.exists();

      if (exists) {
        recordExistingComparison('cases', docId, existingCaseSnap.data() as Record<string, unknown>, item);
      }

      if (exists && mode === 'skip_existing') {
        caseStats.skippedExisting += 1;
        skippedExistingCount += 1;
        knownExistingCaseIds.add(docId);
        remainingIdsByCollection.cases.delete(docId);
        continue;
      }

      if (options?.onBeforeCaseRestore) {
        await options.onBeforeCaseRestore(docId, idx);
      }

      const revived = reviveBackupDocumentForCollection('cases', item, actor.uid);
      if (actor.role !== 'owner') {
        if (exists && typeof existingCaseSnap.data()?.createdBy === 'string') {
          revived.createdBy = existingCaseSnap.data()!.createdBy;
        } else if (!exists) {
          revived.createdBy = actor.uid;
        }
      }
      const prevHint = exists ? docDataToCaseSnapshot(docId, existingCaseSnap.data()) : null;
      const nextSnap = docDataToCaseSnapshot(docId, revived) ?? { id: docId, isDeleted: false };

      const syncRes = await executeCoordinatedCasePartyMutation(
        {
          caseId: docId,
          actorUid: actor.uid,
          actorIsOwner: actor.role === 'owner',
          previousCaseHint: prevHint,
          nextCase: nextSnap,
          caseWrite: {
            kind: exists ? 'update' : 'create',
            caseId: docId,
            payload: stripUndefined(revived),
          },
          canSyncParties: actorCanSyncParties(actor),
          allowCaseOnlyWhenUnchanged: false,
        },
        coordinatedStore
      );

      if (!syncRes.ok) {
        throw new Error(
          syncRes.errorMessageAr || `تعذّرت استعادة القضية (${docId}) بشكل متناسق مع سجلات التنسيق.`
        );
      }

      knownExistingCaseIds.add(docId);
      if (exists) {
        caseStats.merged += 1;
        mergedCount += 1;
      } else {
        caseStats.created += 1;
        createdCount += 1;
      }
      restoredIdsByCollection.cases.push(docId);
      remainingIdsByCollection.cases.delete(docId);
    }

    // PHASE 2B (SEC-02 Reconciliation): For any party recreated in Phase 1 (initially `assignedLawyerIds: []`),
    // ensure its `assignedLawyerIds` is atomically reconciled against `party_assignment_ledgers` and live
    // active cases — even when those cases already existed and were skipped in `skip_existing` mode!
    for (const party of newlyCreatedParties) {
      currentCollection = party.collection;
      currentDocId = party.id;
      currentBatchDocIds = undefined;
      const reconciled = await reconcilePartyAssignmentsAtomically({
        firestoreInstance,
        actor,
        party,
      });
      if (reconciled) {
        reconciledPartyCount += 1;
      }
    }

    // PHASE 3 PRE-FLIGHT: Verify ALL child references (`cases/{caseId}` and `clients/{clientId}`)
    // across EVERY Phase 3 collection BEFORE writing a single Phase 3 document!
    const skippedOwnerOnlyCaseIds = new Set(
      actor.role !== 'owner'
        ? caseDocs
            .filter((c) => c.confidentialityLevel === 'owner_only' && typeof c.id === 'string')
            .map((c) => String(c.id))
        : []
    );

    currentPhase = 'case_children';
    for (const colName of PHASE3_CASE_LINKED_COLLECTIONS) {
      currentCollection = colName;
      if (actor.role !== 'owner' && colName === 'financial_entries') {
        continue;
      }
      const rawDocs = payload.collections[colName];
      const docs = Array.isArray(rawDocs) ? (rawDocs as Array<Record<string, unknown>>) : [];

      for (const item of docs) {
        const docId = item.id as string;
        currentDocId = docId;
        currentBatchDocIds = undefined;

        if (
          actor.role !== 'owner' &&
          (item.confidentialityLevel === 'owner_only' ||
            item.visibility === 'owner_only' ||
            (typeof item.caseId === 'string' && skippedOwnerOnlyCaseIds.has(item.caseId.trim())))
        ) {
          continue;
        }

        const linkedCaseId = typeof item.caseId === 'string' ? item.caseId.trim() : '';
        if (linkedCaseId || COLLECTIONS_REQUIRING_CASE_ID.has(colName)) {
          const caseExists = linkedCaseId ? await ensureReferencedCaseExists(linkedCaseId) : false;
          if (!caseExists) {
            orphanedBlocked.push({
              collection: colName,
              docId,
              missingCaseId: linkedCaseId || '(مفقود)',
            });
            continue;
          }
        }

        const linkedClientId = typeof item.clientId === 'string' ? item.clientId.trim() : '';
        if (linkedClientId) {
          const clientExists = await ensureReferencedClientExists(linkedClientId);
          if (!clientExists) {
            orphanedBlocked.push({
              collection: colName,
              docId,
              missingCaseId: linkedCaseId,
              missingClientId: linkedClientId,
            });
          }
        }
      }
    }

    if (orphanedBlocked.length > 0) {
      currentDocId = orphanedBlocked[0].docId;
      currentCollection = orphanedBlocked[0].collection;
      currentBatchDocIds = undefined;
      throw new Error(
        `تم منع كتابة جميع سجلات المرحلة الثالثة لاكتشاف ${orphanedBlocked.length} سجل تابع يشير إلى قضايا أو موكلين غير موجودين في قاعدة البيانات — لم يُكتَب أي سجل تابع.`
      );
    }

    // PHASE 3 WRITE: Restore verified case-linked child collections
    for (const colName of PHASE3_CASE_LINKED_COLLECTIONS) {
      currentCollection = colName;
      const rawDocs = payload.collections[colName];
      const docs = Array.isArray(rawDocs) ? (rawDocs as Array<Record<string, unknown>>) : [];
      const stats = perCollectionMap.get(colName)!;

      if (actor.role !== 'owner' && colName === 'financial_entries') {
        for (const item of docs) {
          const docId = item.id as string;
          stats.skippedExisting += 1;
          skippedExistingCount += 1;
          remainingIdsByCollection[colName].delete(docId);
        }
        continue;
      }

      for (let i = 0; i < docs.length; i += 200) {
        const slice = docs.slice(i, i + 200);
        const batch = writeBatch(firestoreInstance);
        let batchOps = 0;
        const batchPendingIds: Array<{ id: string; op: 'created' | 'merged' }> = [];

        for (const item of slice) {
          const docId = item.id as string;
          currentDocId = docId;
          currentBatchDocIds = undefined;

          if (
            actor.role !== 'owner' &&
            (item.confidentialityLevel === 'owner_only' ||
              item.visibility === 'owner_only' ||
              (typeof item.caseId === 'string' && skippedOwnerOnlyCaseIds.has(item.caseId.trim())))
          ) {
            stats.skippedExisting += 1;
            skippedExistingCount += 1;
            remainingIdsByCollection[colName].delete(docId);
            continue;
          }

          const targetRef = doc(firestoreInstance, colName, docId);
          const existingSnap = await getDoc(targetRef);
          const exists = existingSnap.exists();

          if (exists) {
            recordExistingComparison(colName, docId, existingSnap.data() as Record<string, unknown>, item);
          }

          // `case_timeline` is strictly append-only in firestore.rules (`allow update: if false`)
          if (exists && (mode === 'skip_existing' || colName === 'case_timeline')) {
            stats.skippedExisting += 1;
            skippedExistingCount += 1;
            remainingIdsByCollection[colName].delete(docId);
            continue;
          }

          // `case_notes` non-owner updates are restricted to the original author with identical visibility
          if (
            actor.role !== 'owner' &&
            colName === 'case_notes' &&
            exists &&
            (existingSnap.data()?.createdBy !== actor.uid ||
              existingSnap.data()?.visibility !== item.visibility)
          ) {
            stats.skippedExisting += 1;
            skippedExistingCount += 1;
            remainingIdsByCollection[colName].delete(docId);
            continue;
          }

          const revived = reviveBackupDocumentForCollection(colName, item, actor.uid);
          if (
            (colName === 'hearings' ||
              colName === 'procedures' ||
              colName === 'judgments' ||
              colName === 'case_notes' ||
              colName === 'case_timeline' ||
              colName === 'tasks') &&
            revived.caseConfidentialityLevel !== 'normal' &&
            revived.caseConfidentialityLevel !== 'restricted' &&
            revived.caseConfidentialityLevel !== 'owner_only'
          ) {
            if (typeof revived.caseId === 'string' && revived.caseId.trim()) {
              const backupCase = (payload.collections.cases ?? []).find((c) => c.id === revived.caseId);
              const backupConf = backupCase?.confidentialityLevel;
              if (backupConf === 'normal' || backupConf === 'restricted' || backupConf === 'owner_only') {
                revived.caseConfidentialityLevel = backupConf;
              } else {
                revived.caseConfidentialityLevel = await resolveCaseConfidentialityLevel(revived.caseId);
              }
            } else if (colName === 'tasks') {
              revived.caseConfidentialityLevel = 'normal';
            }
          }
          if (actor.role !== 'owner') {
            if (colName === 'tasks') {
              if (exists && typeof existingSnap.data()?.assignedByUserId === 'string') {
                revived.assignedByUserId = existingSnap.data()!.assignedByUserId;
              } else if (!exists) {
                revived.assignedByUserId = actor.uid;
              }
            } else if (colName !== 'case_timeline') {
              if (exists && typeof existingSnap.data()?.createdBy === 'string') {
                revived.createdBy = existingSnap.data()!.createdBy;
              } else if (!exists) {
                revived.createdBy = actor.uid;
              }
            }
          }
          batch.set(targetRef, stripUndefined(revived), exists ? { merge: true } : {});
          batchOps += 1;
          batchPendingIds.push({ id: docId, op: exists ? 'merged' : 'created' });
        }

        if (batchOps > 0) {
          // Do NOT blame the last doc in a multi-doc batch if commit fails!
          currentBatchDocIds = batchPendingIds.map((e) => e.id);
          currentDocId = batchPendingIds.length === 1 ? batchPendingIds[0].id : undefined;
          await batch.commit();
          currentBatchDocIds = undefined;

          for (const entry of batchPendingIds) {
            if (entry.op === 'merged') {
              stats.merged += 1;
              mergedCount += 1;
            } else {
              stats.created += 1;
              createdCount += 1;
            }
            restoredIdsByCollection[colName].push(entry.id);
            remainingIdsByCollection[colName].delete(entry.id);
          }
        }
      }
    }

    // PHASE 4: Restore office_settings/primary last (Admin/owner only, stripping legacy sensitive backup fields)
    currentPhase = 'office_settings';
    currentCollection = 'office_settings';
    currentDocId = 'primary';
    currentBatchDocIds = undefined;
    let officeSettingsRestored = false;
    if (actor.role === 'owner' && payload.officeSettings && typeof payload.officeSettings === 'object') {
      const settingsRef = doc(firestoreInstance, 'office_settings', 'primary');
      const existingSettingsSnap = await getDoc(settingsRef);
      if (!existingSettingsSnap.exists() || mode === 'merge_existing') {
        const settingsCopy = reviveSerializedValue(payload.officeSettings) as Record<string, unknown>;
        delete settingsCopy.id;
        for (const legacyKey of LEGACY_OFFICE_SETTINGS_SENSITIVE_BACKUP_KEYS) {
          delete settingsCopy[legacyKey];
        }
        settingsCopy.updatedAt = serverTimestamp();
        settingsCopy.updatedBy = actor.uid;
        await setDoc(
          settingsRef,
          stripUndefined(settingsCopy),
          existingSettingsSnap.exists() ? { merge: true } : {}
        );
        officeSettingsRestored = true;
      }
    }

    const totalProcessed = createdCount + mergedCount + skippedExistingCount;
    const restoredAt = new Date().toISOString();
    const localAttachmentRefsCount = inspectBackupLocalAttachmentRefs(
      payload.collections.documents as Array<Record<string, unknown>> | undefined
    ).length;

    if (!options?.skipAudit) {
      // Log ONLY aggregate counts (NEVER raw sensitive field values) into audit_logs
      const conflictNote =
        divergentExistingCount > 0
          ? `، سجلات موجودة مختلفة المحتوى: ${divergentExistingCount}`
          : '';
      await logAuditToDb(
        firestoreInstance,
        actor,
        'restore',
        'backup_restore',
        'primary',
        `استعادة نسخة احتياطية (${mode === 'skip_existing' ? 'حماية السجلات الحالية' : 'دمج'}): إنشاء ${createdCount}، دمج ${mergedCount}، تخطي ${skippedExistingCount}${conflictNote}`
      );
    }

    return {
      mode,
      restoredAt,
      totalProcessed,
      createdCount,
      mergedCount,
      skippedExistingCount,
      missingCount: createdCount,
      identicalExistingCount,
      divergentExistingCount,
      conflictingDocumentIds: allConflictingIds,
      differingFieldNames: Array.from(allDifferingFieldSet).sort(),
      conflicts: allConflicts,
      reconciledPartyCount,
      orphanedBlockedCount: 0,
      localAttachmentRefsCount,
      officeSettingsRestored,
      perCollection: RESTORABLE_BACKUP_COLLECTIONS.map((c) => perCollectionMap.get(c)!),
    };
  } catch (err) {
    const safeReason = sanitizeBackupErrorMessage(
      err,
      'توقّفت عملية الاستعادة في منتصف التنفيذ قبل اكتمال جميع السجلات.'
    );
    const partialReport = buildPartialReport(safeReason);

    if (!options?.skipAudit) {
      await logAuditToDb(
        firestoreInstance,
        actor,
        'restore',
        'backup_restore',
        currentDocId || 'partial',
        `توقف استعادة جزئية في مرحلة (${currentPhase}/${currentCollection}): إنشاء ${createdCount}، دمج ${mergedCount}، تخطي ${skippedExistingCount} — ${safeReason}`
      );
    }

    throw new BackupRestorePartialError(
      `توقّفت الاستعادة جزئياً عند (${currentCollection}${currentDocId ? `/${currentDocId}` : ''}): ${safeReason} — يمكنك الاستئناف بأمان بوضع حماية السجلات الحالية (skip_existing).`,
      partialReport
    );
  }
}

// ============================================================================
// COMPLETE UNIFIED BACKUP & RESTORE (V3: ALL Firestore + IndexedDB Attachments)
// ============================================================================

async function readBlobToUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(new Error('تعذّرت قراءة بيانات المرفق الثنائية.'));
    reader.readAsArrayBuffer(blob);
  });
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Reads ALL local binary attachments from the browser IndexedDB store (or an
 * injected test store) into Uint8Array inputs for V3 complete backup creation.
 */
export async function readAllBinaryAttachmentsForBackup(
  store: LocalAttachmentVaultStore = defaultIndexedDbVaultStore
): Promise<RawBinaryAttachmentInput[]> {
  const stored = await store.listAll();
  const out: RawBinaryAttachmentInput[] = [];
  for (let i = 0; i < stored.length; i += 1) {
    const item = stored[i];
    if (i > 0 && i % 5 === 0) {
      await yieldToMainThread();
    }
    const bytes = await readBlobToUint8Array(item.blob);
    out.push({
      id: item.id,
      name: item.name,
      mimeType: item.mimeType || item.blob.type || 'application/octet-stream',
      sizeBytes: typeof item.sizeBytes === 'number' ? item.sizeBytes : bytes.byteLength,
      savedAt: item.savedAt || new Date().toISOString(),
      bytes,
    });
  }
  return out;
}

/**
 * Exports ALL Firestore collections directly from Firestore under live `firestore.rules`
 * (strictly Owner-only), including:
 * - office_settings/primary
 * - users, user_invites
 * - all 12 legal collections (clients, opponents, cases, hearings, procedures,
 *   documents, judgments, case_notes, case_timeline, power_of_attorneys, tasks, financial_entries)
 * - ai_interactions, audit_logs
 * - party_assignment_ledgers (fetched via single-doc `getDoc` per party so `allow list: if false`
 *   in SEC-02 remains 100% enforced and unweakened!)
 */
export async function exportCompleteBackupSourceFromDb(
  actor: UserProfile,
  firestoreInstance: Firestore = db
): Promise<CreateBackupSourceData> {
  assertOwnerBackupAuthority(actor, 'backup');

  const base = await exportFreshBackupSourceFromDb(actor, firestoreInstance);
  await yieldToMainThread();

  const isOwnerActor = actor.role === 'owner';
  const [aiInteractions, auditLogs] = await Promise.all([
    fetchCollectionFromDb<AiInteraction>(
      firestoreInstance,
      'ai_interactions',
      isOwnerActor ? [] : [where('userId', '==', actor.uid)]
    ),
    isOwnerActor
      ? fetchCollectionFromDb<AuditLog>(firestoreInstance, 'audit_logs', [])
      : Promise.resolve([] as AuditLog[]),
  ]);

  // Fetch `party_assignment_ledgers` via single-doc `getDoc` (preserving `allow list: if false`!)
  const partyRefs: PartyRef[] = [];
  for (const c of base.clients) {
    if (typeof (c as { id?: unknown }).id === 'string' && (c as { id: string }).id) {
      partyRefs.push({ collection: 'clients', id: (c as { id: string }).id });
    }
  }
  for (const o of base.opponents) {
    if (typeof (o as { id?: unknown }).id === 'string' && (o as { id: string }).id) {
      partyRefs.push({ collection: 'opponents', id: (o as { id: string }).id });
    }
  }
  for (const p of base.poas) {
    if (typeof (p as { id?: unknown }).id === 'string' && (p as { id: string }).id) {
      partyRefs.push({ collection: 'power_of_attorneys', id: (p as { id: string }).id });
    }
  }

  const partyAssignmentLedgers: Array<Record<string, unknown>> = [];
  for (let i = 0; i < partyRefs.length; i += 20) {
    const chunk = partyRefs.slice(i, i + 20);
    const snaps = await Promise.all(
      chunk.map((ref) =>
        getDoc(doc(firestoreInstance, PARTY_ASSIGNMENT_LEDGERS_COLLECTION, makePartyLedgerId(ref)))
      )
    );
    for (const snap of snaps) {
      if (snap.exists()) {
        partyAssignmentLedgers.push({ id: snap.id, ...snap.data() });
      }
    }
    if (i + 20 < partyRefs.length) {
      await yieldToMainThread();
    }
  }

  return {
    ...base,
    aiInteractions: aiInteractions as unknown as Array<Record<string, unknown>>,
    auditLogs: auditLogs as unknown as Array<Record<string, unknown>>,
    partyAssignmentLedgers,
  };
}

/**
 * Loads recent backup run execution records from `backup_runs`.
 */
export async function loadRecentBackupRuns(
  actor: UserProfile,
  maxCount = 15,
  firestoreInstance: Firestore = db
): Promise<BackupRunRecord[]> {
  if (!hasBackupAuthority(actor)) {
    return [];
  }
  const safeLimit = Math.max(1, maxCount);
  const rows = await fetchBoundedCollectionFromDb<BackupRunRecord>(firestoreInstance, 'backup_runs', [
    orderBy('startedAtMs', 'desc'),
    limit(safeLimit),
  ]);
  return rows.sort((a, b) => (b.startedAtMs ?? 0) - (a.startedAtMs ?? 0)).slice(0, safeLimit);
}

/**
 * Builds ONE complete unified encrypted V3 backup file containing ALL Firestore
 * collections + ALL IndexedDB binary attachments, verifies SHA-256 + round-trip
 * decryption + binary completeness, and returns the verified artifact.
 *
 * NOTE: Operational status promotion (`office_backup_status/primary` + `backup_runs`)
 * is handled atomically by `autoDailyBackupManager.ts` (or directly if `updatePrimaryStatus: true`).
 */
export async function buildCompleteBackupFile(
  actor: UserProfile,
  passphrase: string,
  options?: {
    dbInstance?: Firestore;
    attachmentsStore?: LocalAttachmentVaultStore;
    mode?: BackupMode;
    backupId?: string;
    backupDateAmman?: string;
    startedAt?: string;
    exportedAt?: string;
    kdfIterations?: number;
    skipAudit?: boolean;
    updatePrimaryStatus?: boolean;
  }
): Promise<CreatedCompleteBackupArtifact> {
  assertOwnerBackupAuthority(actor, 'backup');
  const firestoreInstance = options?.dbInstance ?? db;
  const attachmentsStore = options?.attachmentsStore ?? defaultIndexedDbVaultStore;
  const mode: BackupMode = options?.mode ?? 'manual';

  const sourceData = await exportCompleteBackupSourceFromDb(actor, firestoreInstance);
  await yieldToMainThread();
  const binaryAttachments = await readAllBinaryAttachmentsForBackup(attachmentsStore);
  await yieldToMainThread();

  const exportedAt = options?.exportedAt ?? new Date().toISOString();
  const backupDateAmman = options?.backupDateAmman ?? formatAmmanDateKey(exportedAt);
  const backupId = options?.backupId ?? generateBackupId(backupDateAmman);

  const artifact = await createVerifiedCompleteBackup({
    actor,
    data: sourceData,
    binaryAttachments,
    passphrase,
    mode,
    backupId,
    backupDateAmman,
    startedAt: options?.startedAt ?? exportedAt,
    exportedAt,
    kdfIterations: options?.kdfIterations,
  });

  if (options?.updatePrimaryStatus) {
    try {
      const completedAtMs = Date.parse(artifact.exportedAt) || Date.now();
      await setDoc(
        doc(firestoreInstance, 'office_backup_status', 'primary'),
        {
          lastBackupAt: artifact.exportedAt,
          lastBackupStatus: 'success',
          lastBackupMode: mode,
          lastBackupFileName: artifact.fileName.slice(0, 180),
          lastBackupChecksum: artifact.payloadSha256.slice(0, 64),
          lastBackupRecordCount: artifact.totalAllFirestoreDocs,
          lastBackupError: '',
          storageTargetKind: 'browser_local_encrypted',
          storageLocationHint: 'نسخة كاملة مشفّرة ومحقّقة (Firestore + المرفقات الثنائية)',
          approvedBackupId: artifact.backupId,
          approvedBackupDateAmman: artifact.backupDateAmman,
          approvedCompletedAtMs: completedAtMs,
          approvedCompletedAtIso: artifact.exportedAt,
          approvedChecksum: artifact.payloadSha256,
          approvedEnvelopeSha256: artifact.envelopeSha256,
          approvedFileName: artifact.fileName.slice(0, 180),
          approvedRecordCount: artifact.totalAllFirestoreDocs,
          approvedAttachmentCount: artifact.attachmentsCount,
          approvedTotalBytes: artifact.attachmentsTotalBytes,
          approvedAppVersion: artifact.appVersion,
          approvedSchemaVersion: artifact.schemaVersion,
          approvedMode: mode,
          lastAttemptBackupId: artifact.backupId,
          lastAttemptDateAmman: artifact.backupDateAmman,
          lastAttemptStartedAt: options?.startedAt ?? artifact.exportedAt,
          lastAttemptFinishedAt: artifact.exportedAt,
          lastAttemptStatus: 'verified_approved',
          lastAttemptMode: mode,
          updatedAt: serverTimestamp(),
          updatedBy: actor.uid,
        },
        { merge: true }
      );
    } catch (err) {
      console.warn('Complete backup primary status update warning:', err);
    }
  }

  if (!options?.skipAudit) {
    await logAuditToDb(
      firestoreInstance,
      actor,
      'backup',
      'office_backup_status',
      'primary',
      `إنشاء نسخة احتياطية كاملة مشفّرة ومحقّقة (${artifact.totalAllFirestoreDocs} سجل Firestore + ${artifact.attachmentsCount} مرفق ثنائي — ${artifact.fileName})`
    );
  }

  return artifact;
}

export interface CompleteRestoreAttachmentPreview {
  includesBinaryAttachments: boolean;
  totalInBackup: number;
  totalBytesInBackup: number;
  newCount: number;
  identicalExistingCount: number;
  conflictingExistingCount: number;
  conflictingAttachmentIds: string[];
  referencedInFirestoreCount: number;
}

export interface CompleteRestoreExtraCollectionsPreview {
  usersInBackup: number;
  usersNew: number;
  usersExisting: number;
  invitesInBackup: number;
  invitesNew: number;
  invitesExisting: number;
  aiInteractionsInBackup: number;
  aiInteractionsNew: number;
  aiInteractionsExisting: number;
  auditLogsInBackup: number;
  auditLogsNew: number;
  auditLogsExisting: number;
  partyLedgersInBackup: number;
}

export interface CompleteRestorePreview extends RestorePreview {
  format: string;
  schemaVersion: string;
  appVersion?: string;
  backupId?: string;
  backupDateAmman?: string;
  extraCollections: CompleteRestoreExtraCollectionsPreview;
  attachments: CompleteRestoreAttachmentPreview;
  authScopeNoticeAr: string;
}

/**
 * Computes a complete read-only preview of BOTH Firestore collections (core legal +
 * users/invites/ai_interactions/audit_logs/ledgers) AND embedded IndexedDB binary
 * attachments BEFORE the admin confirms execution.
 */
export async function previewCompleteRestoreImpact(
  actor: UserProfile,
  verifiedBackup: VerifiedBackupResult,
  options?: {
    dbInstance?: Firestore;
    attachmentsStore?: LocalAttachmentVaultStore;
  }
): Promise<CompleteRestorePreview> {
  assertOwnerBackupAuthority(actor, 'restore');
  const firestoreInstance = options?.dbInstance ?? db;
  const attachmentsStore = options?.attachmentsStore ?? defaultIndexedDbVaultStore;

  const basePreview = await previewRestoreImpact(actor, verifiedBackup.payload, firestoreInstance);
  const payload = verifiedBackup.payload;

  const usersArr = Array.isArray(payload.teamMetadataSnapshot?.users)
    ? payload.teamMetadataSnapshot.users
    : [];
  const invitesArr = Array.isArray(payload.teamMetadataSnapshot?.invites)
    ? payload.teamMetadataSnapshot.invites
    : [];
  const aiArr = Array.isArray(payload.extraCollections?.ai_interactions)
    ? payload.extraCollections.ai_interactions
    : [];
  const auditArr = Array.isArray(payload.extraCollections?.audit_logs)
    ? payload.extraCollections.audit_logs
    : [];
  const ledgersArr = Array.isArray(payload.extraCollections?.party_assignment_ledgers)
    ? payload.extraCollections.party_assignment_ledgers
    : [];

  const countExisting = async (col: string, rows: Array<Record<string, unknown>>, idKey: 'id' | 'uid' | 'email') => {
    let existing = 0;
    let fresh = 0;
    const validIds: string[] = [];
    for (const row of rows) {
      const rawId =
        typeof row.id === 'string' && row.id.trim()
          ? row.id.trim()
          : typeof row[idKey] === 'string'
            ? String(row[idKey]).trim()
            : '';
      if (rawId) validIds.push(rawId);
    }
    // Chunked parallel existence lookups instead of sequential N+1 round-trips
    const READ_CHUNK_SIZE = 25;
    for (let i = 0; i < validIds.length; i += READ_CHUNK_SIZE) {
      const chunk = validIds.slice(i, i + READ_CHUNK_SIZE);
      const snaps = await Promise.all(chunk.map((rawId) => getDoc(doc(firestoreInstance, col, rawId))));
      for (const snap of snaps) {
        if (snap.exists()) existing += 1;
        else fresh += 1;
      }
    }
    return { existing, fresh };
  };

  const isOwnerActor = actor.role === 'owner';
  const [usersStats, invitesStats, aiStats, auditStats] = await Promise.all([
    countExisting('users', usersArr, 'uid'),
    isOwnerActor ? countExisting('user_invites', invitesArr, 'email') : Promise.resolve({ existing: 0, fresh: 0 }),
    countExisting(
      'ai_interactions',
      isOwnerActor ? aiArr : aiArr.filter((row) => row.userId === actor.uid),
      'id'
    ),
    isOwnerActor ? countExisting('audit_logs', auditArr, 'id') : Promise.resolve({ existing: 0, fresh: 0 }),
  ]);

  // Preview embedded IndexedDB binary attachments
  let attNew = 0;
  let attIdentical = 0;
  let attConflicting = 0;
  const conflictingAttachmentIds: string[] = [];

  if (verifiedBackup.includesBinaryAttachments && verifiedBackup.decodedAttachments) {
    for (const [attId, entry] of verifiedBackup.decodedAttachments.entries()) {
      const existingLocal = await attachmentsStore.getById(attId);
      if (!existingLocal) {
        attNew += 1;
      } else {
        const existingBytes = await readBlobToUint8Array(existingLocal.blob);
        const existingSha = await sha256BytesHex(existingBytes);
        if (existingSha === entry.meta.sha256) {
          attIdentical += 1;
        } else {
          attConflicting += 1;
          conflictingAttachmentIds.push(attId);
        }
      }
    }
  }

  return {
    ...basePreview,
    format: verifiedBackup.format,
    schemaVersion: verifiedBackup.schemaVersion,
    appVersion: verifiedBackup.appVersion,
    backupId: verifiedBackup.backupId,
    backupDateAmman: verifiedBackup.backupDateAmman,
    extraCollections: {
      usersInBackup: usersArr.length,
      usersNew: usersStats.fresh,
      usersExisting: usersStats.existing,
      invitesInBackup: invitesArr.length,
      invitesNew: invitesStats.fresh,
      invitesExisting: invitesStats.existing,
      aiInteractionsInBackup: aiArr.length,
      aiInteractionsNew: aiStats.fresh,
      aiInteractionsExisting: aiStats.existing,
      auditLogsInBackup: auditArr.length,
      auditLogsNew: auditStats.fresh,
      auditLogsExisting: auditStats.existing,
      partyLedgersInBackup: ledgersArr.length,
    },
    attachments: {
      includesBinaryAttachments: verifiedBackup.includesBinaryAttachments,
      totalInBackup: verifiedBackup.attachmentsCount,
      totalBytesInBackup: verifiedBackup.attachmentsTotalBytes,
      newCount: attNew,
      identicalExistingCount: attIdentical,
      conflictingExistingCount: attConflicting,
      conflictingAttachmentIds,
      referencedInFirestoreCount: basePreview.localAttachmentRefsCount,
    },
    authScopeNoticeAr: payload.authScopeNoticeAr || FIREBASE_AUTH_BACKUP_SCOPE_NOTICE_AR,
  };
}

export interface CompleteRestoreResult extends RestoreReport {
  usersRestored: number;
  usersSkipped: number;
  invitesRestored: number;
  invitesSkipped: number;
  aiInteractionsRestored: number;
  aiInteractionsSkipped: number;
  auditLogsRestored: number;
  auditLogsSkipped: number;
  attachmentsReport: AttachmentsVaultImportReport;
  authScopeNoticeAr: string;
}

const ALLOWED_USER_PROFILE_RESTORE_KEYS = new Set([
  'uid',
  'email',
  'fullName',
  'role',
  'professionalRank',
  'scope',
  'isActive',
  'barNumber',
  'phone',
  'canExport',
  'canUseAi',
  'canViewFinancials',
  'canManageBackups',
  'createdAt',
  'updatedAt',
]);

const ALLOWED_USER_INVITE_RESTORE_KEYS = new Set([
  'email',
  'fullName',
  'role',
  'professionalRank',
  'scope',
  'isActive',
  'canExport',
  'canUseAi',
  'canViewFinancials',
  'canManageBackups',
  'invitedBy',
  'createdAt',
]);

const ALLOWED_AI_INTERACTION_RESTORE_KEYS = new Set([
  'userId',
  'userName',
  'userRole',
  'taskType',
  'caseId',
  'piiRedacted',
  'explicitConsentConfirmed',
  'promptSummary',
  'responseDraftMarkdown',
  'isUnverifiedDraft',
  'restoredByActorId',
  'createdAt',
]);

const ALLOWED_AUDIT_LOG_RESTORE_KEYS = new Set([
  'actorId',
  'actorEmail',
  'actorName',
  'actorRole',
  'action',
  'resourceType',
  'resourceId',
  'summaryAr',
  'restoredByActorId',
  'timestamp',
]);

function pickAllowedKeys(
  raw: Record<string, unknown>,
  allowedKeys: Set<string>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (allowedKeys.has(k) && v !== undefined) {
      out[k] = reviveSerializedValue(v);
    }
  }
  return out;
}

/**
 * Executes a complete unified restore of ALL Firestore collections (legal collections,
 * SEC-02 party ledgers, office_settings, users profiles, user_invites, ai_interactions,
 * audit_logs) AND ALL embedded IndexedDB binary attachments with byte-for-byte SHA-256
 * read-back verification and safe mid-process interruption recovery.
 */
export async function restoreCompleteBackup(
  actor: UserProfile,
  verifiedBackup: VerifiedBackupResult,
  options?: {
    mode?: RestoreMode;
    dbInstance?: Firestore;
    attachmentsStore?: LocalAttachmentVaultStore;
    skipAudit?: boolean;
    onBeforeCaseRestore?: (caseId: string, index: number) => Promise<void> | void;
    onBeforeAttachmentWrite?: (attachmentId: string, index: number) => Promise<void> | void;
  }
): Promise<CompleteRestoreResult> {
  assertOwnerBackupAuthority(actor, 'restore');
  const firestoreInstance = options?.dbInstance ?? db;
  const attachmentsStore = options?.attachmentsStore ?? defaultIndexedDbVaultStore;
  const mode: RestoreMode = options?.mode ?? 'skip_existing';
  const payload = verifiedBackup.payload;

  // Phases 1-4: Core legal collections + SEC-02 party_assignment_ledgers + office_settings
  const baseResult = await restoreBackupPayload(actor, payload, {
    mode,
    dbInstance: firestoreInstance,
    skipAudit: true,
    onBeforeCaseRestore: options?.onBeforeCaseRestore,
  });

  // Phase 4b: Restore team metadata (users & user_invites) + ai_interactions + audit_logs
  const isOwnerActor = actor.role === 'owner';
  let usersRestored = 0;
  let usersSkipped = 0;
  const usersArr = Array.isArray(payload.teamMetadataSnapshot?.users)
    ? payload.teamMetadataSnapshot.users
    : [];
  for (const rawUser of usersArr) {
    if (!isOwnerActor) {
      usersSkipped += 1;
      continue;
    }
    const uid =
      typeof rawUser.uid === 'string' && rawUser.uid.trim()
        ? rawUser.uid.trim()
        : typeof rawUser.id === 'string' && rawUser.id.trim()
          ? rawUser.id.trim()
          : '';
    if (!uid || !isValidFirestoreDocId(uid)) continue;
    // Never overwrite or accidentally demote/deactivate the active Owner executing the restore
    if (uid === actor.uid) {
      usersSkipped += 1;
      continue;
    }
    const targetRef = doc(firestoreInstance, 'users', uid);
    const existing = await getDoc(targetRef);
    if (existing.exists() && mode === 'skip_existing') {
      usersSkipped += 1;
      continue;
    }
    const cleanUser = pickAllowedKeys(rawUser, ALLOWED_USER_PROFILE_RESTORE_KEYS);
    cleanUser.uid = uid;
    if (!cleanUser.createdAt) cleanUser.createdAt = serverTimestamp();
    cleanUser.updatedAt = serverTimestamp();
    await setDoc(targetRef, stripUndefined(cleanUser), existing.exists() ? { merge: true } : {});
    usersRestored += 1;
  }

  let invitesRestored = 0;
  let invitesSkipped = 0;
  const invitesArr = Array.isArray(payload.teamMetadataSnapshot?.invites)
    ? payload.teamMetadataSnapshot.invites
    : [];
  for (const rawInvite of invitesArr) {
    if (!isOwnerActor) {
      invitesSkipped += 1;
      continue;
    }
    const inviteId =
      typeof rawInvite.id === 'string' && rawInvite.id.trim()
        ? rawInvite.id.trim()
        : typeof rawInvite.email === 'string' && rawInvite.email.trim()
          ? rawInvite.email.trim().toLowerCase()
          : '';
    if (
      !inviteId ||
      inviteId.length > 160 ||
      inviteId.includes('/') ||
      inviteId.includes('\\') ||
      inviteId === '.' ||
      inviteId === '..' ||
      inviteId.includes('..')
    ) {
      invitesSkipped += 1;
      continue;
    }
    const targetRef = doc(firestoreInstance, 'user_invites', inviteId);
    const existing = await getDoc(targetRef);
    if (existing.exists() && mode === 'skip_existing') {
      invitesSkipped += 1;
      continue;
    }
    const cleanInvite = pickAllowedKeys(rawInvite, ALLOWED_USER_INVITE_RESTORE_KEYS);
    if (!cleanInvite.invitedBy || typeof cleanInvite.invitedBy !== 'string') {
      cleanInvite.invitedBy = actor.uid;
    }
    if (!cleanInvite.createdAt) cleanInvite.createdAt = serverTimestamp();
    await setDoc(targetRef, stripUndefined(cleanInvite), existing.exists() ? { merge: true } : {});
    invitesRestored += 1;
  }

  // `ai_interactions` is append-only (`allow update: if false`)
  let aiInteractionsRestored = 0;
  let aiInteractionsSkipped = 0;
  const aiArr = Array.isArray(payload.extraCollections?.ai_interactions)
    ? payload.extraCollections.ai_interactions
    : [];
  for (const rawAi of aiArr) {
    if (!isOwnerActor && rawAi.userId !== actor.uid) {
      aiInteractionsSkipped += 1;
      continue;
    }
    const docId = typeof rawAi.id === 'string' ? rawAi.id.trim() : '';
    if (!docId || !isValidFirestoreDocId(docId)) continue;
    const targetRef = doc(firestoreInstance, 'ai_interactions', docId);
    const existing = await getDoc(targetRef);
    if (existing.exists()) {
      aiInteractionsSkipped += 1;
      continue;
    }
    const cleanAi = pickAllowedKeys(rawAi, ALLOWED_AI_INTERACTION_RESTORE_KEYS);
    if (cleanAi.userId !== actor.uid || cleanAi.userRole !== actor.role) {
      cleanAi.restoredByActorId = actor.uid;
    } else {
      delete cleanAi.restoredByActorId;
    }
    if (!cleanAi.createdAt) cleanAi.createdAt = serverTimestamp();
    await setDoc(targetRef, stripUndefined(cleanAi));
    aiInteractionsRestored += 1;
  }

  // `audit_logs` is append-only (`allow update: if false`)
  let auditLogsRestored = 0;
  let auditLogsSkipped = 0;
  const auditArr = Array.isArray(payload.extraCollections?.audit_logs)
    ? payload.extraCollections.audit_logs
    : [];
  for (const rawAudit of auditArr) {
    if (!isOwnerActor) {
      auditLogsSkipped += 1;
      continue;
    }
    const docId = typeof rawAudit.id === 'string' ? rawAudit.id.trim() : '';
    if (!docId || !isValidFirestoreDocId(docId)) continue;
    const targetRef = doc(firestoreInstance, 'audit_logs', docId);
    const existing = await getDoc(targetRef);
    if (existing.exists()) {
      auditLogsSkipped += 1;
      continue;
    }
    const cleanAudit = pickAllowedKeys(rawAudit, ALLOWED_AUDIT_LOG_RESTORE_KEYS);
    // Mark historical audit log restoration transparently with `restoredByActorId: actor.uid`
    cleanAudit.restoredByActorId = actor.uid;
    if (!cleanAudit.timestamp) cleanAudit.timestamp = serverTimestamp();
    await setDoc(targetRef, stripUndefined(cleanAudit));
    auditLogsRestored += 1;
  }

  // Phase 5: Restore ALL embedded binary attachments into IndexedDB with read-back SHA-256 verification
  const attachmentsReport: AttachmentsVaultImportReport = {
    importedCount: 0,
    skippedExistingCount: 0,
    identicalSkippedCount: 0,
    conflictingCount: 0,
    verifiedBytesTotal: 0,
    importedIds: [],
    skippedIds: [],
    identicalSkippedIds: [],
    conflictingIds: [],
  };

  if (verifiedBackup.includesBinaryAttachments && verifiedBackup.decodedAttachments) {
    const entries = Array.from(verifiedBackup.decodedAttachments.entries());
    const remainingIds = new Set<string>(entries.map(([id]) => id));

    for (let idx = 0; idx < entries.length; idx += 1) {
      const [attId, { meta, bytes }] = entries[idx];
      try {
        const existingLocal = await attachmentsStore.getById(attId);
        if (existingLocal) {
          const existingBytes = await readBlobToUint8Array(existingLocal.blob);
          const existingSha = await sha256BytesHex(existingBytes);
          attachmentsReport.skippedExistingCount += 1;
          attachmentsReport.skippedIds.push(attId);
          if (existingSha === meta.sha256) {
            attachmentsReport.identicalSkippedCount += 1;
            attachmentsReport.identicalSkippedIds.push(attId);
          } else {
            // Never overwrite a conflicting local file silently
            attachmentsReport.conflictingCount += 1;
            attachmentsReport.conflictingIds.push(attId);
          }
          remainingIds.delete(attId);
          continue;
        }

        if (options?.onBeforeAttachmentWrite) {
          await options.onBeforeAttachmentWrite(attId, idx);
        }

        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const blob = new Blob([copy], { type: meta.mimeType || 'application/octet-stream' });

        await attachmentsStore.put({
          id: attId,
          name: meta.name,
          mimeType: meta.mimeType || 'application/octet-stream',
          sizeBytes: meta.sizeBytes,
          savedAt: meta.savedAt,
          blob,
        });

        // Mandatory read-back byte-for-byte SHA-256 verification!
        const readBack = await attachmentsStore.getById(attId);
        if (!readBack) {
          throw new Error('تعذّرت قراءة المرفق بعد كتابته إلى التخزين المحلي للتحقق من سلامته.');
        }
        const readBackBytes = await readBlobToUint8Array(readBack.blob);
        const readBackSha = await sha256BytesHex(readBackBytes);
        if (readBackBytes.byteLength !== meta.sizeBytes || readBackSha !== meta.sha256) {
          throw new Error('فشل التحقق البايتي (SHA-256) للمرفق بعد استعادته محلياً.');
        }

        attachmentsReport.importedCount += 1;
        attachmentsReport.importedIds.push(attId);
        attachmentsReport.verifiedBytesTotal += meta.sizeBytes;
        remainingIds.delete(attId);
      } catch (err) {
        const safeReason = sanitizeBackupErrorMessage(
          err,
          'توقّفت استعادة المرفقات الثنائية في منتصف التنفيذ.'
        );
        throw new AttachmentsVaultPartialImportError(
          `تمت استعادة سجلات Firestore ولكن توقّفت استعادة المرفقات الثنائية عند (${attId}): ${safeReason} — يمكنك إعادة الاستعادة بأمان لاستكمال المرفقات المتبقية دون تكرار.`,
          {
            failedAt: new Date().toISOString(),
            failedId: attId,
            reasonAr: safeReason,
            importedCount: attachmentsReport.importedCount,
            skippedExistingCount: attachmentsReport.skippedExistingCount,
            identicalSkippedCount: attachmentsReport.identicalSkippedCount,
            conflictingCount: attachmentsReport.conflictingCount,
            verifiedBytesTotal: attachmentsReport.verifiedBytesTotal,
            importedIds: [...attachmentsReport.importedIds],
            skippedIds: [...attachmentsReport.skippedIds],
            identicalSkippedIds: [...attachmentsReport.identicalSkippedIds],
            conflictingIds: [...attachmentsReport.conflictingIds],
            remainingIds: Array.from(remainingIds),
            resumable: true,
          }
        );
      }
    }
  }

  if (!options?.skipAudit) {
    await logAuditToDb(
      firestoreInstance,
      actor,
      'restore',
      'backup_restore',
      'primary',
      `استعادة كاملة (${mode === 'skip_existing' ? 'حماية السجلات الحالية' : 'دمج'}): Firestore (${baseResult.createdCount} إنشاء، ${baseResult.mergedCount} دمج، ${usersRestored} مستخدمين، ${invitesRestored} دعوات، ${aiInteractionsRestored} ذكاء، ${auditLogsRestored} تدقيق) + مرفقات (${attachmentsReport.importedCount} مستعادة، ${attachmentsReport.skippedExistingCount} موجودة)`
    );
  }

  return {
    ...baseResult,
    usersRestored,
    usersSkipped,
    invitesRestored,
    invitesSkipped,
    aiInteractionsRestored,
    aiInteractionsSkipped,
    auditLogsRestored,
    auditLogsSkipped,
    attachmentsReport,
    authScopeNoticeAr: payload.authScopeNoticeAr || FIREBASE_AUTH_BACKUP_SCOPE_NOTICE_AR,
  };
}

// ---------------------------------------------------------------------------
// Admin Team Member Offboarding (Live Inventory, Pre-Delete Backup, Handover & Purge)
// ---------------------------------------------------------------------------

export type { OffboardingMode, TransferScopes, UserOffboardingInventory };
export { DEFAULT_TRANSFER_SCOPES };

export interface UserOffboardingResult {
  mode: OffboardingMode;
  transferredCases: number;
  transferredDocuments: number;
  transferredParties: number;
  transferredCaseRecords: number;
  transferredTasksAndFinances: number;
  purgedCases: number;
  purgedDocuments: number;
  purgedOtherRecords: number;
  preservedSharedRecords: number;
  recipientName?: string;
}

const FIRESTORE_BATCH_CHUNK_SIZE = 400;

async function commitBatchedOperations(
  firestoreInstance: Firestore,
  operations: Array<(batch: ReturnType<typeof writeBatch>) => void>
): Promise<void> {
  for (let i = 0; i < operations.length; i += FIRESTORE_BATCH_CHUNK_SIZE) {
    const chunk = operations.slice(i, i + FIRESTORE_BATCH_CHUNK_SIZE);
    const batch = writeBatch(firestoreInstance);
    for (const apply of chunk) {
      apply(batch);
    }
    await batch.commit();
  }
}

export async function loadUserOffboardingInventory(
  actor: UserProfile,
  targetUid: string,
  firestoreInstance: Firestore = db,
  existingBundle?: OfficeDataBundle
): Promise<UserOffboardingInventory> {
  if (!actor || !actor.isActive || actor.role !== 'owner') {
    throw new Error('عملية جرد وإنهاء خدمة الأعضاء محصورة بمدير النظام (Owner) فقط.');
  }

  // Reuse already-loaded slices from the active session bundle to avoid reading all 15+ collections again
  if (existingBundle) {
    const missingSlices: OfficeDataSlice[] = [];
    if (existingBundle.documents.length === 0) missingSlices.push('documents');
    if (existingBundle.caseNotes.length === 0) missingSlices.push('caseNotes');
    const [extra, aiInteractions] = await Promise.all([
      missingSlices.length > 0
        ? loadOfficeDataSlices(actor, missingSlices, { dbInstance: firestoreInstance })
        : Promise.resolve({} as Partial<OfficeDataBundle>),
      fetchCollectionFromDb<AiInteraction>(firestoreInstance, 'ai_interactions', [
        where('userId', '==', targetUid),
      ]).catch(() => [] as AiInteraction[]),
    ]);

    return collectUserOffboardingInventory(targetUid, {
      cases: existingBundle.cases,
      clients: existingBundle.clients,
      opponents: existingBundle.opponents,
      poas: existingBundle.poas,
      documents: extra.documents ?? existingBundle.documents,
      hearings: existingBundle.hearings,
      procedures: existingBundle.procedures,
      judgments: existingBundle.judgments,
      caseNotes: extra.caseNotes ?? existingBundle.caseNotes,
      tasks: existingBundle.tasks,
      financialEntries: existingBundle.financialEntries,
      aiInteractions,
    });
  }

  const [source, aiInteractions] = await Promise.all([
    exportFreshBackupSourceFromDb(actor, firestoreInstance),
    fetchCollectionFromDb<AiInteraction>(firestoreInstance, 'ai_interactions', [
      where('userId', '==', targetUid),
    ]).catch(() => [] as AiInteraction[]),
  ]);

  return collectUserOffboardingInventory(targetUid, {
    cases: source.cases as LegalCase[],
    clients: source.clients as Client[],
    opponents: source.opponents as Opponent[],
    poas: source.poas as PowerOfAttorney[],
    documents: source.documents as LegalDocument[],
    hearings: source.hearings as Hearing[],
    procedures: source.procedures as LegalProcedure[],
    judgments: source.judgments as Judgment[],
    caseNotes: source.caseNotes as CaseNote[],
    tasks: source.tasks as OfficeTask[],
    financialEntries: source.financialEntries as FinancialEntry[],
    aiInteractions,
  });
}

export async function exportUserOffboardingArchive(
  actor: UserProfile,
  departingUser: UserProfile,
  inventory: UserOffboardingInventory,
  passphrase: string
): Promise<{
  fileName: string;
  content: string;
  totalRecords: number;
  attachmentsCount: number;
}> {
  if (!actor || !actor.isActive || actor.role !== 'owner') {
    throw new Error('تصدير أرشيف إنهاء خدمة العضو محصور بمدير النظام (Owner) فقط.');
  }
  const cleanPassphrase = passphrase.trim();
  if (cleanPassphrase.length < 12) {
    throw new Error('لحماية سرية بيانات الموكلين، يجب إدخال كلمة مرور للتشفير لا تقل عن 12 حرفاً.');
  }
  const localAttachments: ExportedAttachmentBlob[] = [];
  const seenAttachmentIds = new Set<string>();

  for (const d of inventory.documents) {
    if (!d.attachmentsJson) continue;
    const metas = parseAttachmentsJson(d.attachmentsJson);
    for (const meta of metas) {
      if (meta.storageKind !== 'local_device' || seenAttachmentIds.has(meta.id)) continue;
      seenAttachmentIds.add(meta.id);
      try {
        const stored = await getLocalAttachment(meta.id);
        if (stored?.blob) {
          const buffer = await stored.blob.arrayBuffer();
          localAttachments.push({
            attachmentId: meta.id,
            documentId: d.id,
            name: stored.name || meta.name,
            mimeType: stored.mimeType || meta.mimeType,
            sizeBytes: stored.sizeBytes || meta.sizeBytes,
            base64Data: bytesToBase64(new Uint8Array(buffer)),
          });
        }
      } catch {
        // Keep metadata record even if local browser blob was stored on another device
      }
    }
  }

  const payload = buildUserOffboardingArchivePayload({
    actor,
    departingUser,
    inventory,
    localAttachments,
  });
  const plainBytes = new TextEncoder().encode(JSON.stringify(payload));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(cleanPassphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const aesKey = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 210000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const cipherBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plainBytes);
  const encryptedEnvelope = {
    schema: 'hamzehlaw_offboarding_archive_v2_encrypted',
    algorithm: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: 210000,
    exportedAt: new Date().toISOString(),
    departingUserName: departingUser.fullName,
    totalRecords: inventory.totalRecords,
    attachmentsCount: localAttachments.length,
    saltBase64: bytesToBase64(salt),
    ivBase64: bytesToBase64(iv),
    ciphertextBase64: bytesToBase64(new Uint8Array(cipherBuffer)),
  };

  const content = JSON.stringify(encryptedEnvelope, null, 2);
  const dateStamp = todayIso();
  const safeEmailPart = departingUser.email.split('@')[0].replace(/[^a-zA-Z0-9_-]/g, '_') || 'member';
  const fileName = `archive_${safeEmailPart}_${dateStamp}.enc.json`;

  await logAudit(
    actor,
    'export',
    'users',
    departingUser.uid,
    `حفظ أرشيف مشفّر قبل حذف العضو ${departingUser.fullName} (${inventory.totalRecords} سجل، ${localAttachments.length} مرفق محلي)`
  );

  return {
    fileName,
    content,
    totalRecords: inventory.totalRecords,
    attachmentsCount: localAttachments.length,
  };
}

export async function decryptUserOffboardingArchive(
  rawJsonText: string,
  passphrase: string
): Promise<{
  departingUserName: string;
  exportedAt: string;
  totalRecords: number;
  attachmentsCount: number;
  payload: Record<string, unknown>;
  prettyJson: string;
}> {
  const cleanPass = passphrase.trim();
  if (cleanPass.length < 12) {
    throw new Error('كلمة مرور فك التشفير يجب أن لا تقل عن 12 حرفاً.');
  }
  let envelope: Record<string, unknown>;
  try {
    envelope = JSON.parse(rawJsonText) as Record<string, unknown>;
  } catch {
    throw new Error('ملف الأرشيف غير صالح (تنسيق JSON تالف).');
  }
  if (envelope.schema !== 'hamzehlaw_offboarding_archive_v2_encrypted') {
    throw new Error('هذا الملف ليس أرشيف عضو مشفّراً بصيغة النظام المعتمدة.');
  }
  const saltB64 = String(envelope.saltBase64 || '');
  const ivB64 = String(envelope.ivBase64 || '');
  const cipherB64 = String(envelope.ciphertextBase64 || '');
  const iterations = Number(envelope.iterations) || 210000;
  if (!saltB64 || !ivB64 || !cipherB64) {
    throw new Error('بيانات التشفير داخل الملف غير مكتملة.');
  }

  const fromB64 = (b64: string) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return bytes;
  };

  try {
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(cleanPass),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    const aesKey = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: fromB64(saltB64), iterations, hash: 'SHA-256' },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    const plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64(ivB64) },
      aesKey,
      fromB64(cipherB64)
    );
    const plainText = new TextDecoder().decode(plainBuffer);
    const payload = JSON.parse(plainText) as Record<string, unknown>;
    return {
      departingUserName: String(envelope.departingUserName || 'عضو سابق'),
      exportedAt: String(envelope.exportedAt || ''),
      totalRecords: Number(envelope.totalRecords || 0),
      attachmentsCount: Number(envelope.attachmentsCount || 0),
      payload,
      prettyJson: JSON.stringify(payload, null, 2),
    };
  } catch {
    throw new Error('تعذّر فك التشفير — تأكد من صحة كلمة المرور المستخدمة عند تصدير هذا الأرشيف.');
  }
}

export async function executeUserOffboarding(params: {
  actor: UserProfile;
  targetUser: UserProfile;
  mode: OffboardingMode;
  recipient?: UserProfile | null;
  transferScopes?: TransferScopes;
  inventory: UserOffboardingInventory;
  firestoreInstance?: Firestore;
}): Promise<UserOffboardingResult> {
  const {
    actor,
    targetUser,
    mode,
    recipient = null,
    transferScopes = DEFAULT_TRANSFER_SCOPES,
    inventory,
    firestoreInstance = db,
  } = params;

  if (!canDeleteTeamMember(actor, targetUser)) {
    throw new Error('لا تملك الصلاحية لحذف هذا الحساب أو أن الحساب محمي من الحذف.');
  }

  const normalizedEmail = targetUser.email.trim().toLowerCase();
  const inviteRef = normalizedEmail ? doc(firestoreInstance, 'user_invites', normalizedEmail) : null;
  const inviteSnap = inviteRef ? await getDoc(inviteRef) : null;

  if (mode === 'transfer') {
    if (!recipient || !recipient.isActive || recipient.uid === targetUser.uid) {
      throw new Error('يُرجى اختيار عضو فعّال آخر لنقل ملكية القضايا والبيانات إليه.');
    }

    let transferredCases = 0;
    let transferredDocuments = 0;
    let transferredParties = 0;
    let transferredCaseRecords = 0;
    let transferredTasksAndFinances = 0;

    if (transferScopes.cases) {
      for (const c of inventory.casesToTransfer) {
        const plan = computeTransferredCaseUpdate(c, targetUser.uid, recipient);
        if (!plan.changed) continue;
        const syncResult = await saveCaseWithPartySync({
          actor,
          caseId: c.id,
          casePayload: plan.casePayload,
          isNew: false,
          previousCaseHint: c,
          nextCaseSnapshot: plan.nextCaseSnapshot,
          auditSummaryAr: `نقل ملكية القضية ${c.caseNumber} من ${targetUser.fullName} إلى ${recipient.fullName}`,
        });
        if (!syncResult.ok) {
          throw new Error(
            syncResult.errorMessageAr ||
              `تعذّر نقل ملكية القضية (${c.caseNumber}) ومزامنة أطرافها.`
          );
        }
        transferredCases += 1;
      }
    }

    const updateOps: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

    if (transferScopes.parties) {
      for (const cl of inventory.clients) {
        if (cl.createdBy !== targetUser.uid) continue;
        transferredParties += 1;
        updateOps.push((batch) =>
          batch.update(doc(firestoreInstance, 'clients', cl.id), {
            createdBy: recipient.uid,
            updatedAt: serverTimestamp(),
          })
        );
      }
      for (const op of inventory.opponents) {
        if (op.createdBy !== targetUser.uid) continue;
        transferredParties += 1;
        updateOps.push((batch) =>
          batch.update(doc(firestoreInstance, 'opponents', op.id), {
            createdBy: recipient.uid,
            updatedAt: serverTimestamp(),
          })
        );
      }
      for (const poa of inventory.poas) {
        if (poa.createdBy !== targetUser.uid) continue;
        transferredParties += 1;
        updateOps.push((batch) =>
          batch.update(doc(firestoreInstance, 'power_of_attorneys', poa.id), {
            createdBy: recipient.uid,
            updatedAt: serverTimestamp(),
          })
        );
      }
    }

    if (transferScopes.documents) {
      for (const d of inventory.documents) {
        const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
        if (d.assignedLawyerId === targetUser.uid) patch.assignedLawyerId = recipient.uid;
        if (d.createdBy === targetUser.uid) patch.createdBy = recipient.uid;
        if (Object.keys(patch).length > 1) {
          transferredDocuments += 1;
          updateOps.push((batch) =>
            batch.update(doc(firestoreInstance, 'documents', d.id), patch)
          );
        }
      }
    }

    if (transferScopes.caseRecords) {
      const addLawyerOwnedTransfer = (
        colName: 'hearings' | 'procedures' | 'judgments' | 'case_notes',
        item: { id: string; assignedLawyerId?: string; createdBy?: string }
      ) => {
        const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
        if (item.assignedLawyerId === targetUser.uid) patch.assignedLawyerId = recipient.uid;
        if (item.createdBy === targetUser.uid) patch.createdBy = recipient.uid;
        if (Object.keys(patch).length > 1) {
          transferredCaseRecords += 1;
          updateOps.push((batch) => batch.update(doc(firestoreInstance, colName, item.id), patch));
        }
      };

      for (const h of inventory.hearings) addLawyerOwnedTransfer('hearings', h);
      for (const p of inventory.procedures) addLawyerOwnedTransfer('procedures', p);
      for (const j of inventory.judgments) addLawyerOwnedTransfer('judgments', j);
      for (const n of inventory.caseNotes) addLawyerOwnedTransfer('case_notes', n);
    }

    if (transferScopes.tasksAndFinances) {
      for (const t of inventory.tasks) {
        const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
        if (t.assignedToUserId === targetUser.uid) {
          patch.assignedToUserId = recipient.uid;
          patch.assignedToName = cleanText(recipient.fullName, 120);
        }
        if (t.assignedByUserId === targetUser.uid) {
          patch.assignedByUserId = recipient.uid;
        }
        if (Object.keys(patch).length > 1) {
          transferredTasksAndFinances += 1;
          updateOps.push((batch) => batch.update(doc(firestoreInstance, 'tasks', t.id), patch));
        }
      }
      for (const f of inventory.financialEntries) {
        if (f.createdBy !== targetUser.uid) continue;
        transferredTasksAndFinances += 1;
        updateOps.push((batch) =>
          batch.update(doc(firestoreInstance, 'financial_entries', f.id), {
            createdBy: recipient.uid,
            updatedAt: serverTimestamp(),
          })
        );
      }
    }

    updateOps.push((batch) => batch.delete(doc(firestoreInstance, 'users', targetUser.uid)));
    if (inviteRef && inviteSnap?.exists()) {
      updateOps.push((batch) => batch.delete(inviteRef));
    }

    await commitBatchedOperations(firestoreInstance, updateOps);

    await logAudit(
      actor,
      'permission_change',
      'users',
      targetUser.uid,
      `حذف العضو ${targetUser.fullName} (${targetUser.email}) مع نقل الملكية إلى ${recipient.fullName}: ${transferredCases} قضايا، ${transferredDocuments} مستندات، ${transferredParties} موكلين/وكالات/خصوم، ${transferredCaseRecords} جلسات/إجراءات/أحكام، ${transferredTasksAndFinances} مهام/قيود`
    );

    return {
      mode: 'transfer',
      transferredCases,
      transferredDocuments,
      transferredParties,
      transferredCaseRecords,
      transferredTasksAndFinances,
      purgedCases: 0,
      purgedDocuments: 0,
      purgedOtherRecords: 0,
      preservedSharedRecords: 0,
      recipientName: recipient.fullName,
    };
  }

  // mode === 'delete_data':
  // 1. Preserve shared records linked to other lawyers' cases so nothing in the office breaks
  const preserveOps: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  for (const c of inventory.casesCreatedOnlyByTarget) {
    preserveOps.push((batch) =>
      batch.update(doc(firestoreInstance, 'cases', c.id), {
        createdBy: c.assignedLawyerId || actor.uid,
        updatedAt: serverTimestamp(),
      })
    );
  }
  for (const cl of inventory.sharedClients) {
    preserveOps.push((batch) =>
      batch.update(doc(firestoreInstance, 'clients', cl.id), {
        createdBy: actor.uid,
        updatedAt: serverTimestamp(),
      })
    );
  }
  for (const op of inventory.sharedOpponents) {
    preserveOps.push((batch) =>
      batch.update(doc(firestoreInstance, 'opponents', op.id), {
        createdBy: actor.uid,
        updatedAt: serverTimestamp(),
      })
    );
  }
  for (const poa of inventory.sharedPoas) {
    preserveOps.push((batch) =>
      batch.update(doc(firestoreInstance, 'power_of_attorneys', poa.id), {
        createdBy: actor.uid,
        updatedAt: serverTimestamp(),
      })
    );
  }
  if (preserveOps.length > 0) {
    await commitBatchedOperations(firestoreInstance, preserveOps);
  }

  // 2. Purge cases owned by target atomically with party_assignment_ledgers
  let purgedCases = 0;
  for (const c of inventory.casesOwnedByTarget) {
    const label = c.caseNumber || c.title || c.id;
    if (!c.isDeleted) {
      const softRes = await softDeleteCaseWithPartySync({
        actor,
        targetCase: c,
        label,
      });
      if (!softRes.ok) {
        throw new Error(softRes.errorMessageAr || `تعذّر تهيئة القضية (${label}) للحذف النهائي.`);
      }
    }
    const purgeRes = await purgeCaseWithPartySync({
      actor,
      targetCase: { ...c, isDeleted: true },
      label,
    });
    if (!purgeRes.ok) {
      throw new Error(purgeRes.errorMessageAr || `تعذّر حذف القضية (${label}) نهائياً.`);
    }
    purgedCases += 1;
  }

  // 3. Soft-delete non-deleted exclusive records first (required by firestore.rules before delete), then purge all.
  // CRITICAL SAFETY: Never delete records belonging to OTHER lawyers' preserved cases (or tasks assigned to other users).
  // Re-attribute preserved records to `actor.uid` instead of destroying office data.
  const ownedCaseIds = new Set(inventory.casesOwnedByTarget.map((c) => c.id));
  const isSafeToPurgeCaseLinked = <T extends { caseId?: string }>(item: T): boolean =>
    !item.caseId || ownedCaseIds.has(item.caseId);

  const docsToPurge = inventory.documents.filter(isSafeToPurgeCaseLinked);
  const docsToPreserve = inventory.documents.filter((item) => !isSafeToPurgeCaseLinked(item));
  const hearingsToPurge = inventory.hearings.filter(isSafeToPurgeCaseLinked);
  const hearingsToPreserve = inventory.hearings.filter((item) => !isSafeToPurgeCaseLinked(item));
  const proceduresToPurge = inventory.procedures.filter(isSafeToPurgeCaseLinked);
  const proceduresToPreserve = inventory.procedures.filter((item) => !isSafeToPurgeCaseLinked(item));
  const judgmentsToPurge = inventory.judgments.filter(isSafeToPurgeCaseLinked);
  const judgmentsToPreserve = inventory.judgments.filter((item) => !isSafeToPurgeCaseLinked(item));
  const notesToPurge = inventory.caseNotes.filter(isSafeToPurgeCaseLinked);
  const notesToPreserve = inventory.caseNotes.filter((item) => !isSafeToPurgeCaseLinked(item));
  const tasksToPurge = inventory.tasks.filter(
    (t) => isSafeToPurgeCaseLinked(t) && t.assignedToUserId === targetUser.uid
  );
  const tasksToPreserve = inventory.tasks.filter(
    (t) => !isSafeToPurgeCaseLinked(t) || t.assignedToUserId !== targetUser.uid
  );
  const financesToPurge = inventory.financialEntries.filter(isSafeToPurgeCaseLinked);
  const financesToPreserve = inventory.financialEntries.filter((item) => !isSafeToPurgeCaseLinked(item));

  const preserveChildOps: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  const queuePreserveCreatedBy = (
    colName: string,
    items: Array<{ id: string; createdBy?: string; assignedLawyerId?: string }>
  ) => {
    for (const item of items) {
      const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (item.createdBy === targetUser.uid) updates.createdBy = actor.uid;
      if (item.assignedLawyerId === targetUser.uid) updates.assignedLawyerId = actor.uid;
      preserveChildOps.push((batch) => batch.update(doc(firestoreInstance, colName, item.id), updates));
    }
  };
  queuePreserveCreatedBy('documents', docsToPreserve);
  queuePreserveCreatedBy('hearings', hearingsToPreserve);
  queuePreserveCreatedBy('procedures', proceduresToPreserve);
  queuePreserveCreatedBy('judgments', judgmentsToPreserve);
  queuePreserveCreatedBy('case_notes', notesToPreserve);
  queuePreserveCreatedBy('financial_entries', financesToPreserve);
  for (const t of tasksToPreserve) {
    const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (t.assignedByUserId === targetUser.uid) updates.assignedByUserId = actor.uid;
    if (t.assignedToUserId === targetUser.uid) {
      updates.assignedToUserId = actor.uid;
      updates.assignedToName = actor.fullName;
    }
    preserveChildOps.push((batch) => batch.update(doc(firestoreInstance, 'tasks', t.id), updates));
  }
  if (preserveChildOps.length > 0) {
    await commitBatchedOperations(firestoreInstance, preserveChildOps);
  }

  const nowIso = new Date().toISOString();
  const softDeleteOps: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  const hardDeleteOps: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

  const queueSoftAndDelete = (
    colName: string,
    items: Array<{ id: string; isDeleted?: boolean }>,
    supportsDeletedMeta: boolean
  ) => {
    for (const item of items) {
      if (!item.isDeleted) {
        softDeleteOps.push((batch) =>
          batch.update(doc(firestoreInstance, colName, item.id), {
            isDeleted: true,
            ...(supportsDeletedMeta ? { deletedAt: nowIso, deletedBy: actor.uid } : {}),
            updatedAt: serverTimestamp(),
          })
        );
      }
      hardDeleteOps.push((batch) => batch.delete(doc(firestoreInstance, colName, item.id)));
    }
  };

  queueSoftAndDelete('documents', docsToPurge, true);
  queueSoftAndDelete('hearings', hearingsToPurge, false);
  queueSoftAndDelete('procedures', proceduresToPurge, false);
  queueSoftAndDelete('judgments', judgmentsToPurge, false);
  queueSoftAndDelete('case_notes', notesToPurge, false);
  queueSoftAndDelete('tasks', tasksToPurge, false);
  queueSoftAndDelete('financial_entries', financesToPurge, true);
  queueSoftAndDelete('clients', inventory.exclusiveClients, true);
  queueSoftAndDelete('opponents', inventory.exclusiveOpponents, false);
  queueSoftAndDelete('power_of_attorneys', inventory.exclusivePoas, false);

  for (const aiItem of inventory.aiInteractions) {
    hardDeleteOps.push((batch) =>
      batch.delete(doc(firestoreInstance, 'ai_interactions', aiItem.id))
    );
  }

  hardDeleteOps.push((batch) => batch.delete(doc(firestoreInstance, 'users', targetUser.uid)));
  if (inviteRef && inviteSnap?.exists()) {
    hardDeleteOps.push((batch) => batch.delete(inviteRef));
  }

  if (softDeleteOps.length > 0) {
    await commitBatchedOperations(firestoreInstance, softDeleteOps);
  }
  await commitBatchedOperations(firestoreInstance, hardDeleteOps);

  // Clean up local binary attachments ONLY for actually deleted documents
  for (const d of docsToPurge) {
    if (!d.attachmentsJson) continue;
    for (const att of parseAttachmentsJson(d.attachmentsJson)) {
      if (att.storageKind === 'local_device') {
        await deleteLocalAttachment(att.id).catch(() => {});
      }
    }
  }

  const purgedDocuments = docsToPurge.length;
  const purgedOtherRecords =
    hearingsToPurge.length +
    proceduresToPurge.length +
    judgmentsToPurge.length +
    notesToPurge.length +
    tasksToPurge.length +
    financesToPurge.length +
    inventory.exclusiveClients.length +
    inventory.exclusiveOpponents.length +
    inventory.exclusivePoas.length +
    inventory.aiInteractions.length;
  const preservedSharedRecords =
    inventory.casesCreatedOnlyByTarget.length +
    inventory.sharedClients.length +
    inventory.sharedOpponents.length +
    inventory.sharedPoas.length +
    docsToPreserve.length +
    hearingsToPreserve.length +
    proceduresToPreserve.length +
    judgmentsToPreserve.length +
    notesToPreserve.length +
    tasksToPreserve.length +
    financesToPreserve.length;

  await logAudit(
    actor,
    'permanent_purge',
    'users',
    targetUser.uid,
    `حذف العضو ${targetUser.fullName} (${targetUser.email}) مع حذف بياناته الحصرية نهائياً: ${purgedCases} قضايا، ${purgedDocuments} مستندات، ${purgedOtherRecords} سجلات أخرى (حُفظت ${preservedSharedRecords} سجلات مشتركة)`
  );

  return {
    mode: 'delete_data',
    transferredCases: 0,
    transferredDocuments: 0,
    transferredParties: 0,
    transferredCaseRecords: 0,
    transferredTasksAndFinances: 0,
    purgedCases,
    purgedDocuments,
    purgedOtherRecords,
    preservedSharedRecords,
  };
}

export interface RetentionCleanupSummary {
  ran: boolean;
  purgedTrashDocs: number;
  purgedOldAiLogs: number;
}

const RETENTION_CLEANUP_LAST_RUN_KEY = 'maktabi_retention_cleanup_last_ms';
const RETENTION_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const AI_INTERACTION_RETENTION_DAYS = 90;

/**
 * Non-blocking automatic retention job (Owner-only, throttled to once every 24h):
 * - Permanently purges soft-deleted items older than `settings.trashRetentionDays` (default 30d)
 *   from non-coordinated collections (`documents`, `hearings`, `procedures`, `judgments`, `case_notes`, `tasks`, `financial_entries`).
 * - Prunes old AI interaction logs older than 90 days to control Firestore storage & quota.
 * - Preserves `audit_logs` strictly immutable per Jordanian legal compliance & firestore.rules.
 */
export async function runAutomaticRetentionCleanup(
  actor: UserProfile,
  settings: OfficeSettings | null,
  options: { force?: boolean; firestoreInstance?: Firestore } = {}
): Promise<RetentionCleanupSummary> {
  if (!actor.isActive || actor.role !== 'owner') {
    return { ran: false, purgedTrashDocs: 0, purgedOldAiLogs: 0 };
  }

  const nowMs = Date.now();
  if (!options.force && typeof window !== 'undefined') {
    const lastMs = Number(window.localStorage.getItem(RETENTION_CLEANUP_LAST_RUN_KEY) ?? '0');
    if (Number.isFinite(lastMs) && nowMs - lastMs < RETENTION_CLEANUP_INTERVAL_MS) {
      return { ran: false, purgedTrashDocs: 0, purgedOldAiLogs: 0 };
    }
  }

  const firestoreInstance = options.firestoreInstance ?? db;
  const retentionDays = Math.max(7, Math.min(settings?.trashRetentionDays ?? 30, 365));
  const trashCutoffMs = nowMs - retentionDays * 24 * 60 * 60 * 1000;
  const aiCutoffMs = nowMs - AI_INTERACTION_RETENTION_DAYS * 24 * 60 * 60 * 1000;

  const trashCollections = [
    'documents',
    'hearings',
    'procedures',
    'judgments',
    'case_notes',
    'tasks',
    'financial_entries',
  ] as const;

  const deleteOps: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  const localAttachmentIdsToRemove: string[] = [];
  let purgedTrashDocs = 0;
  let purgedOldAiLogs = 0;

  await Promise.all(
    trashCollections.map(async (colName) => {
      try {
        const snap = await getDocs(
          query(collection(firestoreInstance, colName), where('isDeleted', '==', true), limit(50))
        );
        for (const d of snap.docs) {
          const data = d.data() as {
            deletedAt?: string;
            updatedAt?: unknown;
            attachmentsJson?: string;
          };
          const deletedAtMs = data.deletedAt
            ? Date.parse(data.deletedAt)
            : timestampToMillis(data.updatedAt);
          if (Number.isFinite(deletedAtMs) && deletedAtMs > 0 && deletedAtMs < trashCutoffMs) {
            deleteOps.push((batch) => batch.delete(doc(firestoreInstance, colName, d.id)));
            purgedTrashDocs += 1;
            if (colName === 'documents' && data.attachmentsJson) {
              for (const att of parseAttachmentsJson(data.attachmentsJson)) {
                if (att.storageKind === 'local_device') {
                  localAttachmentIdsToRemove.push(att.id);
                }
              }
            }
          }
        }
      } catch {
        // Non-blocking background maintenance
      }
    })
  );

  // Prune old AI interaction logs (> 90 days)
  try {
    const aiSnap = await getDocs(
      query(collection(firestoreInstance, 'ai_interactions'), orderBy('createdAt', 'asc'), limit(50))
    );
    for (const d of aiSnap.docs) {
      const createdMs = timestampToMillis(d.data()?.createdAt);
      if (createdMs > 0 && createdMs < aiCutoffMs) {
        deleteOps.push((batch) => batch.delete(doc(firestoreInstance, 'ai_interactions', d.id)));
        purgedOldAiLogs += 1;
      }
    }
  } catch {
    // Non-blocking
  }

  if (deleteOps.length > 0) {
    await commitBatchedOperations(firestoreInstance, deleteOps);
    await Promise.all(
      localAttachmentIdsToRemove.map((attId) => deleteLocalAttachment(attId).catch(() => {}))
    );
    await logAudit(
      actor,
      'permanent_purge',
      'maintenance',
      'auto_retention_cleanup',
      `تنظيف تلقائي للسجلات المنتهية: حذف ${purgedTrashDocs} سجل محذوف تجاوز ${retentionDays} يوماً و${purgedOldAiLogs} سجل مساعد ذكي قديم`
    );
  }

  if (typeof window !== 'undefined') {
    window.localStorage.setItem(RETENTION_CLEANUP_LAST_RUN_KEY, String(nowMs));
  }

  return { ran: true, purgedTrashDocs, purgedOldAiLogs };
}




