/**
 * SEC-02: Deterministic planner and atomic coordinated transaction engine for
 * synchronizing `assignedLawyerIds` across `clients`, `opponents`, and
 * `power_of_attorneys` across ALL case mutation paths (create, edit, reassign,
 * unassign, close, soft-delete, restore, and permanent purge).
 *
 * Atomicity & Zero-TOCTOU Race Condition Guarantees:
 * - Every case mutation that changes party/lawyer linkage executes inside ONE
 *   atomic Firestore `runTransaction` covering:
 *     1) The `cases/{caseId}` document itself,
 *     2) Every affected `party_assignment_ledgers/{ledgerId}` coordination document
 *        (monotonic epoch `version` + `activeCaseLawyers` map),
 *     3) Every affected `clients` / `opponents` / `power_of_attorneys` document,
 *     4) Point `tx.get()` verification of any other active cases referencing the party.
 * - Before any lawyer revocation is committed:
 *     - Phase 0 snapshots each target party's `ledger.version` BEFORE running a
 *       complete paginated query on `cases` (discovering both coordinated and legacy
 *       pre-existing active cases). Any query error fails closed (`VERIFY_CASES_FAILED`).
 *     - Inside the transaction, every discovered other active case is verified via
 *       `tx.getCase(otherCaseId)` (entering Firestore's MVCC read-set), AND
 *       `ledger.version` is asserted unchanged since Phase 0.
 *     - If ANY concurrent case creation/edit/restore/deletion touched the same party
 *       meanwhile, Firestore either aborts on MVCC conflict or our epoch check aborts
 *       and retries from Phase 0 — mathematically eliminating the TOCTOU window.
 * - Preserves all other existing lawyer UIDs, guarantees idempotency, enforces the
 *   Firestore Rules 20-lawyer bound, and never swallows errors silently.
 */

export type PartyCollection = 'clients' | 'opponents' | 'power_of_attorneys';

export const MAX_ASSIGNED_LAWYERS_PER_PARTY = 20;
export const DEFAULT_TRANSACTION_CONFLICT_RETRIES = 8;
export const PARTY_ASSIGNMENT_LEDGERS_COLLECTION = 'party_assignment_ledgers';
export const MAX_LEDGER_ACTIVE_CASES = 500;
const MAX_IN_TX_ACTIVE_CASE_CHECKS = 30;

export interface PartyRef {
  collection: PartyCollection;
  id: string;
}

export interface CasePartySnapshot {
  id: string;
  clientId?: string;
  opponentIds?: string[];
  poaId?: string;
  assignedLawyerId?: string;
  status?: string;
  isDeleted?: boolean;
}

export interface PartyAssignmentDiff {
  party: PartyRef;
  addLawyerIds: string[];
  removeLawyerIds: string[];
}

export interface PartyAssignmentLedger {
  exists: boolean;
  partyCollection: PartyCollection;
  partyId: string;
  version: number;
  activeCaseLawyers: Record<string, string>;
  lastCaseId?: string;
  ownerOnlyVerified?: boolean;
}

export type CoordinatedCaseWrite =
  | { kind: 'create'; caseId: string; payload: Record<string, unknown> }
  | { kind: 'update'; caseId: string; payload: Record<string, unknown> }
  | { kind: 'delete'; caseId: string };

export interface PartySyncFailure {
  collection: PartyCollection;
  id: string;
  stage: 'read' | 'verify_cases' | 'validate' | 'write' | 'transaction' | 'authorization';
  reasonCode:
    | 'NOT_FOUND'
    | 'READ_FAILED'
    | 'VERIFY_CASES_FAILED'
    | 'WRITE_FAILED'
    | 'TRANSACTION_CONFLICT'
    | 'LIMIT_EXCEEDED'
    | 'UNAUTHORIZED_ACTOR'
    | 'OWNER_ONLY_VERIFICATION_REQUIRED';
  message: string;
}

export interface PartySyncResult {
  ok: boolean;
  updatedCount: number;
  skippedCount: number;
  failures: PartySyncFailure[];
  errorMessageAr?: string;
}

export interface PartyTransactionContext {
  getAssignedLawyerIds(
    collection: PartyCollection,
    id: string
  ): Promise<{ exists: boolean; assignedLawyerIds: string[] }>;
  setAssignedLawyerIds(
    collection: PartyCollection,
    id: string,
    nextAssignedLawyerIds: string[]
  ): Promise<void>;
}

export interface PartyAssignmentStore {
  /**
   * Executes an atomic read-modify-write transaction for a single party document
   * (backed by Firestore `runTransaction` in production).
   */
  runPartyTransaction?<T>(
    party: PartyRef,
    updateFn: (tx: PartyTransactionContext) => Promise<T>
  ): Promise<T>;

  /**
   * Live authoritative check against Firestore for other active (non-deleted) cases
   * referencing `party` and assigned to `lawyerId` (excluding `excludedCaseId`).
   */
  hasOtherActiveCaseForLawyer?(params: {
    lawyerId: string;
    party: PartyRef;
    excludedCaseId: string;
  }): Promise<boolean>;

  /**
   * Direct read/write hooks used only when `runPartyTransaction` is not provided
   * (e.g., simple unit test fixtures).
   */
  getAssignedLawyerIds?(
    collection: PartyCollection,
    id: string
  ): Promise<{ exists: boolean; assignedLawyerIds: string[] }>;
  setAssignedLawyerIds?(
    collection: PartyCollection,
    id: string,
    nextAssignedLawyerIds: string[]
  ): Promise<void>;
}

export interface CoordinatedTransactionContext {
  getCase(caseId: string): Promise<{ exists: boolean; caseSnapshot: CasePartySnapshot | null }>;
  getPartyAssignedLawyerIds(
    collection: PartyCollection,
    id: string
  ): Promise<{ exists: boolean; assignedLawyerIds: string[] }>;
  getPartyLedger(party: PartyRef): Promise<PartyAssignmentLedger>;
  writeCase?(mutation: CoordinatedCaseWrite): Promise<void>;
  setPartyAssignedLawyerIds(
    collection: PartyCollection,
    id: string,
    nextAssignedLawyerIds: string[]
  ): Promise<void>;
  setPartyLedger(
    party: PartyRef,
    nextLedger: {
      exists: boolean;
      partyCollection: PartyCollection;
      partyId: string;
      version: number;
      activeCaseLawyers: Record<string, string>;
      lastCaseId: string;
      ownerOnlyVerified: boolean;
      updatedBy: string;
    }
  ): Promise<void>;
}

