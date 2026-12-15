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
import { normalizeArabic, timestampToMillis } from './jordanCatalog';
import { deleteLocalAttachment, parseAttachmentsJson } from './localAttachmentsDb';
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
import type {
  AiInteraction,
  AuditAction,
  AuditLog,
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
const TRIAL_ADMIN_EMAIL = 'admin@hamza-law.jo';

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

export async function addTimelineEvent(
  actor: UserProfile,
  caseId: string,
  assignedLawyerId: string,
  eventType: TimelineEventType,
  summaryAr: string,
  entityId?: string
): Promise<void> {
  const id = makeSafeId('tl');
  try {
    await setDoc(
      doc(db, 'case_timeline', id),
      stripUndefined({
        caseId: cleanText(caseId, 128),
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
  const isTrialPasswordAdmin =
    email === TRIAL_ADMIN_EMAIL &&
    fbUser.providerData.some((p) => p.providerId === 'password');

  if (!email || (!fbUser.emailVerified && !isTrialPasswordAdmin)) {
    return { profile: null, unauthorizedReason: 'يجب استخدام حساب بريد إلكتروني موثّق للدخول.' };
  }

  const userRef = doc(db, 'users', fbUser.uid);
  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      const data = snap.data() as UserProfile;
      if (!data.isActive) {
        return { profile: null, unauthorizedReason: 'تم تعطيل هذا الحساب من قبل إدارة المكتب.' };
      }
      return { profile: data };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${fbUser.uid}`);
  }

  // First-time login: check if bootstrapped owner or designated trial admin
  if (email === BOOTSTRAP_OWNER_EMAIL || isTrialPasswordAdmin) {
    const ownerProfile: UserProfile = {
      uid: fbUser.uid,
      email,
      fullName: 'المحامي حمزه الشرعة',
      role: 'owner',
      scope: 'all_office',
      isActive: true,
      canExport: true,
      canUseAi: true,
      canViewFinancials: true,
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

      await logAudit(ownerProfile, 'login', 'user', fbUser.uid, 'تأسيس حساب المحامي الرئيسي وتشغيل مكتب حمزه الشرعة');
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

    const newProfile: UserProfile = {
      uid: fbUser.uid,
      email,
      fullName: cleanText(invite.fullName || fbUser.displayName || email, 120),
      role: invite.role,
      scope: invite.scope,
      isActive: true,
      canExport: invite.role === 'owner' || invite.role === 'senior_lawyer' || invite.role === 'accountant',
      canUseAi: invite.role !== 'accountant',
      canViewFinancials: invite.role === 'owner' || invite.role === 'accountant' || invite.role === 'senior_lawyer',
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

export async function loadOfficeData(user: UserProfile): Promise<OfficeDataBundle> {
  const role = user.role;
  const uid = user.uid;
  const hasOfficeWideScope = role === 'owner' || user.scope === 'all_office';
  const isOfficeWideLegal = role === 'owner' || (role === 'senior_lawyer' && hasOfficeWideScope);
  const isOfficeWideSecretary = role === 'secretary' && hasOfficeWideScope;
  const isOfficeWideAccountant = role === 'accountant' && hasOfficeWideScope;
  const isScopedToAssigned = role === 'associate_lawyer' || !hasOfficeWideScope;

  // Settings
  let settings: OfficeSettings | null = null;
  try {
    const sSnap = await getDoc(doc(db, 'office_settings', 'primary'));
    if (sSnap.exists()) {
      settings = { id: sSnap.id, ...(sSnap.data() as Omit<OfficeSettings, 'id'>) };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'office_settings/primary');
  }

  const usersPromise = isOfficeWideLegal
    ? fetchCollection<UserProfile>('users', [])
    : Promise.resolve([user]);

  const invitesPromise =
    role === 'owner'
      ? fetchCollection<UserInvite>('user_invites', [])
      : Promise.resolve([]);

  // SEC-02: Enforce role + scope client access matching firestore.rules
  const canReadAllClients =
    role === 'owner' || isOfficeWideLegal || isOfficeWideSecretary || isOfficeWideAccountant;
  const clientsPromise = canReadAllClients
    ? fetchCollection<Client>('clients', [])
    : fetchCollection<Client>('clients', [where('assignedLawyerIds', 'array-contains', uid)]);

  const canReadAllOpponentsOrPoas = role === 'owner' || isOfficeWideLegal || isOfficeWideSecretary;
  const opponentsPromise =
    role === 'accountant'
      ? Promise.resolve([])
      : canReadAllOpponentsOrPoas
        ? fetchCollection<Opponent>('opponents', [])
        : fetchCollection<Opponent>('opponents', [where('assignedLawyerIds', 'array-contains', uid)]);

  const casesConstraints: QueryConstraint[] =
    role === 'owner'
      ? []
      : isScopedToAssigned
        ? [where('confidentialityLevel', 'in', ['normal', 'restricted']), where('assignedLawyerId', '==', uid)]
        : [where('confidentialityLevel', 'in', ['normal', 'restricted'])];
  const casesPromise = fetchCollection<LegalCase>('cases', casesConstraints);

  const hearingsPromise =
    role === 'accountant'
      ? Promise.resolve([])
      : fetchCollection<Hearing>(
          'hearings',
          isScopedToAssigned ? [where('assignedLawyerId', '==', uid)] : []
        );

  const proceduresPromise =
    role === 'accountant'
      ? Promise.resolve([])
      : fetchCollection<LegalProcedure>(
          'procedures',
          isScopedToAssigned ? [where('assignedLawyerId', '==', uid)] : []
        );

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
  const documentsPromise =
    role === 'accountant' && !isOfficeWideAccountant
      ? Promise.resolve([])
      : fetchCollection<LegalDocument>('documents', documentsConstraints);

  const judgmentsPromise =
    role === 'accountant'
      ? Promise.resolve([])
      : fetchCollection<Judgment>(
          'judgments',
          isScopedToAssigned ? [where('assignedLawyerId', '==', uid)] : []
        );

  const notesConstraints: QueryConstraint[] =
    role === 'owner'
      ? []
      : isOfficeWideLegal
        ? [where('visibility', 'in', ['case_team', 'lawyers_only'])]
        : isOfficeWideSecretary
          ? [where('visibility', '==', 'case_team')]
          : role === 'secretary'
            ? [where('visibility', '==', 'case_team'), where('assignedLawyerId', '==', uid)]
            : [where('visibility', 'in', ['case_team', 'lawyers_only']), where('assignedLawyerId', '==', uid)];
  const caseNotesPromise =
    role === 'accountant' ? Promise.resolve([]) : fetchCollection<CaseNote>('case_notes', notesConstraints);

  const timelinePromise =
    role === 'accountant'
      ? Promise.resolve([])
      : fetchCollection<CaseTimelineEvent>(
          'case_timeline',
          isScopedToAssigned ? [where('assignedLawyerId', '==', uid)] : []
        );

  const poasPromise =
    role === 'accountant'
      ? Promise.resolve([])
      : canReadAllOpponentsOrPoas
        ? fetchCollection<PowerOfAttorney>('power_of_attorneys', [])
        : fetchCollection<PowerOfAttorney>('power_of_attorneys', [where('assignedLawyerIds', 'array-contains', uid)]);

  const tasksPromise = fetchCollection<OfficeTask>(
    'tasks',
    isOfficeWideLegal || isOfficeWideSecretary
      ? []
      : [where('assignedToUserId', '==', uid)]
  );

  const financialEntriesPromise =
    role === 'associate_lawyer' || !hasOfficeWideScope
      ? Promise.resolve([])
      : fetchCollection<FinancialEntry>(
          'financial_entries',
          isOfficeWideSecretary ? [where('entryType', '==', 'court_expense')] : []
        );

  const aiInteractionsPromise =
    role === 'accountant'
      ? Promise.resolve([])
      : fetchCollection<AiInteraction>(
          'ai_interactions',
          role === 'owner' ? [] : [where('userId', '==', uid)]
        );

  const auditLogsPromise =
    role === 'owner' ? fetchCollection<AuditLog>('audit_logs', []) : Promise.resolve([]);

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
    aiInteractions,
    auditLogs,
  ] = await Promise.all([
    usersPromise,
    invitesPromise,
    clientsPromise,
    opponentsPromise,
    casesPromise,
    hearingsPromise,
    proceduresPromise,
    documentsPromise,
    judgmentsPromise,
    caseNotesPromise,
    timelinePromise,
    poasPromise,
    tasksPromise,
    financialEntriesPromise,
    aiInteractionsPromise,
    auditLogsPromise,
  ]);

  const sortedTimeline = [...timeline].sort(
    (a, b) => timestampToMillis(b.occurredAt) - timestampToMillis(a.occurredAt)
  );
  const sortedAiInteractions = [...aiInteractions].sort(
    (a, b) => timestampToMillis(b.createdAt) - timestampToMillis(a.createdAt)
  );
  const sortedAuditLogs = [...auditLogs].sort(
    (a, b) => timestampToMillis(b.timestamp) - timestampToMillis(a.timestamp)
  );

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
    timeline: sortedTimeline,
    poas,
    tasks,
    financialEntries,
    aiInteractions: sortedAiInteractions,
    auditLogs: sortedAuditLogs,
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
  const sanitized = stripUndefined({
    ...payload,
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

export async function syncCaseNextHearingDate(caseId: string, nextDate: string): Promise<void> {
  if (!caseId) return;
  try {
    await updateDoc(doc(db, 'cases', caseId), {
      nextHearingDate: nextDate,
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
    ((actor.role === 'senior_lawyer' || actor.role === 'secretary') && actor.scope === 'all_office')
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
// Encrypted Backup & Guided Restore (Web Crypto AES-256-GCM + SHA-256)
// ---------------------------------------------------------------------------

async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const hashBuf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: 120000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export interface BackupPayload {
  schemaVersion: '1.0' | '1.1';
  officeName: string;
  exportedAt: string;
  exportedBy: string;
  officeSettings?: OfficeSettings | null;
  caseTimelineSnapshot?: CaseTimelineEvent[];
  collections: {
    clients: Client[];
    opponents: Opponent[];
    cases: LegalCase[];
    hearings: Hearing[];
    procedures: LegalProcedure[];
    documents: LegalDocument[];
    judgments: Judgment[];
    case_notes: CaseNote[];
    power_of_attorneys: PowerOfAttorney[];
    tasks: OfficeTask[];
    financial_entries: FinancialEntry[];
  };
}

export async function buildBackupFile(
  actor: UserProfile,
  data: OfficeDataBundle,
  passphrase?: string
): Promise<{ fileName: string; content: string; checksum: string }> {
  const payload: BackupPayload = {
    schemaVersion: '1.1',
    officeName: data.settings?.officeName || 'مكتب المحامي حمزه الشرعة',
    exportedAt: new Date().toISOString(),
    exportedBy: actor.email,
    officeSettings: data.settings,
    caseTimelineSnapshot: data.timeline,
    collections: {
      clients: data.clients,
      opponents: data.opponents,
      cases: data.cases,
      hearings: data.hearings,
      procedures: data.procedures,
      documents: data.documents,
      judgments: data.judgments,
      case_notes: data.caseNotes,
      power_of_attorneys: data.poas,
      tasks: data.tasks,
      financial_entries: data.financialEntries,
    },
  };

  const jsonBody = JSON.stringify(payload, null, 2);
  const checksum = await sha256Hex(jsonBody);
  const dateStamp = new Date().toISOString().slice(0, 10);

  let finalOutput: string;
  let fileName: string;

  if (passphrase && passphrase.trim().length >= 6) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesKey(passphrase.trim(), salt);
    const cipherBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      new TextEncoder().encode(jsonBody)
    );
    finalOutput = JSON.stringify(
      {
        format: 'MAKTABI_ENCRYPTED_BACKUP_V1',
        encrypted: true,
        checksumSha256: checksum,
        salt: toBase64(salt),
        iv: toBase64(iv),
        ciphertext: toBase64(new Uint8Array(cipherBuf)),
      },
      null,
      2
    );
    fileName = `maktabi-backup-encrypted-${dateStamp}.json`;
  } else {
    finalOutput = JSON.stringify(
      {
        format: 'MAKTABI_BACKUP_V1',
        encrypted: false,
        checksumSha256: checksum,
        payload,
      },
      null,
      2
    );
    fileName = `maktabi-backup-${dateStamp}.json`;
  }

  await updateDoc(doc(db, 'office_settings', 'primary'), {
    lastBackupAt: new Date().toISOString(),
    updatedAt: serverTimestamp(),
    updatedBy: actor.uid,
  });
  await logAudit(
    actor,
    'backup',
    'office_settings',
    'primary',
    `إنشاء نسخة احتياطية ${passphrase ? 'مشفّرة AES-256' : 'موقّعة SHA-256'} للمكتب`
  );

  return { fileName, content: finalOutput, checksum };
}

export async function parseAndVerifyBackup(
  rawText: string,
  passphrase?: string
): Promise<{ payload: BackupPayload; checksumValid: boolean; totalRecords: number }> {
  const parsed = JSON.parse(rawText) as {
    encrypted?: boolean;
    checksumSha256?: string;
    salt?: string;
    iv?: string;
    ciphertext?: string;
    payload?: BackupPayload;
  };

  let payload: BackupPayload;
  let serializedForCheck: string;

  if (parsed.encrypted) {
    if (!passphrase || !parsed.salt || !parsed.iv || !parsed.ciphertext) {
      throw new Error('هذه النسخة مشفّرة — يُرجى إدخال كلمة مرور فك التشفير الصحيحة.');
    }
    const key = await deriveAesKey(passphrase.trim(), fromBase64(parsed.salt));
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(parsed.iv) as BufferSource },
      key,
      fromBase64(parsed.ciphertext) as BufferSource
    );
    serializedForCheck = new TextDecoder().decode(plainBuf);
    payload = JSON.parse(serializedForCheck) as BackupPayload;
  } else if (parsed.payload) {
    payload = parsed.payload;
    serializedForCheck = JSON.stringify(payload, null, 2);
  } else {
    throw new Error('تنسيق ملف النسخة الاحتياطية غير صالح.');
  }

  const computed = await sha256Hex(serializedForCheck);
  const checksumValid = !parsed.checksumSha256 || computed === parsed.checksumSha256;
  const totalRecords = Object.values(payload.collections).reduce((sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0), 0);

  return { payload, checksumValid, totalRecords };
}

const RESTORABLE_COLLECTIONS = new Set([
  'clients',
  'opponents',
  'cases',
  'hearings',
  'procedures',
  'documents',
  'judgments',
  'case_notes',
  'power_of_attorneys',
  'tasks',
  'financial_entries',
]);

function reviveSerializedTimestamps(record: Record<string, unknown>, actorUid: string): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === 'id' || value === undefined) continue;
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      'seconds' in value &&
      typeof (value as { seconds: unknown }).seconds === 'number'
    ) {
      const secs = (value as { seconds: number }).seconds;
      const nanos =
        'nanoseconds' in value && typeof (value as { nanoseconds: unknown }).nanoseconds === 'number'
          ? (value as { nanoseconds: number }).nanoseconds
          : 0;
      copy[key] = new Timestamp(secs, nanos);
    } else {
      copy[key] = value;
    }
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

const PARTY_COLLECTIONS_FOR_BACKUP = new Set(['clients', 'opponents', 'power_of_attorneys']);

export async function restoreBackupPayload(actor: UserProfile, payload: BackupPayload): Promise<number> {
  let restoredCount = 0;
  const entries = Object.entries(payload.collections) as unknown as Array<
    [string, Array<Record<string, unknown>>]
  >;

  // Phase 1: Restore all non-case collections first (clients, opponents, POAs, etc.).
  // For party collections, omit/empty `assignedLawyerIds` so Firestore Rules `create`/`update`
  // invariants stay intact; coordinated case restore in Phase 2 authoritatively derives
  // both `party_assignment_ledgers` and `assignedLawyerIds` via atomic transactions.
  for (const [colName, docs] of entries) {
    if (!RESTORABLE_COLLECTIONS.has(colName) || colName === 'cases') continue;
    if (!Array.isArray(docs) || docs.length === 0) continue;
    for (let i = 0; i < docs.length; i += 200) {
      const slice = docs.slice(i, i + 200);
      const batch = writeBatch(db);
      for (const item of slice) {
        const docId =
          typeof item.id === 'string' && /^[a-zA-Z0-9_\-]+$/.test(item.id)
            ? item.id
            : makeSafeId(colName.slice(0, 3));
        const revived = reviveSerializedTimestamps(item, actor.uid);
        if (PARTY_COLLECTIONS_FOR_BACKUP.has(colName)) {
          const existingSnap = await getDoc(doc(db, colName, docId));
          if (existingSnap.exists()) {
            delete revived.assignedLawyerIds;
          } else {
            revived.assignedLawyerIds = [];
          }
        }
        batch.set(doc(db, colName, docId), stripUndefined(revived), { merge: true });
        restoredCount += 1;
      }
      await batch.commit();
    }
  }

  // Phase 2: Restore every case through the atomic coordinated case+ledger+party transaction engine.
  const caseDocs = Array.isArray(payload.collections.cases)
    ? (payload.collections.cases as unknown as Array<Record<string, unknown>>)
    : [];
  for (const item of caseDocs) {
    const docId =
      typeof item.id === 'string' && /^[a-zA-Z0-9_\-]+$/.test(item.id)
        ? item.id
        : makeSafeId('cas');
    const revived = reviveSerializedTimestamps(item, actor.uid);
    const existingCaseSnap = await getDoc(doc(db, 'cases', docId));
    const isNew = !existingCaseSnap.exists();
    const prevHint = isNew ? null : docDataToCaseSnapshot(docId, existingCaseSnap.data());
    const nextSnap = docDataToCaseSnapshot(docId, revived) ?? { id: docId, isDeleted: false };
    const syncRes = await saveCaseWithPartySync({
      actor,
      caseId: docId,
      casePayload: revived,
      isNew,
      previousCaseHint: prevHint,
      nextCaseSnapshot: nextSnap,
      auditSummaryAr: `استعادة قضية من النسخة الاحتياطية: ${String(revived.caseNumber ?? docId)}`,
    });
    if (!syncRes.ok) {
      throw new Error(
        syncRes.errorMessageAr || `تعذّرت استعادة القضية (${docId}) بشكل متناسق مع سجلات التنسيق.`
      );
    }
    restoredCount += 1;
  }

  if (payload.officeSettings && actor.role === 'owner') {
    const settingsCopy: Record<string, unknown> = { ...payload.officeSettings };
    delete settingsCopy.id;
    settingsCopy.updatedAt = serverTimestamp();
    settingsCopy.updatedBy = actor.uid;
    await setDoc(doc(db, 'office_settings', 'primary'), stripUndefined(settingsCopy), { merge: true });
  }

  await logAudit(actor, 'backup', 'office_settings', 'primary', `استعادة نسخة احتياطية بإجمالي ${restoredCount} سجل`);
  return restoredCount;
}
