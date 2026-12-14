/**
 * SEC-02: Pure, deterministic planner and strict executor for synchronizing
 * `assignedLawyerIds` across `clients`, `opponents`, and `power_of_attorneys`
 * whenever a case is created, edited, reassigned, unassigned, soft-deleted,
 * or restored from Trash.
 *
 * Guarantees:
 * - Never swallows read/write errors silently.
 * - Revokes a previously assigned lawyer when removed from a case ONLY if
 *   that lawyer has no other active (non-deleted) case referencing the same party.
 * - Preserves all other existing lawyer UIDs on the party document.
 * - Enforces the Firestore Rules 20-element bound on `assignedLawyerIds`.
 */

export type PartyCollection = 'clients' | 'opponents' | 'power_of_attorneys';

export const MAX_ASSIGNED_LAWYERS_PER_PARTY = 20;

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
  stage: 'read' | 'validate' | 'write' | 'authorization';
  reasonCode:
    | 'NOT_FOUND'
    | 'READ_FAILED'
    | 'WRITE_FAILED'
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

export interface PartyAssignmentStore {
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

const COLLECTION_LABELS_AR: Record<PartyCollection, string> = {
  clients: 'الموكل',
  opponents: 'الخصم',
  power_of_attorneys: 'الوكالة',
};

function cleanId(value?: string | null): string {
  return typeof value === 'string' ? value.trim() : '';
}

function partyKey(party: PartyRef): string {
  return `${party.collection}:${party.id}`;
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
 */
export function planCasePartyAssignmentDiffs(
  previousCase: CasePartySnapshot | null | undefined,
  nextCase: CasePartySnapshot | null | undefined,
  allCases: CasePartySnapshot[]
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
  const hasLimit = failures.some((f) => f.reasonCode === 'LIMIT_EXCEEDED');
  if (hasLimit) {
    return `تم حفظ بيانات القضية، لكن تعذّر مزامنة صلاحيات الوصول على (${labels}) لتجاوز الحد الأقصى للمحامين المعيّنين (${MAX_ASSIGNED_LAWYERS_PER_PARTY}). يُرجى مراجعة المالك.`;
  }
  return `تم حفظ بيانات القضية، لكن فشل تحديث صلاحيات الوصول على (${labels}) (${failures.length} سجل). لم تكتمل المزامنة — يُرجى إعادة المحاولة أو مراجعة صلاحيات الحساب.`;
}

/**
 * Executes all planned party assignment diffs against `store` without swallowing
 * any error. Every read, validation, or write failure is captured and surfaced.
 */
export async function executePartyAssignmentSync(
  diffs: PartyAssignmentDiff[],
  store: PartyAssignmentStore
): Promise<PartySyncResult> {
  if (diffs.length === 0) {
    return { ok: true, updatedCount: 0, skippedCount: 0, failures: [] };
  }

  let updatedCount = 0;
  let skippedCount = 0;
  const failures: PartySyncFailure[] = [];

  await Promise.all(
    diffs.map(async (diff) => {
      const { collection, id } = diff.party;
      let existingRecord: { exists: boolean; assignedLawyerIds: string[] };

      try {
        existingRecord = await store.getAssignedLawyerIds(collection, id);
      } catch (err) {
        failures.push({
          collection,
          id,
          stage: 'read',
          reasonCode: 'READ_FAILED',
          message: err instanceof Error ? err.message : 'Read failed',
        });
        return;
      }

      if (!existingRecord.exists) {
        failures.push({
          collection,
          id,
          stage: 'read',
          reasonCode: 'NOT_FOUND',
          message: `Document ${collection}/${id} does not exist`,
        });
        return;
      }

      const computed = computeNextAssignedLawyerIds(
        existingRecord.assignedLawyerIds,
        diff.addLawyerIds,
        diff.removeLawyerIds
      );

      if (!computed.ok) {
        failures.push({
          collection,
          id,
          stage: 'validate',
          reasonCode: computed.reasonCode,
          message: computed.message,
        });
        return;
      }

      if (!computed.changed) {
        skippedCount += 1;
        return;
      }

      try {
        await store.setAssignedLawyerIds(collection, id, computed.nextIds);
        updatedCount += 1;
      } catch (err) {
        failures.push({
          collection,
          id,
          stage: 'write',
          reasonCode: 'WRITE_FAILED',
          message: err instanceof Error ? err.message : 'Write failed',
        });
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