export interface CoordinatedPartyStore {
  /**
   * Reads the current monotonic epoch `version` of `party_assignment_ledgers/{ledgerId}`
   * (0 if the ledger does not exist yet). Must be called BEFORE `findOtherActiveCaseIdsForLawyer`.
   */
  getPartyLedgerVersion(party: PartyRef): Promise<number>;

  /**
   * Complete paginated query discovering all active (non-deleted) case IDs assigned to
   * `lawyerId` referencing `party`, excluding `excludedCaseId`. Must throw on any error
   * so callers fail closed without revoking access.
   */
  findOtherActiveCaseIdsForLawyer(params: {
    lawyerId: string;
    party: PartyRef;
    excludedCaseId: string;
  }): Promise<string[]>;

  /**
   * Owner-only complete paginated query discovering all active (non-deleted) `owner_only`
   * case IDs referencing `party` (excluding `excludedCaseId`) so the owner can verify
   * whether any legacy un-ledgered `owner_only` case exists before sealing `ownerOnlyVerified`.
   */
  findActiveOwnerOnlyCaseIdsForParty?(params: {
    party: PartyRef;
    excludedCaseId: string;
  }): Promise<string[]>;

  /**
   * Executes ONE atomic Firestore `runTransaction` covering case reads/writes,
   * coordination ledger reads/writes, and party `assignedLawyerIds` reads/writes.
   */
  runCoordinatedTransaction<T>(
    updateFn: (tx: CoordinatedTransactionContext) => Promise<T>
  ): Promise<T>;
}

export interface CoordinatedCaseMutationParams {
  caseId: string;
  actorUid: string;
  /**
   * True ONLY when the authenticated caller has role `owner` (the sole role authorized
   * to read `confidentialityLevel == 'owner_only'` cases). Defaults to false (fail-closed).
   */
  actorIsOwner?: boolean;
  /**
   * Authoritative target case state after the mutation (or null for permanent purge).
   */
  nextCase: CasePartySnapshot | null;
  /**
   * Optional pre-mutation hint; inside the transaction, `tx.getCase(caseId)` is
   * authoritative whenever `caseWrite` is provided.
   */
  previousCaseHint?: CasePartySnapshot | null;
  /**
   * When provided, commits the `cases/{caseId}` write inside the EXACT SAME
   * atomic transaction as the ledger and party `assignedLawyerIds` updates.
   */
  caseWrite?: CoordinatedCaseWrite;
  /**
   * When true (e.g. associate_lawyer updating non-assignment case fields), allows
   * committing `caseWrite` alone ONLY if live `cases/{caseId}` confirms zero
   * assignment structure changes.
   */
  allowCaseOnlyWhenUnchanged?: boolean;
  /**
   * Whether the caller is authorized to mutate party & ledger documents.
   * Defaults to true.
   */
  canSyncParties?: boolean;
  maxConflictRetries?: number;
  retryBaseDelayMs?: number;
}

export interface ExecutePartySyncOptions {
  excludedCaseId?: string;
  maxConflictRetries?: number;
  retryBaseDelayMs?: number;
}

const COLLECTION_LABELS_AR: Record<PartyCollection, string> = {
  clients: 'الموكل',
  opponents: 'الخصم',
  power_of_attorneys: 'الوكالة',
};

const LEDGER_PREFIX: Record<PartyCollection, string> = {
  clients: 'c__',
  opponents: 'o__',
  power_of_attorneys: 'p__',
};

export function makePartyLedgerId(party: PartyRef): string {
  return `${LEDGER_PREFIX[party.collection]}${cleanId(party.id)}`;
}

class SyncStageError extends Error {
  stage: PartySyncFailure['stage'];
  reasonCode: PartySyncFailure['reasonCode'];
  retryable: boolean;
  party?: PartyRef;

  constructor(
    stage: PartySyncFailure['stage'],
    reasonCode: PartySyncFailure['reasonCode'],
    message: string,
    retryable = false,
    party?: PartyRef
  ) {
    super(message);
    this.name = 'SyncStageError';
    this.stage = stage;
    this.reasonCode = reasonCode;
    this.retryable = retryable;
    this.party = party;
  }
}

function cleanId(value?: string | null): string {
  return typeof value === 'string' ? value.trim() : '';
}

function partyKey(party: PartyRef): string {
  return `${party.collection}:${party.id}`;
}

export function isRetryableTransactionError(err: unknown): boolean {
  if (err instanceof SyncStageError) return err.retryable;
  if (!err || typeof err !== 'object') return false;
  const record = err as { code?: unknown; name?: unknown; message?: unknown };
  const code = typeof record.code === 'string' ? record.code.toLowerCase() : '';
  const name = typeof record.name === 'string' ? record.name.toLowerCase() : '';
  const message = typeof record.message === 'string' ? record.message.toLowerCase() : '';

  if (
    code === 'aborted' ||
    code === 'failed-precondition' ||
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'conflict' ||
    name === 'transactionconflicterror'
  ) {
    return true;
  }
  return (
    message.includes('aborted') ||
    message.includes('contention') ||
    message.includes('transaction conflict') ||
    message.includes('concurrent modification') ||
    message.includes('cross-transaction')
  );
}

export function extractCaseParties(
  caseSnapshot: CasePartySnapshot | null | undefined
): PartyRef[] {
  if (!caseSnapshot) return [];
  const seen = new Set<string>();
  const result: PartyRef[] = [];

  const pushUnique = (collection: PartyCollection, rawId?: string) => {
    const id = cleanId(rawId);
    if (!id) return;
    const key = `${collection}:${id}`;
    if (seen.has(key)) return;
    seen.add(key);
    result.push({ collection, id });
  };

  pushUnique('clients', caseSnapshot.clientId);
  for (const oppId of (caseSnapshot.opponentIds ?? []).slice(0, 15)) {
    pushUnique('opponents', oppId);
  }
  pushUnique('power_of_attorneys', caseSnapshot.poaId);

  return result;
}

export function caseReferencesParty(
  caseSnapshot: CasePartySnapshot | null | undefined,
  party: PartyRef
): boolean {
  if (!caseSnapshot) return false;
  if (party.collection === 'clients') {
    return cleanId(caseSnapshot.clientId) === party.id;
  }
  if (party.collection === 'opponents') {
    return (caseSnapshot.opponentIds ?? []).some((oppId) => cleanId(oppId) === party.id);
  }
  if (party.collection === 'power_of_attorneys') {
    return cleanId(caseSnapshot.poaId) === party.id;
  }
  return false;
}

