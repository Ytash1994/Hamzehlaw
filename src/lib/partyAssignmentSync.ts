/**
 * SEC-02: Pure, deterministic planner and atomic transactional executor for synchronizing
 * `assignedLawyerIds` across `clients`, `opponents`, and `power_of_attorneys`
 * whenever a case is created, edited, reassigned, unassigned, soft-deleted,
 * or restored from Trash.
 *
 * Guarantees:
 * - Uses atomic transactions (`runPartyTransaction` -> Firestore `runTransaction`) to
 *   prevent Lost Updates under concurrent modifications.
 * - Re-verifies live active (non-deleted) cases via `hasOtherActiveCaseForLawyer` before
 *   revoking any lawyer's access, failing closed if verification fails.
 * - Never swallows read/verify/write/transaction errors silently.
 * - Preserves all other existing lawyer UIDs on the party document.
 * - Enforces the Firestore Rules 20-element bound on `assignedLawyerIds`.
 * - Idempotent: repeated runs or retries after partial failures produce identical
 *   deduplicated arrays with zero duplicate permissions.
 */

export type PartyCollection = 'clients' | 'opponents' | 'power_of_attorneys';

export const MAX_ASSIGNED_LAWYERS_PER_PARTY = 20;
export const DEFAULT_TRANSACTION_CONFLICT_RETRIES = 5;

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
  isDeleted?: boolean;
}

export interface PartyAssignmentDiff {
  party: PartyRef;
  addLawyerIds: string[];
  removeLawyerIds: string[];
}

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
    | 'UNAUTHORIZED_ACTOR';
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

class SyncStageError extends Error {
  stage: PartySyncFailure['stage'];
  reasonCode: PartySyncFailure['reasonCode'];
  retryable: boolean;

  constructor(
    stage: PartySyncFailure['stage'],
    reasonCode: PartySyncFailure['reasonCode'],
    message: string,
    retryable = false
  ) {
    super(message);
    this.name = 'SyncStageError';
    this.stage = stage;
    this.reasonCode = reasonCode;
    this.retryable = retryable;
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
    message.includes('concurrent modification')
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
 * is emitted as a candidate in `removeLawyerIds` so `executePartyAssignmentSync` can
 * make the authoritative revocation decision using a fresh paginated Firestore query.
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
  if (failures.some((f) => f.reasonCode === 'LIMIT_EXCEEDED')) {
    return `تم حفظ بيانات القضية، لكن تعذّر مزامنة صلاحيات الوصول على (${labels}) لتجاوز الحد الأقصى للمحامين المعيّنين (${MAX_ASSIGNED_LAWYERS_PER_PARTY}). يُرجى مراجعة المالك.`;
  }
  if (failures.some((f) => f.reasonCode === 'VERIFY_CASES_FAILED')) {
    return `تم حفظ بيانات القضية، لكن تعذّر التحقق الكامل من القضايا النشطة قبل تحديث صلاحيات (${labels}). لم تُسحب أي صلاحية حفاظاً على سلامة الوصول — يُرجى إعادة المحاولة.`;
  }
  if (failures.some((f) => f.reasonCode === 'TRANSACTION_CONFLICT')) {
    return `تم حفظ بيانات القضية، لكن تعارضت عملية تحديث صلاحيات (${labels}) مع تعديل متزامن آخر. يُرجى إعادة المحاولة لإكمال المزامنة.`;
  }
  return `تم حفظ بيانات القضية، لكن فشل تحديث صلاحيات الوصول على (${labels}) (${failures.length} سجل). لم تكتمل المزامنة — يُرجى إعادة المحاولة أو مراجعة صلاحيات الحساب.`;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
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
 * Executes all planned party assignment diffs against `store` atomically and without
 * swallowing any error.
 *
 * - Runs each party update inside `store.runPartyTransaction` when available (preventing
 *   Lost Updates under concurrent updates).
 * - Re-verifies active cases via `store.hasOtherActiveCaseForLawyer` before each
 *   revocation attempt (including on contention retries).
 * - Retries bounded transient transaction conflicts safely; fails fast on non-retryable
 *   errors (`NOT_FOUND`, `LIMIT_EXCEEDED`, `VERIFY_CASES_FAILED`, permission denials).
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
          // 1. Live active-case verification before revoking any lawyer
          const verifiedRemoveLawyerIds = await resolveVerifiedRemovals(
            diff,
            store,
            excludedCaseId
          );

          if (diff.addLawyerIds.length === 0 && verifiedRemoveLawyerIds.length === 0) {
            skippedCount += 1;
            return;
          }

          // 2. Atomic transactional read-modify-write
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