/**
 * Checks whether a lawyer still has access to a party through ANY OTHER active
 * (non-deleted) case besides `excludedCaseId`.
 */
export function isLawyerAssignedViaOtherActiveCase(
  lawyerId: string,
  party: PartyRef,
  excludedCaseId: string,
  allCases: CasePartySnapshot[]
): boolean {
  const targetLawyer = cleanId(lawyerId);
  if (!targetLawyer) return false;

  for (const c of allCases) {
    if (!c || c.isDeleted) continue;
    if (c.id === excludedCaseId) continue;
    if (cleanId(c.assignedLawyerId) !== targetLawyer) continue;
    if (caseReferencesParty(c, party)) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true if the transition between `previousCase` and `nextCase`
 * altered the assigned lawyer, any linked party (client, opponents, POA),
 * or the case's active/deleted state.
 */
export function hasAssignmentStructureChanged(
  previousCase: CasePartySnapshot | null | undefined,
  nextCase: CasePartySnapshot | null | undefined
): boolean {
  if (!previousCase || !nextCase) return true;
  if (Boolean(previousCase.isDeleted) !== Boolean(nextCase.isDeleted)) return true;
  if (cleanId(previousCase.assignedLawyerId) !== cleanId(nextCase.assignedLawyerId)) return true;
  if (cleanId(previousCase.clientId) !== cleanId(nextCase.clientId)) return true;
  if (cleanId(previousCase.poaId) !== cleanId(nextCase.poaId)) return true;

  const prevOpps = Array.from(
    new Set((previousCase.opponentIds ?? []).map((id) => cleanId(id)).filter(Boolean))
  ).sort();
  const nextOpps = Array.from(
    new Set((nextCase.opponentIds ?? []).map((id) => cleanId(id)).filter(Boolean))
  ).sort();
  if (prevOpps.length !== nextOpps.length) return true;
  return prevOpps.some((id, idx) => id !== nextOpps[idx]);
}

/**
 * Computes the exact per-party additions and revocations of `assignedLawyerIds`
 * for a case create / update / reassign / unassign / soft-delete / restore event.
 *
 * When `options.deferActiveCaseCheck` is true, every removed/reassigned previous lawyer
 * is emitted as a candidate in `removeLawyerIds` so the transactional executor can
 * make the authoritative revocation decision atomically.
 */
export function planCasePartyAssignmentDiffs(
  previousCase: CasePartySnapshot | null | undefined,
  nextCase: CasePartySnapshot | null | undefined,
  allCases: CasePartySnapshot[],
  options: { deferActiveCaseCheck?: boolean } = {}
): PartyAssignmentDiff[] {
  const caseId = cleanId(nextCase?.id ?? previousCase?.id);
  const prevActive = Boolean(previousCase && !previousCase.isDeleted);
  const nextActive = Boolean(nextCase && !nextCase.isDeleted);

  const prevLawyer = prevActive ? cleanId(previousCase?.assignedLawyerId) : '';
  const nextLawyer = nextActive ? cleanId(nextCase?.assignedLawyerId) : '';

  const affectedMap = new Map<string, PartyRef>();
  for (const p of extractCaseParties(previousCase)) {
    affectedMap.set(partyKey(p), p);
  }
  for (const p of extractCaseParties(nextCase)) {
    affectedMap.set(partyKey(p), p);
  }

  const diffs: PartyAssignmentDiff[] = [];

  for (const party of affectedMap.values()) {
    const wasLinked = prevActive && caseReferencesParty(previousCase, party);
    const isLinked = nextActive && caseReferencesParty(nextCase, party);

    const addLawyerIds: string[] = [];
    const removeLawyerIds: string[] = [];

    if (isLinked && nextLawyer) {
      addLawyerIds.push(nextLawyer);
    }

    const shouldConsiderRevokingPrev =
      wasLinked && prevLawyer && (!isLinked || prevLawyer !== nextLawyer);

    if (shouldConsiderRevokingPrev) {
      if (options.deferActiveCaseCheck) {
        removeLawyerIds.push(prevLawyer);
      } else {
        const stillAssignedElsewhere = isLawyerAssignedViaOtherActiveCase(
          prevLawyer,
          party,
          caseId,
          allCases
        );
        if (!stillAssignedElsewhere) {
          removeLawyerIds.push(prevLawyer);
        }
      }
    }

    if (addLawyerIds.length > 0 || removeLawyerIds.length > 0) {
      diffs.push({ party, addLawyerIds, removeLawyerIds });
    }
  }

  return diffs;
}

/**
 * Pure array merger that preserves all unrelated existing lawyer UIDs,
 * revokes only `removeLawyerIds`, appends `addLawyerIds` without duplicates,
 * and validates the Firestore Rules maximum array length.
 */
export function computeNextAssignedLawyerIds(
  existingIds: unknown,
  addLawyerIds: string[],
  removeLawyerIds: string[],
  maxItems = MAX_ASSIGNED_LAWYERS_PER_PARTY
):
  | { ok: true; nextIds: string[]; changed: boolean }
  | { ok: false; reasonCode: 'LIMIT_EXCEEDED'; message: string } {
  const normalizedExisting: string[] = Array.isArray(existingIds)
    ? Array.from(
        new Set(
          existingIds
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.trim())
            .filter(Boolean)
        )
      )
    : [];

  const removeSet = new Set(removeLawyerIds.map((id) => cleanId(id)).filter(Boolean));
  const addClean = addLawyerIds.map((id) => cleanId(id)).filter(Boolean);

  const nextSet = new Set<string>();
  for (const id of normalizedExisting) {
    if (!removeSet.has(id)) {
      nextSet.add(id);
    }
  }
  for (const id of addClean) {
    nextSet.add(id);
  }

  const nextIds = Array.from(nextSet);

  if (nextIds.length > maxItems) {
    return {
      ok: false,
      reasonCode: 'LIMIT_EXCEEDED',
      message: `تم تجاوز الحد الأقصى لعدد المحامين المعيّنين على السجل (${maxItems}).`,
    };
  }

  const changed =
    nextIds.length !== normalizedExisting.length ||
    nextIds.some((id, idx) => id !== normalizedExisting[idx]);

  return { ok: true, nextIds, changed };
}

export function buildPartySyncErrorMessageAr(failures: PartySyncFailure[]): string {
  if (failures.length === 0) return '';
  if (failures.some((f) => f.reasonCode === 'UNAUTHORIZED_ACTOR')) {
    return 'تم حفظ بيانات القضية، لكن تعذّر تحديث صلاحيات الوصول على السجلات المرتبطة لعدم توفر صلاحية على مستوى المكتب.';
  }
  const labels = Array.from(
    new Set(failures.map((f) => COLLECTION_LABELS_AR[f.collection]))
  ).join(' / ');
  if (failures.some((f) => f.reasonCode === 'OWNER_ONLY_VERIFICATION_REQUIRED')) {
    return `تعذّر إتمام سحب إسناد المحامي عن (${labels}) لأن التحقق من عدم وجود قضايا سرية سابقة يتطلب صلاحية مالك المكتب. لم يتم حفظ التعديل أو سحب الصلاحية — يُرجى تنفيذ العملية عبر حساب المالك.`;
  }
  if (failures.some((f) => f.reasonCode === 'LIMIT_EXCEEDED')) {
    return `تعذّر مزامنة صلاحيات الوصول على (${labels}) لتجاوز الحد الأقصى للمحامين المعيّنين (${MAX_ASSIGNED_LAWYERS_PER_PARTY}). يُرجى مراجعة المالك.`;
  }
  if (failures.some((f) => f.reasonCode === 'VERIFY_CASES_FAILED')) {
    return `تعذّر التحقق الكامل من القضايا النشطة قبل تحديث صلاحيات (${labels}). لم تُسحب أي صلاحية حفاظاً على سلامة الوصول — يُرجى إعادة المحاولة.`;
  }
  if (failures.some((f) => f.reasonCode === 'TRANSACTION_CONFLICT')) {
    return `تعارضت عملية تحديث صلاحيات (${labels}) مع تعديل متزامن آخر. يُرجى إعادة المحاولة لإكمال المزامنة.`;
  }
  return `فشل تحديث صلاحيات الوصول على (${labels}) (${failures.length} سجل). لم تكتمل المزامنة — يُرجى إعادة المحاولة أو مراجعة صلاحيات الحساب.`;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeLedgerMap(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const cleanCaseId = cleanId(k);
    const cleanLawyerId = typeof v === 'string' ? cleanId(v) : '';
    if (cleanCaseId && cleanLawyerId) {
      out[cleanCaseId] = cleanLawyerId;
    }
  }
  return out;
}

/**
 * SEC-02 ATOMIC COORDINATED ENGINE:
 * Executes a case mutation + coordination ledger update + party `assignedLawyerIds`
 * update inside ONE SINGLE atomic transaction, eliminating the TOCTOU race window
 * between checking active cases and revoking a lawyer's access.
 */
export async function executeCoordinatedCasePartyMutation(
  params: CoordinatedCaseMutationParams,
  store: CoordinatedPartyStore
): Promise<PartySyncResult> {
  const caseId = cleanId(params.caseId);
  const actorUid = cleanId(params.actorUid);
  const actorIsOwner = params.actorIsOwner === true;
  const canSyncParties = params.canSyncParties !== false;
  const isPurge = params.caseWrite?.kind === 'delete';
  const maxConflictRetries = params.maxConflictRetries ?? DEFAULT_TRANSACTION_CONFLICT_RETRIES;
  const retryBaseDelayMs = params.retryBaseDelayMs ?? 20;

  let knownPreviousCase: CasePartySnapshot | null = params.previousCaseHint ?? null;

  for (let attempt = 0; attempt <= maxConflictRetries; attempt += 1) {
    // -----------------------------------------------------------------------
    // PHASE 0 (Pre-TX Discovery for Removal Candidates & Owner Legacy Check):
    // 1. Read each candidate party's ledger epoch `version` BEFORE querying cases.
    // 2. Query active cases via complete pagination (discovers legacy un-ledgered cases).
    // 3. When `actorIsOwner`, optionally query active `owner_only` cases for affected
    //    parties so the owner can seal `ownerOnlyVerified: true` ONLY when zero
    //    un-ledgered legacy `owner_only` cases exist.
    // If ANY lookup fails, FAIL CLOSED immediately without writing anything.
    // -----------------------------------------------------------------------
    const preQueryMap = new Map<
      string,
      {
        preVersion: number;
        otherCaseIdsByLawyer: Map<string, string[]>;
        ownerOnlyCaseIds?: string[];
      }
    >();

    if (canSyncParties) {
      const preDiffs = planCasePartyAssignmentDiffs(knownPreviousCase, params.nextCase, [], {
        deferActiveCaseCheck: true,
      });

      const prePartyMap = new Map<string, PartyRef>();
      for (const d of preDiffs) {
        if (d.removeLawyerIds.length > 0) {
          prePartyMap.set(partyKey(d.party), d.party);
        }
      }
      if (actorIsOwner && store.findActiveOwnerOnlyCaseIdsForParty) {
        for (const p of extractCaseParties(knownPreviousCase)) {
          prePartyMap.set(partyKey(p), p);
        }
        for (const p of extractCaseParties(params.nextCase)) {
          prePartyMap.set(partyKey(p), p);
        }
      }

      const preDiffByKey = new Map<string, PartyAssignmentDiff>();
      for (const d of preDiffs) {
        preDiffByKey.set(partyKey(d.party), d);
      }

      for (const [pKey, party] of prePartyMap.entries()) {
        const diff = preDiffByKey.get(pKey);
        let preVersion: number;
        try {
          preVersion = await store.getPartyLedgerVersion(party);
        } catch (err) {
          const failure: PartySyncFailure = {
            collection: party.collection,
            id: party.id,
            stage: 'verify_cases',
            reasonCode: 'VERIFY_CASES_FAILED',
            message: err instanceof Error ? err.message : 'Failed to read party ledger version',
          };
          return {
            ok: false,
            updatedCount: 0,
            skippedCount: 0,
            failures: [failure],
            errorMessageAr: buildPartySyncErrorMessageAr([failure]),
          };
        }

        const otherCaseIdsByLawyer = new Map<string, string[]>();
        for (const lawyerId of diff?.removeLawyerIds ?? []) {
          try {
            const ids = await store.findOtherActiveCaseIdsForLawyer({
              lawyerId,
              party,
              excludedCaseId: caseId,
            });
            otherCaseIdsByLawyer.set(
              lawyerId,
              Array.from(new Set(ids.map((id) => cleanId(id)).filter((id) => id && id !== caseId)))
            );
          } catch (err) {
            const failure: PartySyncFailure = {
              collection: party.collection,
              id: party.id,
              stage: 'verify_cases',
              reasonCode: 'VERIFY_CASES_FAILED',
              message: err instanceof Error ? err.message : 'Failed to query active cases',
            };
            return {
              ok: false,
              updatedCount: 0,
              skippedCount: 0,
              failures: [failure],
              errorMessageAr: buildPartySyncErrorMessageAr([failure]),
            };
          }
        }

        let ownerOnlyCaseIds: string[] | undefined;
        if (actorIsOwner && store.findActiveOwnerOnlyCaseIdsForParty) {
          try {
            const ids = await store.findActiveOwnerOnlyCaseIdsForParty({
              party,
              excludedCaseId: caseId,
            });
            ownerOnlyCaseIds = Array.from(
              new Set(ids.map((id) => cleanId(id)).filter((id) => id && id !== caseId))
            );
          } catch (err) {
            const failure: PartySyncFailure = {
              collection: party.collection,
              id: party.id,
              stage: 'verify_cases',
              reasonCode: 'VERIFY_CASES_FAILED',
              message: err instanceof Error ? err.message : 'Failed to verify legacy owner_only cases',
            };
            return {
              ok: false,
              updatedCount: 0,
              skippedCount: 0,
              failures: [failure],
              errorMessageAr: buildPartySyncErrorMessageAr([failure]),
            };
          }
        }

        preQueryMap.set(pKey, { preVersion, otherCaseIdsByLawyer, ownerOnlyCaseIds });
      }
    }

    // -----------------------------------------------------------------------
    // PHASE 1 (SINGLE ATOMIC TRANSACTION):
    // Strict Firestore order: ALL tx.get() reads -> validation -> ALL tx writes.
    // -----------------------------------------------------------------------
    let observedLivePrevCase: CasePartySnapshot | null = knownPreviousCase;
    const observedLedgerVersions = new Map<string, { party: PartyRef; version: number }>();

    try {
      const txResult = await store.runCoordinatedTransaction(async (tx) => {
        // ---- PHASE A: READS ----
        const liveCaseRecord = await tx.getCase(caseId);
        const authoritativePrevCase: CasePartySnapshot | null = params.caseWrite
          ? liveCaseRecord.exists
            ? liveCaseRecord.caseSnapshot
            : null
          : knownPreviousCase;
        observedLivePrevCase = authoritativePrevCase;

        const structureChanged = hasAssignmentStructureChanged(authoritativePrevCase, params.nextCase);

        if (!canSyncParties) {
          if (params.allowCaseOnlyWhenUnchanged && !structureChanged && !isPurge) {
            if (params.caseWrite && tx.writeCase) {
              await tx.writeCase(params.caseWrite);
            }
            return { updatedCount: 0, skippedCount: 0 };
          }
          const affected = extractCaseParties(params.nextCase ?? authoritativePrevCase);
          const firstParty = affected[0] ?? { collection: 'clients' as PartyCollection, id: caseId };
          throw new SyncStageError(
            'authorization',
            'UNAUTHORIZED_ACTOR',
            'Actor lacks office-wide permission to update party assignments',
            false,
            firstParty
          );
        }

        // If editing non-assignment case fields (e.g., title/notes/courtName) without
        // altering lawyer, parties, or isDeleted (and not permanently purging), commit
        // the case write cleanly with zero unnecessary ledger/party contention.
        if (!structureChanged && !isPurge) {
          if (params.caseWrite && tx.writeCase) {
            await tx.writeCase(params.caseWrite);
          }
          return { updatedCount: 0, skippedCount: 0 };
        }

        const liveDiffs = planCasePartyAssignmentDiffs(authoritativePrevCase, params.nextCase, [], {
          deferActiveCaseCheck: true,
        });

        // Deterministic party ordering prevents cross-document lock inversions
        const affectedMap = new Map<string, PartyRef>();
        for (const p of extractCaseParties(authoritativePrevCase)) {
          affectedMap.set(partyKey(p), p);
        }
        for (const p of extractCaseParties(params.nextCase)) {
          affectedMap.set(partyKey(p), p);
        }
        const affectedParties = Array.from(affectedMap.values()).sort((a, b) =>
          partyKey(a).localeCompare(partyKey(b))
        );

        const diffByPartyKey = new Map<string, PartyAssignmentDiff>();
        for (const d of liveDiffs) {
          diffByPartyKey.set(partyKey(d.party), d);
        }

        const partySnaps = new Map<string, { exists: boolean; assignedLawyerIds: string[] }>();
        const ledgerSnaps = new Map<string, PartyAssignmentLedger>();

        for (const party of affectedParties) {
          const pKey = partyKey(party);
          let pSnap: { exists: boolean; assignedLawyerIds: string[] };
          let lSnap: PartyAssignmentLedger;
          try {
            pSnap = await tx.getPartyAssignedLawyerIds(party.collection, party.id);
            lSnap = await tx.getPartyLedger(party);
          } catch (err) {
            if (isRetryableTransactionError(err)) throw err;
            throw new SyncStageError(
              'read',
              'READ_FAILED',
              err instanceof Error ? err.message : 'Failed reading party or ledger',
              false,
              party
            );
          }
          partySnaps.set(pKey, pSnap);
          const sanitizedLedger: PartyAssignmentLedger = {
            ...lSnap,
            activeCaseLawyers: sanitizeLedgerMap(lSnap.activeCaseLawyers),
            ownerOnlyVerified: Boolean(lSnap.ownerOnlyVerified),
          };
          ledgerSnaps.set(pKey, sanitizedLedger);
          observedLedgerVersions.set(pKey, { party, version: sanitizedLedger.version });
        }

        // Gather Phase-0 discovered legacy otherCaseIds for in-TX `tx.getCase` MVCC verification.
        // Note: Cases ALREADY inside `ledgerSnap.activeCaseLawyers` are authoritatively enforced
        // by Firestore Rules `getAfter()`, so non-owners do NOT call `tx.getCase` on them
        // (preventing permission errors when an `owner_only` case is recorded in the ledger).
        const otherCaseIdsToVerify = new Set<string>();
        for (const party of affectedParties) {
          const pKey = partyKey(party);
          const diff = diffByPartyKey.get(pKey);
          if (!diff || diff.removeLawyerIds.length === 0) continue;

          const preEntry = preQueryMap.get(pKey);
          for (const lawyerId of diff.removeLawyerIds) {
            const queriedIds = preEntry?.otherCaseIdsByLawyer.get(lawyerId) ?? [];
            for (const oid of queriedIds) {
              if (otherCaseIdsToVerify.size < MAX_IN_TX_ACTIVE_CASE_CHECKS) {
                otherCaseIdsToVerify.add(oid);
              }
            }
          }
        }

        const verifiedOtherCases = new Map<
          string,
          { exists: boolean; caseSnapshot: CasePartySnapshot | null }
        >();
        for (const oid of otherCaseIdsToVerify) {
          try {
            verifiedOtherCases.set(oid, await tx.getCase(oid));
          } catch (err) {
            if (isRetryableTransactionError(err)) throw err;
            throw new SyncStageError(
              'verify_cases',
              'VERIFY_CASES_FAILED',
              err instanceof Error ? err.message : `Failed verifying case ${oid} in transaction`,
              false,
              affectedParties[0]
            );
          }
        }

        // ---- PHASE B: EPOCH CHECKS, LEGACY OWNER_ONLY GUARD & PURE COMPUTATION ----
        const nextActive = Boolean(params.nextCase && !params.nextCase.isDeleted);
        const nextLawyer = nextActive ? cleanId(params.nextCase?.assignedLawyerId) : '';

        const stagedWrites: Array<{
          party: PartyRef;
          nextLedger: {
            exists: boolean;
            partyCollection: PartyCollection;
            partyId: string;
            version: number;
            activeCaseLawyers: Record<string, string>;
            lastCaseId: string;
            ownerOnlyVerified: boolean;
            updatedBy: string;
          };
          partyChanged: boolean;
          nextAssignedLawyerIds: string[];
        }> = [];

        for (const party of affectedParties) {
          const pKey = partyKey(party);
          const pSnap = partySnaps.get(pKey)!;
          const lSnap = ledgerSnaps.get(pKey)!;
          const diff = diffByPartyKey.get(pKey) ?? {
            party,
            addLawyerIds: [],
            removeLawyerIds: [],
          };

          if (!pSnap.exists && !isPurge) {
            throw new SyncStageError(
              'read',
              'NOT_FOUND',
              `Document ${party.collection}/${party.id} does not exist`,
              false,
              party
            );
          }

          // Strict single-case diff on `activeCaseLawyers`: ONLY modify `[caseId]`
          // to satisfy Firestore Rules anti-forgery `affectedKeys().hasOnly([lastCaseId])`.
          const nextActiveCaseLawyers: Record<string, string> = { ...lSnap.activeCaseLawyers };
          if (nextActive && nextLawyer && caseReferencesParty(params.nextCase, party)) {
            nextActiveCaseLawyers[caseId] = nextLawyer;
          } else {
            delete nextActiveCaseLawyers[caseId];
          }

          const preEntry = preQueryMap.get(pKey);
          const prevOwnerOnlyVerified = lSnap.exists ? Boolean(lSnap.ownerOnlyVerified) : false;

          // Decide authoritative verified removals for this party
          const verifiedRemoveLawyerIds: string[] = [];

          for (const lawyerId of diff.removeLawyerIds) {
            // 1. Check whether ANY other active case in the ledger keeps this lawyer
            const keptByLedger = Object.entries(nextActiveCaseLawyers).some(
              ([cid, lid]) => cid !== caseId && lid === lawyerId
            );
            if (keptByLedger) {
              continue;
            }

            // 2. Ensure Phase 0 ran for this removal candidate
            const preQueriedForLawyer = preEntry?.otherCaseIdsByLawyer.get(lawyerId);
            if (preQueriedForLawyer === undefined) {
              throw new SyncStageError(
                'transaction',
                'TRANSACTION_CONFLICT',
                'PREQUERY_REQUIRED_FOR_LIVE_CASE',
                true,
                party
              );
            }

            // 3. Check whether ANY Phase-0 discovered legacy case verified via `tx.getCase` is still active
            const keptByVerifiedLiveLegacy = preQueriedForLawyer.some((oid) => {
              const snap = verifiedOtherCases.get(oid);
              if (!snap) return true; // Over MAX_IN_TX_ACTIVE_CASE_CHECKS -> conservatively keep
              const c = snap.exists ? snap.caseSnapshot : null;
              return Boolean(
                c &&
                  !c.isDeleted &&
                  cleanId(c.assignedLawyerId) === lawyerId &&
                  caseReferencesParty(c, party)
              );
            });
            if (keptByVerifiedLiveLegacy) {
              continue;
            }

            // 4. CRITICAL ATOMIC EPOCH GUARD:
            // Confirm NO concurrent case mutation committed on this party since Phase 0 started.
            if (lSnap.version !== preEntry!.preVersion) {
              throw new SyncStageError(
                'transaction',
                'TRANSACTION_CONFLICT',
                'LEDGER_EPOCH_CHANGED_CONCURRENTLY',
                true,
                party
              );
            }

            // 5. FAIL-CLOSED LEGACY `owner_only` GUARD:
            // Non-owner roles cannot read `owner_only` cases; absence from their query NEVER proves
            // absence of an un-ledgered legacy `owner_only` case. Refuse revocation unless `owner`
            // is performing it OR `ownerOnlyVerified === true` on the party's ledger.
            const lawyerCurrentlyAssigned = pSnap.assignedLawyerIds.includes(lawyerId);
            if (lawyerCurrentlyAssigned && !actorIsOwner && !prevOwnerOnlyVerified) {
              throw new SyncStageError(
                'authorization',
                'OWNER_ONLY_VERIFICATION_REQUIRED',
                'Cannot safely revoke lawyer access on a party without owner verification of legacy owner_only cases',
                false,
                party
              );
            }

            verifiedRemoveLawyerIds.push(lawyerId);
          }

          if (Object.keys(nextActiveCaseLawyers).length > MAX_LEDGER_ACTIVE_CASES) {
            throw new SyncStageError(
              'validate',
              'LIMIT_EXCEEDED',
              `تم تجاوز الحد الأقصى لسجل تنسيق القضايا على الطرف (${MAX_LEDGER_ACTIVE_CASES}).`,
              false,
              party
            );
          }

          let partyChanged = false;
          let nextAssignedLawyerIds = pSnap.assignedLawyerIds;

          if (pSnap.exists) {
            const computed = computeNextAssignedLawyerIds(
              pSnap.assignedLawyerIds,
              diff.addLawyerIds,
              verifiedRemoveLawyerIds
            );
            if (!computed.ok) {
              throw new SyncStageError('validate', computed.reasonCode, computed.message, false, party);
            }
            partyChanged = computed.changed;
            nextAssignedLawyerIds = computed.nextIds;
          }

          // Compute `ownerOnlyVerified` for the next ledger state (SEC-02-A & SEC-02-B):
          // - Non-owners NEVER flip `ownerOnlyVerified` to `true` (enforced by firestore.rules).
          // - Owner may seal `ownerOnlyVerified: true` ONLY when:
          //   1. Party document exists and will be touched in the same atomic transaction,
          //   2. Phase 0 verified zero un-ledgered active `owner_only` cases exist for this party,
          //   3. Ledger epoch did not move since Phase 0, and
          //   4. `nextAssignedLawyerIds` matches `Object.values(nextActiveCaseLawyers)` as a set
          //      (so no un-ledgered legacy lawyer would violate exact-set enforcement).
          let nextOwnerOnlyVerified = prevOwnerOnlyVerified;
          if (actorIsOwner && pSnap.exists && !nextOwnerOnlyVerified && preEntry?.ownerOnlyCaseIds !== undefined) {
            if (lSnap.version === preEntry.preVersion) {
              const hasUnledgeredOwnerOnly = preEntry.ownerOnlyCaseIds.some(
                (oid) => !(oid in nextActiveCaseLawyers)
              );
              const ledgerLawyerSet = new Set(Object.values(nextActiveCaseLawyers));
              const partyLawyerSet = new Set(nextAssignedLawyerIds);
              const setsMatchExactly =
                ledgerLawyerSet.size === partyLawyerSet.size &&
                Array.from(ledgerLawyerSet).every((lid) => partyLawyerSet.has(lid));
              if (!hasUnledgeredOwnerOnly && setsMatchExactly) {
                nextOwnerOnlyVerified = true;
              }
            }
          }

          // SEC-02-A: Whenever owner seals `ownerOnlyVerified` from false -> true, the party
          // document MUST be updated in the same transaction so Firestore Rules can verify
          // `partyWasTouched(partyPath)` via `getAfter()`.
          const partyWriteRequired =
            partyChanged || (pSnap.exists && nextOwnerOnlyVerified !== prevOwnerOnlyVerified);

          stagedWrites.push({
            party,
            nextLedger: {
              exists: lSnap.exists,
              partyCollection: party.collection,
              partyId: party.id,
              version: lSnap.version + 1,
              activeCaseLawyers: nextActiveCaseLawyers,
              lastCaseId: caseId,
              ownerOnlyVerified: nextOwnerOnlyVerified,
              updatedBy: actorUid,
            },
            partyChanged: partyWriteRequired,
            nextAssignedLawyerIds,
          });
        }

        // ---- PHASE C: ALL ATOMIC WRITES ----
        if (params.caseWrite && tx.writeCase) {
          await tx.writeCase(params.caseWrite);
        }

        let updatedCount = 0;
        let skippedCount = 0;

        for (const item of stagedWrites) {
          await tx.setPartyLedger(item.party, item.nextLedger);
          if (item.partyChanged) {
            await tx.setPartyAssignedLawyerIds(
              item.party.collection,
              item.party.id,
              item.nextAssignedLawyerIds
            );
            updatedCount += 1;
          } else {
            skippedCount += 1;
          }
        }

        return { updatedCount, skippedCount };
      });

      return {
        ok: true,
        updatedCount: txResult.updatedCount,
        skippedCount: txResult.skippedCount,
        failures: [],
      };
    } catch (err) {
      knownPreviousCase = observedLivePrevCase;

      if (err instanceof SyncStageError && !err.retryable) {
        const fallbackParty = err.party ??
          extractCaseParties(params.nextCase ?? knownPreviousCase)[0] ?? {
            collection: 'clients' as PartyCollection,
            id: caseId,
          };
        const failure: PartySyncFailure = {
          collection: fallbackParty.collection,
          id: fallbackParty.id,
          stage: err.stage,
          reasonCode: err.reasonCode,
          message: err.message,
        };
        return {
          ok: false,
          updatedCount: 0,
          skippedCount: 0,
          failures: [failure],
          errorMessageAr: buildPartySyncErrorMessageAr([failure]),
        };
      }

      let retryable = isRetryableTransactionError(err);
      if (!retryable && attempt < maxConflictRetries && observedLedgerVersions.size > 0) {
        // Under strict getAfter() exact-set rules, a concurrent commit to the same party
        // ledger can cause Firestore Rules to reject a stale commit with PERMISSION_DENIED
        // before MVCC returns ABORTED. Only treat this as retryable when a party ledger's
        // version has provably advanced concurrently (never masking genuine permission denials).
        for (const entry of observedLedgerVersions.values()) {
          try {
            const latestVersion = await store.getPartyLedgerVersion(entry.party);
            if (latestVersion !== entry.version) {
              retryable = true;
              break;
            }
          } catch {
            // If we cannot verify version advancement, fail closed (do not retry).
            break;
          }
        }
      }
      if (retryable && attempt < maxConflictRetries) {
        const jitter = Math.floor(Math.random() * 15);
        await sleep(retryBaseDelayMs * Math.pow(2, Math.min(attempt, 4)) + jitter);
        continue;
      }

      const fallbackParty =
        (err instanceof SyncStageError ? err.party : undefined) ??
        extractCaseParties(params.nextCase ?? knownPreviousCase)[0] ?? {
          collection: 'clients' as PartyCollection,
          id: caseId,
        };
      const failure: PartySyncFailure = {
        collection: fallbackParty.collection,
        id: fallbackParty.id,
        stage: retryable ? 'transaction' : 'write',
        reasonCode: retryable ? 'TRANSACTION_CONFLICT' : 'WRITE_FAILED',
        message: err instanceof Error ? err.message : 'Coordinated transaction failed',
      };
      return {
        ok: false,
        updatedCount: 0,
        skippedCount: 0,
        failures: [failure],
        errorMessageAr: buildPartySyncErrorMessageAr([failure]),
      };
    }
  }

  const fallbackParty = extractCaseParties(params.nextCase ?? knownPreviousCase)[0] ?? {
    collection: 'clients' as PartyCollection,
    id: caseId,
  };
  const failure: PartySyncFailure = {
    collection: fallbackParty.collection,
    id: fallbackParty.id,
    stage: 'transaction',
    reasonCode: 'TRANSACTION_CONFLICT',
    message: 'Max transaction retries exceeded',
  };
  return {
    ok: false,
    updatedCount: 0,
    skippedCount: 0,
    failures: [failure],
    errorMessageAr: buildPartySyncErrorMessageAr([failure]),
  };
}

async function resolveVerifiedRemovals(
  diff: PartyAssignmentDiff,
  store: PartyAssignmentStore,
  excludedCaseId: string
): Promise<string[]> {
  if (diff.removeLawyerIds.length === 0 || !store.hasOtherActiveCaseForLawyer) {
    return diff.removeLawyerIds;
  }

  const verifiedRemovals: string[] = [];
  for (const lawyerId of diff.removeLawyerIds) {
    let stillAssignedElsewhere: boolean;
    try {
      stillAssignedElsewhere = await store.hasOtherActiveCaseForLawyer({
        lawyerId,
        party: diff.party,
        excludedCaseId,
      });
    } catch (err) {
      throw new SyncStageError(
        'verify_cases',
        'VERIFY_CASES_FAILED',
        err instanceof Error ? err.message : 'Failed to verify active cases',
        false
      );
    }

    if (!stillAssignedElsewhere) {
      verifiedRemovals.push(lawyerId);
    }
  }

  return verifiedRemovals;
}

/**
 * Legacy/standalone diff executor preserved for backward compatibility with unit tests
 * and direct per-party sync fixtures. Production case mutations use
 * `executeCoordinatedCasePartyMutation` for full multi-document atomicity.
 */
export async function executePartyAssignmentSync(
  diffs: PartyAssignmentDiff[],
  store: PartyAssignmentStore,
  options: ExecutePartySyncOptions = {}
): Promise<PartySyncResult> {
  if (diffs.length === 0) {
    return { ok: true, updatedCount: 0, skippedCount: 0, failures: [] };
  }

  const excludedCaseId = cleanId(options.excludedCaseId);
  const maxConflictRetries = options.maxConflictRetries ?? DEFAULT_TRANSACTION_CONFLICT_RETRIES;
  const retryBaseDelayMs = options.retryBaseDelayMs ?? 25;

  let updatedCount = 0;
  let skippedCount = 0;
  const failures: PartySyncFailure[] = [];

  await Promise.all(
    diffs.map(async (diff) => {
      const { collection, id } = diff.party;

      for (let attempt = 0; attempt <= maxConflictRetries; attempt += 1) {
        try {
          const verifiedRemoveLawyerIds = await resolveVerifiedRemovals(
            diff,
            store,
            excludedCaseId
          );

          if (diff.addLawyerIds.length === 0 && verifiedRemoveLawyerIds.length === 0) {
            skippedCount += 1;
            return;
          }

          const runBody = async (tx: PartyTransactionContext): Promise<'updated' | 'skipped'> => {
            let existingRecord: { exists: boolean; assignedLawyerIds: string[] };
            try {
              existingRecord = await tx.getAssignedLawyerIds(collection, id);
            } catch (err) {
              if (isRetryableTransactionError(err)) throw err;
              throw new SyncStageError(
                'read',
                'READ_FAILED',
                err instanceof Error ? err.message : 'Read failed',
                false
              );
            }

            if (!existingRecord.exists) {
              throw new SyncStageError(
                'read',
                'NOT_FOUND',
                `Document ${collection}/${id} does not exist`,
                false
              );
            }

            const computed = computeNextAssignedLawyerIds(
              existingRecord.assignedLawyerIds,
              diff.addLawyerIds,
              verifiedRemoveLawyerIds
            );

            if (!computed.ok) {
              throw new SyncStageError('validate', computed.reasonCode, computed.message, false);
            }

            if (!computed.changed) {
              return 'skipped';
            }

            try {
              await tx.setAssignedLawyerIds(collection, id, computed.nextIds);
              return 'updated';
            } catch (err) {
              if (isRetryableTransactionError(err)) throw err;
              throw new SyncStageError(
                'write',
                'WRITE_FAILED',
                err instanceof Error ? err.message : 'Write failed',
                false
              );
            }
          };

          let outcome: 'updated' | 'skipped';
          if (store.runPartyTransaction) {
            outcome = await store.runPartyTransaction(diff.party, runBody);
          } else if (store.getAssignedLawyerIds && store.setAssignedLawyerIds) {
            outcome = await runBody({
              getAssignedLawyerIds: store.getAssignedLawyerIds.bind(store),
              setAssignedLawyerIds: store.setAssignedLawyerIds.bind(store),
            });
          } else {
            throw new SyncStageError(
              'transaction',
              'WRITE_FAILED',
              'PartyAssignmentStore is missing transaction or read/write handlers',
              false
            );
          }

          if (outcome === 'updated') {
            updatedCount += 1;
          } else {
            skippedCount += 1;
          }
          return;
        } catch (err) {
          if (err instanceof SyncStageError && !err.retryable) {
            failures.push({
              collection,
              id,
              stage: err.stage,
              reasonCode: err.reasonCode,
              message: err.message,
            });
            return;
          }

          const retryable = isRetryableTransactionError(err);
          if (retryable && attempt < maxConflictRetries) {
            const jitter = Math.floor(Math.random() * 15);
            await sleep(retryBaseDelayMs * Math.pow(2, attempt) + jitter);
            continue;
          }

          failures.push({
            collection,
            id,
            stage: retryable ? 'transaction' : 'write',
            reasonCode: retryable ? 'TRANSACTION_CONFLICT' : 'WRITE_FAILED',
            message: err instanceof Error ? err.message : 'Transaction failed',
          });
          return;
        }
      }
    })
  );

  if (failures.length > 0) {
    return {
      ok: false,
      updatedCount,
      skippedCount,
      failures,
      errorMessageAr: buildPartySyncErrorMessageAr(failures),
    };
  }

  return {
    ok: true,
    updatedCount,
    skippedCount,
    failures: [],
  };
}
