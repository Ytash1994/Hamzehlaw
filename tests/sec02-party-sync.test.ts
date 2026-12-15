import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNextAssignedLawyerIds,
  executeCoordinatedCasePartyMutation,
  executePartyAssignmentSync,
  hasAssignmentStructureChanged,
  makePartyLedgerId,
  MAX_ASSIGNED_LAWYERS_PER_PARTY,
  planCasePartyAssignmentDiffs,
  type CasePartySnapshot,
  type CoordinatedCaseWrite,
  type CoordinatedPartyStore,
  type PartyAssignmentLedger,
  type PartyAssignmentStore,
  type PartyCollection,
  type PartyRef,
} from '../src/lib/partyAssignmentSync';

class InMemoryPartyStore implements PartyAssignmentStore {
  docs = new Map<string, string[]>();
  failReads = new Set<string>();
  failWrites = new Set<string>();
  writeCount = 0;

  seed(collection: PartyCollection, id: string, assignedLawyerIds: string[]) {
    this.docs.set(`${collection}:${id}`, [...assignedLawyerIds]);
  }

  read(collection: PartyCollection, id: string): string[] | undefined {
    return this.docs.get(`${collection}:${id}`);
  }

  async getAssignedLawyerIds(collection: PartyCollection, id: string) {
    const key = `${collection}:${id}`;
    if (this.failReads.has(key)) {
      throw new Error(`Simulated read failure for ${key}`);
    }
    if (!this.docs.has(key)) {
      return { exists: false, assignedLawyerIds: [] };
    }
    return { exists: true, assignedLawyerIds: [...(this.docs.get(key) ?? [])] };
  }

  async setAssignedLawyerIds(
    collection: PartyCollection,
    id: string,
    nextAssignedLawyerIds: string[]
  ) {
    const key = `${collection}:${id}`;
    if (this.failWrites.has(key)) {
      throw new Error(`Simulated write permission-denied for ${key}`);
    }
    this.writeCount += 1;
    this.docs.set(key, [...nextAssignedLawyerIds]);
  }
}

describe('SEC-02: Case Party Assignment Sync & Revocation', () => {
  it('adds assigned lawyer to client, opponents, and POA on case creation while preserving existing lawyers', async () => {
    const store = new InMemoryPartyStore();
    store.seed('clients', 'c1', ['lawyer_other']);
    store.seed('opponents', 'o1', []);
    store.seed('opponents', 'o2', ['lawyer_other']);
    store.seed('power_of_attorneys', 'poa1', []);

    const newCase: CasePartySnapshot = {
      id: 'case1',
      clientId: 'c1',
      opponentIds: ['o1', 'o2'],
      poaId: 'poa1',
      assignedLawyerId: 'lawyer_1',
      isDeleted: false,
    };

    const diffs = planCasePartyAssignmentDiffs(null, newCase, []);
    const res = await executePartyAssignmentSync(diffs, store);

    assert.equal(res.ok, true);
    assert.equal(res.failures.length, 0);
    assert.equal(res.updatedCount, 4);
    assert.deepEqual(store.read('clients', 'c1'), ['lawyer_other', 'lawyer_1']);
    assert.deepEqual(store.read('opponents', 'o1'), ['lawyer_1']);
    assert.deepEqual(store.read('opponents', 'o2'), ['lawyer_other', 'lawyer_1']);
    assert.deepEqual(store.read('power_of_attorneys', 'poa1'), ['lawyer_1']);
  });

  it('revokes previous lawyer when reassigned to another lawyer and no other active case remains', async () => {
    const store = new InMemoryPartyStore();
    store.seed('clients', 'c1', ['lawyer_1', 'lawyer_other']);
    store.seed('opponents', 'o1', ['lawyer_1']);
    store.seed('power_of_attorneys', 'poa1', ['lawyer_1', 'lawyer_other']);

    const prevCase: CasePartySnapshot = {
      id: 'case1',
      clientId: 'c1',
      opponentIds: ['o1'],
      poaId: 'poa1',
      assignedLawyerId: 'lawyer_1',
      isDeleted: false,
    };
    const nextCase: CasePartySnapshot = {
      ...prevCase,
      assignedLawyerId: 'lawyer_2',
    };

    // Another case exists for lawyer_1 on c1, but it is soft-deleted -> must NOT keep access!
    const deletedOtherCase: CasePartySnapshot = {
      id: 'case_deleted',
      clientId: 'c1',
      opponentIds: ['o1'],
      poaId: 'poa1',
      assignedLawyerId: 'lawyer_1',
      isDeleted: true,
    };

    const diffs = planCasePartyAssignmentDiffs(prevCase, nextCase, [prevCase, deletedOtherCase]);
    const res = await executePartyAssignmentSync(diffs, store);

    assert.equal(res.ok, true);
    assert.deepEqual(store.read('clients', 'c1'), ['lawyer_other', 'lawyer_2']);
    assert.deepEqual(store.read('opponents', 'o1'), ['lawyer_2']);
    assert.deepEqual(store.read('power_of_attorneys', 'poa1'), ['lawyer_other', 'lawyer_2']);
  });

  it('PRESERVES previous lawyer access on parties shared with another active case while revoking unshared parties', async () => {
    const store = new InMemoryPartyStore();
    store.seed('clients', 'c1', ['lawyer_1', 'lawyer_3']);
    store.seed('opponents', 'o1', ['lawyer_1']);
    store.seed('opponents', 'o2', ['lawyer_1']);
    store.seed('power_of_attorneys', 'poa1', ['lawyer_1']);

    const prevCase: CasePartySnapshot = {
      id: 'case1',
      clientId: 'c1',
      opponentIds: ['o1', 'o2'],
      poaId: 'poa1',
      assignedLawyerId: 'lawyer_1',
      isDeleted: false,
    };
    const nextCase: CasePartySnapshot = {
      ...prevCase,
      assignedLawyerId: 'lawyer_2',
    };
    // lawyer_1 is STILL actively assigned to case2 involving c1 and o1 (NOT o2, NOT poa1)
    const otherActiveCase: CasePartySnapshot = {
      id: 'case2',
      clientId: 'c1',
      opponentIds: ['o1'],
      assignedLawyerId: 'lawyer_1',
      isDeleted: false,
    };

    const diffs = planCasePartyAssignmentDiffs(prevCase, nextCase, [prevCase, otherActiveCase]);
    const res = await executePartyAssignmentSync(diffs, store);

    assert.equal(res.ok, true);
    // c1 & o1 keep lawyer_1 AND add lawyer_2 (and preserve lawyer_3 on c1)
    assert.deepEqual(store.read('clients', 'c1'), ['lawyer_1', 'lawyer_3', 'lawyer_2']);
    assert.deepEqual(store.read('opponents', 'o1'), ['lawyer_1', 'lawyer_2']);
    // o2 & poa1 revoke lawyer_1 and grant lawyer_2
    assert.deepEqual(store.read('opponents', 'o2'), ['lawyer_2']);
    assert.deepEqual(store.read('power_of_attorneys', 'poa1'), ['lawyer_2']);
  });

  it('revokes lawyer when removing an opponent, changing client, or detaching POA on edit', async () => {
    const store = new InMemoryPartyStore();
    store.seed('clients', 'c1', ['lawyer_1']);
    store.seed('clients', 'c2', []);
    store.seed('opponents', 'o1', ['lawyer_1']);
    store.seed('opponents', 'o2', ['lawyer_1']);
    store.seed('power_of_attorneys', 'poa1', ['lawyer_1']);

    const prevCase: CasePartySnapshot = {
      id: 'case1',
      clientId: 'c1',
      opponentIds: ['o1', 'o2'],
      poaId: 'poa1',
      assignedLawyerId: 'lawyer_1',
      isDeleted: false,
    };
    const nextCase: CasePartySnapshot = {
      id: 'case1',
      clientId: 'c2',
      opponentIds: ['o1'],
      poaId: undefined,
      assignedLawyerId: 'lawyer_1',
      isDeleted: false,
    };

    const diffs = planCasePartyAssignmentDiffs(prevCase, nextCase, [prevCase]);
    const res = await executePartyAssignmentSync(diffs, store);

    assert.equal(res.ok, true);
    assert.deepEqual(store.read('clients', 'c1'), []);
    assert.deepEqual(store.read('clients', 'c2'), ['lawyer_1']);
    assert.deepEqual(store.read('opponents', 'o1'), ['lawyer_1']);
    assert.deepEqual(store.read('opponents', 'o2'), []);
    assert.deepEqual(store.read('power_of_attorneys', 'poa1'), []);
  });

  it('revokes lawyer when unassigning (empty assignedLawyerId) or soft-deleting a case, and restores on restore', async () => {
    const store = new InMemoryPartyStore();
    store.seed('clients', 'c1', ['lawyer_1', 'lawyer_other']);
    store.seed('opponents', 'o1', ['lawyer_1']);

    const activeCase: CasePartySnapshot = {
      id: 'case1',
      clientId: 'c1',
      opponentIds: ['o1'],
      assignedLawyerId: 'lawyer_1',
      isDeleted: false,
    };

    // Soft-delete
    const softDeletedCase: CasePartySnapshot = { ...activeCase, isDeleted: true };
    const delDiffs = planCasePartyAssignmentDiffs(activeCase, softDeletedCase, [activeCase]);
    const delRes = await executePartyAssignmentSync(delDiffs, store);
    assert.equal(delRes.ok, true);
    assert.deepEqual(store.read('clients', 'c1'), ['lawyer_other']);
    assert.deepEqual(store.read('opponents', 'o1'), []);

    // Restore from Trash
    const restoreDiffs = planCasePartyAssignmentDiffs(softDeletedCase, activeCase, [softDeletedCase]);
    const restoreRes = await executePartyAssignmentSync(restoreDiffs, store);
    assert.equal(restoreRes.ok, true);
    assert.deepEqual(store.read('clients', 'c1'), ['lawyer_other', 'lawyer_1']);
    assert.deepEqual(store.read('opponents', 'o1'), ['lawyer_1']);

    // Unassign lawyer
    const unassignedCase: CasePartySnapshot = { ...activeCase, assignedLawyerId: '' };
    const unassignDiffs = planCasePartyAssignmentDiffs(activeCase, unassignedCase, [activeCase]);
    const unassignRes = await executePartyAssignmentSync(unassignDiffs, store);
    assert.equal(unassignRes.ok, true);
    assert.deepEqual(store.read('clients', 'c1'), ['lawyer_other']);
    assert.deepEqual(store.read('opponents', 'o1'), []);
  });

  it('NEVER swallows partial or full Firestore write/read/not-found failures', async () => {
    const store = new InMemoryPartyStore();
    store.seed('clients', 'c1', []);
    store.seed('opponents', 'o1', []);
    // poa1 deliberately missing (NOT_FOUND); o1 fails write
    store.failWrites.add('opponents:o1');

    const newCase: CasePartySnapshot = {
      id: 'case1',
      clientId: 'c1',
      opponentIds: ['o1'],
      poaId: 'poa_missing',
      assignedLawyerId: 'lawyer_1',
      isDeleted: false,
    };

    const diffs = planCasePartyAssignmentDiffs(null, newCase, []);
    const res = await executePartyAssignmentSync(diffs, store);

    assert.equal(res.ok, false);
    assert.equal(res.updatedCount, 1); // c1 succeeded
    assert.equal(res.failures.length, 2); // o1 write failed + poa_missing not found
    assert.ok(res.failures.some((f) => f.collection === 'opponents' && f.reasonCode === 'WRITE_FAILED'));
    assert.ok(res.failures.some((f) => f.collection === 'power_of_attorneys' && f.reasonCode === 'NOT_FOUND'));
    assert.ok(res.errorMessageAr && res.errorMessageAr.includes('الخصم'));
    assert.ok(res.errorMessageAr && res.errorMessageAr.includes('الوكالة'));
  });

  it('fails explicitly when assignedLawyerIds would exceed Firestore Rules 20-element limit', async () => {
    const existing = Array.from({ length: MAX_ASSIGNED_LAWYERS_PER_PARTY }, (_, i) => `l_${i}`);
    const computed = computeNextAssignedLawyerIds(existing, ['l_overflow'], []);
    assert.equal(computed.ok, false);
    if (!computed.ok) {
      assert.equal(computed.reasonCode, 'LIMIT_EXCEEDED');
    }

    const store = new InMemoryPartyStore();
    store.seed('clients', 'c_full', existing);
    const diffs = planCasePartyAssignmentDiffs(
      null,
      { id: 'c_new', clientId: 'c_full', assignedLawyerId: 'l_overflow', isDeleted: false },
      []
    );
    const res = await executePartyAssignmentSync(diffs, store);
    assert.equal(res.ok, false);
    assert.equal(res.failures[0]?.reasonCode, 'LIMIT_EXCEEDED');
    assert.ok(res.errorMessageAr?.includes('20'));
  });

  it('handles legacy records missing assignedLawyerIds cleanly and detects structural changes accurately', () => {
    const computed = computeNextAssignedLawyerIds(undefined, ['lawyer_1'], []);
    assert.equal(computed.ok, true);
    if (computed.ok) {
      assert.deepEqual(computed.nextIds, ['lawyer_1']);
      assert.equal(computed.changed, true);
    }

    const base: CasePartySnapshot = {
      id: 'case1',
      clientId: 'c1',
      opponentIds: ['o1', 'o2'],
      poaId: 'poa1',
      assignedLawyerId: 'lawyer_1',
      isDeleted: false,
    };
    assert.equal(hasAssignmentStructureChanged(base, { ...base, opponentIds: ['o2', 'o1'] }), false);
    assert.equal(hasAssignmentStructureChanged(base, { ...base, assignedLawyerId: 'lawyer_2' }), true);
    assert.equal(hasAssignmentStructureChanged(base, { ...base, opponentIds: ['o1'] }), true);
    assert.equal(hasAssignmentStructureChanged(base, { ...base, isDeleted: true }), true);
  });
});

/**
 * Optimistic-Concurrency (MVCC) Transactional Store simulating real Firestore `runTransaction`
 * semantics: tracks monotonic document versions, injects async yield between read and commit
 * so concurrent operations genuinely overlap, and aborts with `code: 'aborted'` when a
 * document's version changed mid-transaction.
 */
class TransactionalMvccStore implements PartyAssignmentStore {
  docs = new Map<string, { version: number; assignedLawyerIds: string[] }>();
  activeCases = new Map<string, CasePartySnapshot>();
  failNextWriteFor = new Set<string>();
  permanentWriteErrorFor = new Set<string>();
  failVerifyCases = false;
  conflictAbortCount = 0;
  transactionAttempts = 0;
  readDelayMs = 20;

  seedParty(collection: PartyCollection, id: string, assignedLawyerIds: string[]) {
    this.docs.set(`${collection}:${id}`, { version: 1, assignedLawyerIds: [...assignedLawyerIds] });
  }

  upsertCase(c: CasePartySnapshot) {
    this.activeCases.set(c.id, { ...c });
  }

  readParty(collection: PartyCollection, id: string): string[] | undefined {
    return this.docs.get(`${collection}:${id}`)?.assignedLawyerIds;
  }

  async hasOtherActiveCaseForLawyer({
    lawyerId,
    party,
    excludedCaseId,
  }: {
    lawyerId: string;
    party: { collection: PartyCollection; id: string };
    excludedCaseId: string;
  }): Promise<boolean> {
    if (this.failVerifyCases) {
      throw new Error('Simulated Firestore active-case query failure');
    }
    for (const c of this.activeCases.values()) {
      if (c.isDeleted || c.id === excludedCaseId) continue;
      if (c.assignedLawyerId !== lawyerId) continue;
      if (party.collection === 'clients' && c.clientId === party.id) return true;
      if (party.collection === 'opponents' && (c.opponentIds ?? []).includes(party.id)) return true;
      if (party.collection === 'power_of_attorneys' && c.poaId === party.id) return true;
    }
    return false;
  }

  async runPartyTransaction<T>(
    party: { collection: PartyCollection; id: string },
    updateFn: (tx: {
      getAssignedLawyerIds: (
        collection: PartyCollection,
        id: string
      ) => Promise<{ exists: boolean; assignedLawyerIds: string[] }>;
      setAssignedLawyerIds: (
        collection: PartyCollection,
        id: string,
        nextAssignedLawyerIds: string[]
      ) => Promise<void>;
    }) => Promise<T>
  ): Promise<T> {
    this.transactionAttempts += 1;
    const key = `${party.collection}:${party.id}`;
    let readVersion: number | null = null;
    let stagedWrite: string[] | null = null;

    const result = await updateFn({
      getAssignedLawyerIds: async (collection, id) => {
        const k = `${collection}:${id}`;
        const entry = this.docs.get(k);
        if (!entry) return { exists: false, assignedLawyerIds: [] };
        readVersion = entry.version;
        const snapshot = [...entry.assignedLawyerIds];
        // Deliberately yield to force genuine read/write overlap under Promise.all
        await new Promise((r) => setTimeout(r, this.readDelayMs));
        return { exists: true, assignedLawyerIds: snapshot };
      },
      setAssignedLawyerIds: async (collection, id, nextIds) => {
        const k = `${collection}:${id}`;
        if (this.permanentWriteErrorFor.has(k)) {
          throw new Error(`permission-denied on ${k}`);
        }
        if (this.failNextWriteFor.has(k)) {
          this.failNextWriteFor.delete(k);
          throw new Error(`transient network error on ${k}`);
        }
        stagedWrite = [...nextIds];
      },
    });

    if (stagedWrite !== null) {
      const current = this.docs.get(key);
      if (!current || current.version !== readVersion) {
        this.conflictAbortCount += 1;
        const abortErr = new Error('Transaction conflict: concurrent modification detected') as Error & {
          code: string;
        };
        abortErr.code = 'aborted';
        throw abortErr;
      }
      this.docs.set(key, {
        version: current.version + 1,
        assignedLawyerIds: stagedWrite,
      });
    }

    return result;
  }
}

describe('SEC-02: Concurrency, Race Conditions & Transactional Recovery', () => {
  it('prevents Lost Updates when two concurrent operations add different lawyers to the same client', async () => {
    const store = new TransactionalMvccStore();
    store.seedParty('clients', 'c1', ['lawyer_existing']);

    const caseA: CasePartySnapshot = { id: 'caseA', clientId: 'c1', assignedLawyerId: 'lawyer_A', isDeleted: false };
    const caseB: CasePartySnapshot = { id: 'caseB', clientId: 'c1', assignedLawyerId: 'lawyer_B', isDeleted: false };
    store.upsertCase(caseA);
    store.upsertCase(caseB);

    const [resA, resB] = await Promise.all([
      executePartyAssignmentSync(planCasePartyAssignmentDiffs(null, caseA, []), store, {
        excludedCaseId: 'caseA',
        retryBaseDelayMs: 5,
      }),
      executePartyAssignmentSync(planCasePartyAssignmentDiffs(null, caseB, []), store, {
        excludedCaseId: 'caseB',
        retryBaseDelayMs: 5,
      }),
    ]);

    assert.equal(resA.ok, true);
    assert.equal(resB.ok, true);
    // Prove a real MVCC contention conflict occurred AND was cleanly recovered by retry!
    assert.ok(store.conflictAbortCount >= 1, 'Expected at least 1 real MVCC conflict abort and retry');
    const finalIds = store.readParty('clients', 'c1') ?? [];
    assert.deepEqual(new Set(finalIds), new Set(['lawyer_existing', 'lawyer_A', 'lawyer_B']));
    assert.equal(finalIds.length, 3);
  });

  it('handles two concurrent edits to two different cases sharing the same client & opponent without losing any update', async () => {
    const store = new TransactionalMvccStore();
    store.seedParty('clients', 'c_shared', ['lawyer_1', 'lawyer_2']);
    store.seedParty('opponents', 'opp_shared', ['lawyer_1', 'lawyer_2']);

    const prevCase1: CasePartySnapshot = {
      id: 'case1',
      clientId: 'c_shared',
      opponentIds: ['opp_shared'],
      assignedLawyerId: 'lawyer_1',
      isDeleted: false,
    };
    const nextCase1: CasePartySnapshot = { ...prevCase1, assignedLawyerId: 'lawyer_3' };

    const prevCase2: CasePartySnapshot = {
      id: 'case2',
      clientId: 'c_shared',
      opponentIds: ['opp_shared'],
      assignedLawyerId: 'lawyer_2',
      isDeleted: false,
    };
    const nextCase2: CasePartySnapshot = { ...prevCase2, assignedLawyerId: 'lawyer_4' };

    // Both cases updated in Firestore before syncing party assignments concurrently
    store.upsertCase(nextCase1);
    store.upsertCase(nextCase2);

    const [res1, res2] = await Promise.all([
      executePartyAssignmentSync(
        planCasePartyAssignmentDiffs(prevCase1, nextCase1, [], { deferActiveCaseCheck: true }),
        store,
        { excludedCaseId: 'case1', retryBaseDelayMs: 5 }
      ),
      executePartyAssignmentSync(
        planCasePartyAssignmentDiffs(prevCase2, nextCase2, [], { deferActiveCaseCheck: true }),
        store,
        { excludedCaseId: 'case2', retryBaseDelayMs: 5 }
      ),
    ]);

    assert.equal(res1.ok, true);
    assert.equal(res2.ok, true);
    assert.ok(store.conflictAbortCount >= 1);
    assert.deepEqual(new Set(store.readParty('clients', 'c_shared')), new Set(['lawyer_3', 'lawyer_4']));
    assert.deepEqual(new Set(store.readParty('opponents', 'opp_shared')), new Set(['lawyer_3', 'lawyer_4']));
  });

  it('re-verifies live active cases from store before revoking a lawyer who remains assigned on another case (even with stale UI allCases)', async () => {
    const store = new TransactionalMvccStore();
    store.seedParty('clients', 'c1', ['lawyer_1']);

    const prevCase1: CasePartySnapshot = { id: 'case1', clientId: 'c1', assignedLawyerId: 'lawyer_1', isDeleted: false };
    const nextCase1: CasePartySnapshot = { ...prevCase1, assignedLawyerId: 'lawyer_2' };
    // Another active case exists in Firestore for lawyer_1 on c1 (missing from stale UI allCases=[])
    store.upsertCase(nextCase1);
    store.upsertCase({ id: 'case2_live', clientId: 'c1', assignedLawyerId: 'lawyer_1', isDeleted: false });

    const diffs = planCasePartyAssignmentDiffs(prevCase1, nextCase1, [], { deferActiveCaseCheck: true });
    const res = await executePartyAssignmentSync(diffs, store, { excludedCaseId: 'case1' });

    assert.equal(res.ok, true);
    assert.deepEqual(new Set(store.readParty('clients', 'c1')), new Set(['lawyer_1', 'lawyer_2']));
  });

  it('preserves lawyer_1 when transferring Case 1 to lawyer_2 concurrently with editing shared Case 2 for lawyer_1', async () => {
    const store = new TransactionalMvccStore();
    store.seedParty('clients', 'c1', ['lawyer_1']);
    store.seedParty('opponents', 'opp1', ['lawyer_1']);

    const prevCase1: CasePartySnapshot = { id: 'case1', clientId: 'c1', opponentIds: ['opp1'], assignedLawyerId: 'lawyer_1', isDeleted: false };
    const nextCase1: CasePartySnapshot = { ...prevCase1, assignedLawyerId: 'lawyer_2' };
    const sharedCase2: CasePartySnapshot = { id: 'case2', clientId: 'c1', opponentIds: ['opp1'], assignedLawyerId: 'lawyer_1', isDeleted: false };

    store.upsertCase(nextCase1);
    store.upsertCase(sharedCase2);

    const [transferRes, sharedEditRes] = await Promise.all([
      executePartyAssignmentSync(
        planCasePartyAssignmentDiffs(prevCase1, nextCase1, [], { deferActiveCaseCheck: true }),
        store,
        { excludedCaseId: 'case1', retryBaseDelayMs: 5 }
      ),
      executePartyAssignmentSync(
        planCasePartyAssignmentDiffs(null, sharedCase2, [], { deferActiveCaseCheck: true }),
        store,
        { excludedCaseId: 'case2', retryBaseDelayMs: 5 }
      ),
    ]);

    assert.equal(transferRes.ok, true);
    assert.equal(sharedEditRes.ok, true);
    assert.deepEqual(new Set(store.readParty('clients', 'c1')), new Set(['lawyer_1', 'lawyer_2']));
    assert.deepEqual(new Set(store.readParty('opponents', 'opp1')), new Set(['lawyer_1', 'lawyer_2']));
  });

  it('fails closed without revoking when active-case verification fails during sync', async () => {
    const store = new TransactionalMvccStore();
    store.seedParty('clients', 'c1', ['lawyer_1']);
    store.failVerifyCases = true;

    const prevCase1: CasePartySnapshot = { id: 'case1', clientId: 'c1', assignedLawyerId: 'lawyer_1', isDeleted: false };
    const nextCase1: CasePartySnapshot = { ...prevCase1, assignedLawyerId: 'lawyer_2' };

    const diffs = planCasePartyAssignmentDiffs(prevCase1, nextCase1, [], { deferActiveCaseCheck: true });
    const res = await executePartyAssignmentSync(diffs, store, { excludedCaseId: 'case1' });

    assert.equal(res.ok, false);
    assert.equal(res.failures[0]?.reasonCode, 'VERIFY_CASES_FAILED');
    // lawyer_1 MUST NOT be revoked when verification fails!
    assert.deepEqual(store.readParty('clients', 'c1'), ['lawyer_1']);
  });

  it('recovers idempotently when retried after a partial failure with zero duplicate permissions', async () => {
    const store = new TransactionalMvccStore();
    store.seedParty('clients', 'c1', ['lawyer_1']);
    store.seedParty('opponents', 'opp1', ['lawyer_1']);
    // Opponent fails on first attempt, succeeds on retry
    store.failNextWriteFor.add('opponents:opp1');

    const prevCase: CasePartySnapshot = { id: 'case1', clientId: 'c1', opponentIds: ['opp1'], assignedLawyerId: 'lawyer_1', isDeleted: false };
    const nextCase: CasePartySnapshot = { ...prevCase, assignedLawyerId: 'lawyer_2' };
    store.upsertCase(nextCase);

    const diffs = planCasePartyAssignmentDiffs(prevCase, nextCase, [], { deferActiveCaseCheck: true });

    // Attempt 1: partial failure (client succeeds, opponent fails)
    const firstAttempt = await executePartyAssignmentSync(diffs, store, { excludedCaseId: 'case1' });
    assert.equal(firstAttempt.ok, false);
    assert.equal(firstAttempt.updatedCount, 1);
    assert.equal(firstAttempt.failures.length, 1);
    assert.equal(firstAttempt.failures[0].collection, 'opponents');
    assert.deepEqual(store.readParty('clients', 'c1'), ['lawyer_2']);
    assert.deepEqual(store.readParty('opponents', 'opp1'), ['lawyer_1']);

    // Attempt 2 (retry): client is idempotently skipped (0 duplicates!), opponent completes!
    const retryAttempt = await executePartyAssignmentSync(diffs, store, { excludedCaseId: 'case1' });
    assert.equal(retryAttempt.ok, true);
    assert.equal(retryAttempt.skippedCount, 1); // c1 unchanged -> skipped
    assert.equal(retryAttempt.updatedCount, 1); // opp1 updated
    assert.deepEqual(store.readParty('clients', 'c1'), ['lawyer_2']);
    assert.deepEqual(store.readParty('opponents', 'opp1'), ['lawyer_2']);

    // Attempt 3 (idempotent re-run): 0 writes, 2 skipped, identical state
    const idempotentRun = await executePartyAssignmentSync(diffs, store, { excludedCaseId: 'case1' });
    assert.equal(idempotentRun.ok, true);
    assert.equal(idempotentRun.updatedCount, 0);
    assert.equal(idempotentRun.skippedCount, 2);
  });
});

/**
 * Multi-document MVCC transactional store mirroring Firestore `runTransaction` across
 * `cases`, `clients`/`opponents`/`power_of_attorneys`, and `party_assignment_ledgers`.
 * Supports deterministic hooks after Phase 0 `findOtherActiveCaseIdsForLawyer` so tests
 * can force the EXACT TOCTOU race window where a concurrent create/edit/delete/close
 * commits between Phase 0 discovery and Phase 1 transaction commit!
 */
class CoordinatedMvccStore implements CoordinatedPartyStore {
  cases = new Map<string, { version: number; data: CasePartySnapshot; confidentialityLevel?: 'normal' | 'restricted' | 'owner_only' }>();
  parties = new Map<string, { version: number; assignedLawyerIds: string[] }>();
  ledgers = new Map<string, { version: number; data: PartyAssignmentLedger }>();
  failVerifyCases = false;
  failLedgerRead = false;
  conflictAbortCount = 0;
  epochRetryHook?: (callIndex: number) => Promise<void>;
  findCalls = 0;
  /** When set to true, simulates non-owner view: hides owner_only cases from queries & throws PERMISSION_DENIED on tx.getCase for owner_only */
  simulateNonOwnerVisibility = false;

  seedCase(c: CasePartySnapshot, confidentialityLevel: 'normal' | 'restricted' | 'owner_only' = 'normal') {
    this.cases.set(c.id, {
      version: 1,
      data: { ...c, opponentIds: [...(c.opponentIds ?? [])] },
      confidentialityLevel,
    });
  }

  seedParty(collection: PartyCollection, id: string, assignedLawyerIds: string[]) {
    this.parties.set(`${collection}:${id}`, { version: 1, assignedLawyerIds: [...assignedLawyerIds] });
  }

  seedLedger(
    party: PartyRef,
    version: number,
    activeCaseLawyers: Record<string, string>,
    options: { lastCaseId?: string; ownerOnlyVerified?: boolean } = {}
  ) {
    const ledgerId = makePartyLedgerId(party);
    this.ledgers.set(ledgerId, {
      version,
      data: {
        exists: true,
        partyCollection: party.collection,
        partyId: party.id,
        version,
        activeCaseLawyers: { ...activeCaseLawyers },
        lastCaseId: options.lastCaseId,
        ownerOnlyVerified: Boolean(options.ownerOnlyVerified),
      },
    });
  }

  readParty(collection: PartyCollection, id: string): string[] | undefined {
    return this.parties.get(`${collection}:${id}`)?.assignedLawyerIds;
  }

  readCase(id: string): CasePartySnapshot | undefined {
    return this.cases.get(id)?.data;
  }

  readLedger(party: PartyRef): PartyAssignmentLedger | undefined {
    return this.ledgers.get(makePartyLedgerId(party))?.data;
  }

  async getPartyLedgerVersion(party: PartyRef): Promise<number> {
    if (this.failLedgerRead) {
      throw new Error('Simulated ledger version read failure');
    }
    return this.ledgers.get(makePartyLedgerId(party))?.data.version ?? 0;
  }

  async findOtherActiveCaseIdsForLawyer({
    lawyerId,
    party,
    excludedCaseId,
  }: {
    lawyerId: string;
    party: PartyRef;
    excludedCaseId: string;
  }): Promise<string[]> {
    if (this.failVerifyCases) {
      throw new Error('Simulated Firestore paginated cases query failure');
    }
    this.findCalls += 1;
    const callIdx = this.findCalls;
    const matched: string[] = [];
    for (const entry of this.cases.values()) {
      if (this.simulateNonOwnerVisibility && entry.confidentialityLevel === 'owner_only') continue;
      const c = entry.data;
      if (c.isDeleted || c.id === excludedCaseId) continue;
      if (c.assignedLawyerId !== lawyerId) continue;
      if (party.collection === 'clients' && c.clientId === party.id) matched.push(c.id);
      if (party.collection === 'opponents' && (c.opponentIds ?? []).includes(party.id)) matched.push(c.id);
      if (party.collection === 'power_of_attorneys' && c.poaId === party.id) matched.push(c.id);
    }
    // Inject deterministic concurrent mutation RIGHT AFTER Phase 0 query returns
    if (this.epochRetryHook) {
      await this.epochRetryHook(callIdx);
    }
    return matched;
  }

  async findActiveOwnerOnlyCaseIdsForParty({
    party,
    excludedCaseId,
  }: {
    party: PartyRef;
    excludedCaseId: string;
  }): Promise<string[]> {
    const matched: string[] = [];
    for (const entry of this.cases.values()) {
      if (entry.confidentialityLevel !== 'owner_only') continue;
      const c = entry.data;
      if (c.isDeleted || c.id === excludedCaseId) continue;
      if (party.collection === 'clients' && c.clientId === party.id) matched.push(c.id);
      if (party.collection === 'opponents' && (c.opponentIds ?? []).includes(party.id)) matched.push(c.id);
      if (party.collection === 'power_of_attorneys' && c.poaId === party.id) matched.push(c.id);
    }
    return matched;
  }

  async runCoordinatedTransaction<T>(
    updateFn: Parameters<CoordinatedPartyStore['runCoordinatedTransaction']>[0]
  ): Promise<T> {
    const readCaseVersions = new Map<string, number>();
    const readPartyVersions = new Map<string, number>();
    const readLedgerVersions = new Map<string, number>();

    let stagedCaseWrite: CoordinatedCaseWrite | null = null;
    const stagedPartyWrites = new Map<string, string[]>();
    const stagedLedgerWrites = new Map<
      string,
      {
        exists: boolean;
        partyCollection: PartyCollection;
        partyId: string;
        version: number;
        activeCaseLawyers: Record<string, string>;
        lastCaseId: string;
        ownerOnlyVerified: boolean;
        updatedBy: string;
      }
    >();

    const result = await updateFn({
      getCase: async (caseId: string) => {
        const entry = this.cases.get(caseId);
        if (entry && this.simulateNonOwnerVisibility && entry.confidentialityLevel === 'owner_only') {
          const permErr = new Error(`PERMISSION_DENIED reading owner_only case ${caseId}`) as Error & { code: string };
          permErr.code = 'permission-denied';
          throw permErr;
        }
        readCaseVersions.set(caseId, entry?.version ?? 0);
        if (!entry) return { exists: false, caseSnapshot: null };
        return {
          exists: true,
          caseSnapshot: { ...entry.data, opponentIds: [...(entry.data.opponentIds ?? [])] },
        };
      },
      getPartyAssignedLawyerIds: async (collection: PartyCollection, id: string) => {
        const key = `${collection}:${id}`;
        const entry = this.parties.get(key);
        readPartyVersions.set(key, entry?.version ?? 0);
        if (!entry) return { exists: false, assignedLawyerIds: [] };
        return { exists: true, assignedLawyerIds: [...entry.assignedLawyerIds] };
      },
      getPartyLedger: async (party: PartyRef) => {
        const ledgerId = makePartyLedgerId(party);
        const entry = this.ledgers.get(ledgerId);
        readLedgerVersions.set(ledgerId, entry?.version ?? 0);
        if (!entry) {
          return {
            exists: false,
            partyCollection: party.collection,
            partyId: party.id,
            version: 0,
            activeCaseLawyers: {},
            ownerOnlyVerified: false,
          };
        }
        return {
          ...entry.data,
          activeCaseLawyers: { ...entry.data.activeCaseLawyers },
          ownerOnlyVerified: Boolean(entry.data.ownerOnlyVerified),
        };
      },
      writeCase: async (mutation: CoordinatedCaseWrite) => {
        stagedCaseWrite = mutation;
      },
      setPartyAssignedLawyerIds: async (
        collection: PartyCollection,
        id: string,
        nextIds: string[]
      ) => {
        stagedPartyWrites.set(`${collection}:${id}`, [...nextIds]);
      },
      setPartyLedger: async (party: PartyRef, nextLedger) => {
        stagedLedgerWrites.set(makePartyLedgerId(party), {
          ...nextLedger,
          activeCaseLawyers: { ...nextLedger.activeCaseLawyers },
        });
      },
    });

    // Yield briefly to allow overlapping async transactions to collide realistically
    await new Promise((r) => setTimeout(r, 10));

    // Validate ALL read-set versions atomically (Firestore Serializable Snapshot Isolation)
    for (const [cid, expectedV] of readCaseVersions.entries()) {
      const currV = this.cases.get(cid)?.version ?? 0;
      if (currV !== expectedV) {
        this.conflictAbortCount += 1;
        const err = new Error(`MVCC conflict on cases/${cid}`) as Error & { code: string };
        err.code = 'aborted';
        throw err;
      }
    }
    for (const [pKey, expectedV] of readPartyVersions.entries()) {
      const currV = this.parties.get(pKey)?.version ?? 0;
      if (currV !== expectedV) {
        this.conflictAbortCount += 1;
        const err = new Error(`MVCC conflict on party ${pKey}`) as Error & { code: string };
        err.code = 'aborted';
        throw err;
      }
    }
    for (const [lId, expectedV] of readLedgerVersions.entries()) {
      const currV = this.ledgers.get(lId)?.version ?? 0;
      if (currV !== expectedV) {
        this.conflictAbortCount += 1;
        const err = new Error(`MVCC conflict on ledger ${lId}`) as Error & { code: string };
        err.code = 'aborted';
        throw err;
      }
    }

    // Commit ALL staged writes atomically
    if (stagedCaseWrite) {
      const w = stagedCaseWrite as CoordinatedCaseWrite;
      if (w.kind === 'delete') {
        this.cases.delete(w.caseId);
      } else {
        const prev = this.cases.get(w.caseId);
        const mergedData: CasePartySnapshot = {
          ...(prev?.data ?? { id: w.caseId }),
          ...(w.payload as Partial<CasePartySnapshot>),
          id: w.caseId,
        };
        this.cases.set(w.caseId, {
          version: (prev?.version ?? 0) + 1,
          data: mergedData,
          confidentialityLevel: prev?.confidentialityLevel ?? 'normal',
        });
      }
    }

    for (const [pKey, nextIds] of stagedPartyWrites.entries()) {
      const prev = this.parties.get(pKey);
      this.parties.set(pKey, {
        version: (prev?.version ?? 0) + 1,
        assignedLawyerIds: [...nextIds],
      });
    }

    for (const [lId, nextLedger] of stagedLedgerWrites.entries()) {
      const prev = this.ledgers.get(lId);
      // Enforce firestore.rules monotonic epoch invariant in the mock store too!
      const expectedVersion = (prev?.data.version ?? 0) + 1;
      assert.equal(nextLedger.version, expectedVersion, 'Ledger version must increment by exactly +1');
      assert.ok(nextLedger.lastCaseId.length > 0, 'Ledger lastCaseId must be non-empty');
      this.ledgers.set(lId, {
        version: nextLedger.version,
        data: {
          exists: true,
          partyCollection: nextLedger.partyCollection,
          partyId: nextLedger.partyId,
          version: nextLedger.version,
          activeCaseLawyers: { ...nextLedger.activeCaseLawyers },
          lastCaseId: nextLedger.lastCaseId,
          ownerOnlyVerified: nextLedger.ownerOnlyVerified,
        },
      });
    }

    return result as T;
  }
}

describe('SEC-02: Atomic Coordinated Engine (Zero TOCTOU Race Window)', () => {
  it('blocks stale revocation when a NEW case for the same lawyer is created concurrently right after Phase 0 query', async () => {
    const store = new CoordinatedMvccStore();
    const case1: CasePartySnapshot = {
      id: 'case_1',
      clientId: 'client_1',
      assignedLawyerId: 'assoc_1',
      isDeleted: false,
    };
    store.seedCase(case1);
    store.seedParty('clients', 'client_1', ['assoc_1']);

    // Force the exact TOCTOU interleaving: right after case_1's Phase 0 query returns [],
    // another user atomically creates case_2 assigned to assoc_1 on client_1!
    store.epochRetryHook = async (callIndex) => {
      if (callIndex === 1) {
        const case2: CasePartySnapshot = {
          id: 'case_2_concurrent',
          clientId: 'client_1',
          assignedLawyerId: 'assoc_1',
          isDeleted: false,
        };
        const createRes = await executeCoordinatedCasePartyMutation(
          {
            caseId: case2.id,
            actorUid: 'owner_uid',
            actorIsOwner: true,
            previousCaseHint: null,
            nextCase: case2,
            caseWrite: { kind: 'create', caseId: case2.id, payload: { ...case2 } },
            retryBaseDelayMs: 2,
          },
          store
        );
        assert.equal(createRes.ok, true);
      }
    };

    const nextCase1: CasePartySnapshot = { ...case1, assignedLawyerId: 'assoc_2' };
    const revokeRes = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_1',
        actorUid: 'owner_uid',
        actorIsOwner: true,
        previousCaseHint: case1,
        nextCase: nextCase1,
        caseWrite: { kind: 'update', caseId: 'case_1', payload: { assignedLawyerId: 'assoc_2' } },
        retryBaseDelayMs: 2,
      },
      store
    );

    assert.equal(revokeRes.ok, true);
    // assoc_1 MUST NOT be wrongly revoked because case_2_concurrent is now active!
    assert.deepEqual(new Set(store.readParty('clients', 'client_1')), new Set(['assoc_1', 'assoc_2']));
    assert.equal(store.readLedger({ collection: 'clients', id: 'client_1' })?.activeCaseLawyers.case_2_concurrent, 'assoc_1');
  });

  it('blocks stale revocation when ANOTHER case is edited concurrently to assign the same lawyer to the shared client', async () => {
    const store = new CoordinatedMvccStore();
    const case1: CasePartySnapshot = {
      id: 'case_1',
      clientId: 'client_1',
      assignedLawyerId: 'assoc_1',
      isDeleted: false,
    };
    const case2: CasePartySnapshot = {
      id: 'case_2',
      clientId: 'client_1',
      assignedLawyerId: 'assoc_other',
      isDeleted: false,
    };
    store.seedCase(case1);
    store.seedCase(case2);
    store.seedParty('clients', 'client_1', ['assoc_1', 'assoc_other']);
    store.seedLedger({ collection: 'clients', id: 'client_1' }, 1, { case_1: 'assoc_1', case_2: 'assoc_other' }, { lastCaseId: 'case_2', ownerOnlyVerified: true });

    // Right after case_1's Phase 0 query sees NO other case for assoc_1,
    // case_2 is edited to reassign assoc_1 onto client_1!
    store.epochRetryHook = async (callIndex) => {
      if (callIndex === 1) {
        const editedCase2: CasePartySnapshot = { ...case2, assignedLawyerId: 'assoc_1' };
        const editRes = await executeCoordinatedCasePartyMutation(
          {
            caseId: 'case_2',
            actorUid: 'senior_uid',
            actorIsOwner: false,
            previousCaseHint: case2,
            nextCase: editedCase2,
            caseWrite: { kind: 'update', caseId: 'case_2', payload: { assignedLawyerId: 'assoc_1' } },
            retryBaseDelayMs: 2,
          },
          store
        );
        assert.equal(editRes.ok, true);
      }
    };

    const revokeRes = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_1',
        actorUid: 'owner_uid',
        actorIsOwner: true,
        previousCaseHint: case1,
        nextCase: { ...case1, assignedLawyerId: 'assoc_2' },
        caseWrite: { kind: 'update', caseId: 'case_1', payload: { assignedLawyerId: 'assoc_2' } },
        retryBaseDelayMs: 2,
      },
      store
    );

    assert.equal(revokeRes.ok, true);
    assert.deepEqual(new Set(store.readParty('clients', 'client_1')), new Set(['assoc_1', 'assoc_2']));
  });

  it('handles concurrent soft-delete of Case 2 alongside revocation of Case 1 (revokes lawyer cleanly) AND concurrent closing of Case 2 (preserves active lawyer)', async () => {
    // Sub-case A: Soft-deleting Case 2 concurrently with reassigning Case 1 -> NEITHER case active for assoc_1 -> MUST revoke assoc_1!
    const storeDelete = new CoordinatedMvccStore();
    const c1: CasePartySnapshot = { id: 'case_1', clientId: 'client_1', assignedLawyerId: 'assoc_1', isDeleted: false };
    const c2: CasePartySnapshot = { id: 'case_2', clientId: 'client_1', assignedLawyerId: 'assoc_1', isDeleted: false };
    storeDelete.seedCase(c1);
    storeDelete.seedCase(c2);
    storeDelete.seedParty('clients', 'client_1', ['assoc_1']);

    const [reassignRes, deleteRes] = await Promise.all([
      executeCoordinatedCasePartyMutation(
        {
          caseId: 'case_1',
          actorUid: 'owner_uid',
          actorIsOwner: true,
          previousCaseHint: c1,
          nextCase: { ...c1, assignedLawyerId: 'assoc_2' },
          caseWrite: { kind: 'update', caseId: 'case_1', payload: { assignedLawyerId: 'assoc_2' } },
          retryBaseDelayMs: 5,
        },
        storeDelete
      ),
      executeCoordinatedCasePartyMutation(
        {
          caseId: 'case_2',
          actorUid: 'owner_uid',
          actorIsOwner: true,
          previousCaseHint: c2,
          nextCase: { ...c2, isDeleted: true },
          caseWrite: { kind: 'update', caseId: 'case_2', payload: { isDeleted: true } },
          retryBaseDelayMs: 5,
        },
        storeDelete
      ),
    ]);

    assert.equal(reassignRes.ok, true);
    assert.equal(deleteRes.ok, true);
    // Both mutations serialized atomically: assoc_1 has ZERO remaining active cases -> MUST be revoked!
    assert.deepEqual(storeDelete.readParty('clients', 'client_1'), ['assoc_2']);

    // Sub-case B: Closing Case 2 (status: 'closed', still non-deleted & assigned to assoc_1) concurrently with revoking Case 1 -> assoc_1 MUST stay!
    const storeClose = new CoordinatedMvccStore();
    storeClose.seedCase(c1);
    storeClose.seedCase(c2);
    storeClose.seedParty('clients', 'client_1', ['assoc_1']);

    const [reassignResB, closeResB] = await Promise.all([
      executeCoordinatedCasePartyMutation(
        {
          caseId: 'case_1',
          actorUid: 'owner_uid',
          actorIsOwner: true,
          previousCaseHint: c1,
          nextCase: { ...c1, assignedLawyerId: 'assoc_2' },
          caseWrite: { kind: 'update', caseId: 'case_1', payload: { assignedLawyerId: 'assoc_2' } },
          retryBaseDelayMs: 5,
        },
        storeClose
      ),
      executeCoordinatedCasePartyMutation(
        {
          caseId: 'case_2',
          actorUid: 'owner_uid',
          actorIsOwner: true,
          previousCaseHint: c2,
          nextCase: { ...c2, status: 'closed' },
          caseWrite: { kind: 'update', caseId: 'case_2', payload: { status: 'closed' } },
          retryBaseDelayMs: 5,
        },
        storeClose
      ),
    ]);

    assert.equal(reassignResB.ok, true);
    assert.equal(closeResB.ok, true);
    assert.deepEqual(new Set(storeClose.readParty('clients', 'client_1')), new Set(['assoc_1', 'assoc_2']));
  });

  it('prevents Lost Updates between two different lawyers mutating cases on the same client concurrently, enforces 20-lawyer bound, guarantees idempotency, and fails closed on verify error', async () => {
    // 1. Concurrent updates by two different lawyers -> zero lost updates
    const store = new CoordinatedMvccStore();
    store.seedParty('clients', 'c_shared', ['lawyer_0']);

    const caseA: CasePartySnapshot = { id: 'case_a', clientId: 'c_shared', assignedLawyerId: 'lawyer_A', isDeleted: false };
    const caseB: CasePartySnapshot = { id: 'case_b', clientId: 'c_shared', assignedLawyerId: 'lawyer_B', isDeleted: false };

    const [resA, resB] = await Promise.all([
      executeCoordinatedCasePartyMutation(
        {
          caseId: 'case_a',
          actorUid: 'owner_uid',
          actorIsOwner: true,
          previousCaseHint: null,
          nextCase: caseA,
          caseWrite: { kind: 'create', caseId: 'case_a', payload: { ...caseA } },
          retryBaseDelayMs: 5,
        },
        store
      ),
      executeCoordinatedCasePartyMutation(
        {
          caseId: 'case_b',
          actorUid: 'owner_uid',
          actorIsOwner: true,
          previousCaseHint: null,
          nextCase: caseB,
          caseWrite: { kind: 'create', caseId: 'case_b', payload: { ...caseB } },
          retryBaseDelayMs: 5,
        },
        store
      ),
    ]);

    assert.equal(resA.ok, true);
    assert.equal(resB.ok, true);
    assert.ok(store.conflictAbortCount >= 1, 'Expected real MVCC collision & retry');
    assert.deepEqual(new Set(store.readParty('clients', 'c_shared')), new Set(['lawyer_0', 'lawyer_A', 'lawyer_B']));

    // 2. Idempotency: re-running identical update produces zero duplicates & zero party changes
    const repeatRes = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_a',
        actorUid: 'owner_uid',
        actorIsOwner: true,
        previousCaseHint: caseA,
        nextCase: caseA,
        caseWrite: { kind: 'update', caseId: 'case_a', payload: { ...caseA } },
      },
      store
    );
    assert.equal(repeatRes.ok, true);
    assert.equal(repeatRes.updatedCount, 0);
    assert.equal(store.readParty('clients', 'c_shared')?.length, 3);

    // 3. 20-lawyer bound enforced atomically inside coordinated TX (aborts BOTH case write and party write!)
    const full20 = Array.from({ length: MAX_ASSIGNED_LAWYERS_PER_PARTY }, (_, i) => `l_${i}`);
    store.seedParty('clients', 'c_full', full20);
    const overflowCase: CasePartySnapshot = {
      id: 'case_overflow',
      clientId: 'c_full',
      assignedLawyerId: 'lawyer_21',
      isDeleted: false,
    };
    const overflowRes = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_overflow',
        actorUid: 'owner_uid',
        actorIsOwner: true,
        previousCaseHint: null,
        nextCase: overflowCase,
        caseWrite: { kind: 'create', caseId: 'case_overflow', payload: { ...overflowCase } },
      },
      store
    );
    assert.equal(overflowRes.ok, false);
    assert.equal(overflowRes.failures[0]?.reasonCode, 'LIMIT_EXCEEDED');
    assert.equal(store.readCase('case_overflow'), undefined, 'Overflow case write must be rolled back atomically');
    assert.equal(store.readParty('clients', 'c_full')?.length, 20);

    // 4. Fail-closed when active-case verification fails (ZERO case writes, ZERO revocations!)
    store.failVerifyCases = true;
    const failVerifyRes = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_a',
        actorUid: 'owner_uid',
        actorIsOwner: true,
        previousCaseHint: caseA,
        nextCase: { ...caseA, assignedLawyerId: 'lawyer_Z' },
        caseWrite: { kind: 'update', caseId: 'case_a', payload: { assignedLawyerId: 'lawyer_Z' } },
      },
      store
    );
    assert.equal(failVerifyRes.ok, false);
    assert.equal(failVerifyRes.failures[0]?.reasonCode, 'VERIFY_CASES_FAILED');
    assert.equal(store.readCase('case_a')?.assignedLawyerId, 'lawyer_A', 'Case must NOT be mutated when verification fails');
    assert.equal(store.readParty('clients', 'c_shared')?.includes('lawyer_A'), true, 'lawyer_A must NOT be revoked');
  });

  it('FAIL-CLOSED legacy owner_only guard: blocks non-owner revocation when ownerOnlyVerified is false, preserves lawyer when owner sees legacy owner_only, and unlocks non-owner once owner seals ledger', async () => {
    const store = new CoordinatedMvccStore();
    const normalCase: CasePartySnapshot = {
      id: 'case_norm_1',
      clientId: 'client_secret',
      assignedLawyerId: 'assoc_1',
      isDeleted: false,
    };
    const legacyOwnerOnlyCase: CasePartySnapshot = {
      id: 'case_legacy_secret',
      clientId: 'client_secret',
      assignedLawyerId: 'assoc_1',
      isDeleted: false,
    };
    store.seedCase(normalCase, 'normal');
    store.seedCase(legacyOwnerOnlyCase, 'owner_only');
    store.seedParty('clients', 'client_secret', ['assoc_1']);

    // 1. Non-owner (senior_lawyer) cannot see legacyOwnerOnlyCase -> MUST FAIL CLOSED with OWNER_ONLY_VERIFICATION_REQUIRED!
    store.simulateNonOwnerVisibility = true;
    const nonOwnerAttempt = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_norm_1',
        actorUid: 'senior_uid',
        actorIsOwner: false,
        previousCaseHint: normalCase,
        nextCase: { ...normalCase, assignedLawyerId: 'assoc_2' },
        caseWrite: { kind: 'update', caseId: 'case_norm_1', payload: { assignedLawyerId: 'assoc_2' } },
      },
      store
    );
    assert.equal(nonOwnerAttempt.ok, false);
    assert.equal(nonOwnerAttempt.failures[0]?.reasonCode, 'OWNER_ONLY_VERIFICATION_REQUIRED');
    assert.equal(store.readCase('case_norm_1')?.assignedLawyerId, 'assoc_1', 'Case must stay unchanged');
    assert.deepEqual(store.readParty('clients', 'client_secret'), ['assoc_1'], 'assoc_1 must NOT be revoked');
    assert.ok(nonOwnerAttempt.errorMessageAr && !nonOwnerAttempt.errorMessageAr.includes('case_legacy_secret'), 'Message must NOT leak confidential case details');

    // 2. Owner executes the same reassignment -> sees legacyOwnerOnlyCase, keeps assoc_1 assigned, AND keeps ownerOnlyVerified=false because legacyOwnerOnlyCase is un-ledgered!
    store.simulateNonOwnerVisibility = false;
    const ownerReassign = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_norm_1',
        actorUid: 'owner_uid',
        actorIsOwner: true,
        previousCaseHint: normalCase,
        nextCase: { ...normalCase, assignedLawyerId: 'assoc_2' },
        caseWrite: { kind: 'update', caseId: 'case_norm_1', payload: { assignedLawyerId: 'assoc_2' } },
      },
      store
    );
    assert.equal(ownerReassign.ok, true);
    assert.deepEqual(new Set(store.readParty('clients', 'client_secret')), new Set(['assoc_1', 'assoc_2']));
    assert.equal(store.readLedger({ collection: 'clients', id: 'client_secret' })?.ownerOnlyVerified, false);

    // 3. Owner soft-deletes legacyOwnerOnlyCase -> zero un-ledgered owner_only cases remain -> ownerOnlyVerified becomes true AND assoc_1 is cleanly revoked!
    const ownerDeleteSecret = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_legacy_secret',
        actorUid: 'owner_uid',
        actorIsOwner: true,
        previousCaseHint: legacyOwnerOnlyCase,
        nextCase: { ...legacyOwnerOnlyCase, isDeleted: true },
        caseWrite: { kind: 'update', caseId: 'case_legacy_secret', payload: { isDeleted: true } },
      },
      store
    );
    assert.equal(ownerDeleteSecret.ok, true);
    assert.deepEqual(store.readParty('clients', 'client_secret'), ['assoc_2']);
    assert.equal(store.readLedger({ collection: 'clients', id: 'client_secret' })?.ownerOnlyVerified, true);

    // 4. Now that ownerOnlyVerified is true, non-owner CAN safely revoke assoc_2 on case_norm_1!
    store.simulateNonOwnerVisibility = true;
    const nonOwnerAfterSeal = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_norm_1',
        actorUid: 'senior_uid',
        actorIsOwner: false,
        previousCaseHint: { ...normalCase, assignedLawyerId: 'assoc_2' },
        nextCase: { ...normalCase, assignedLawyerId: 'assoc_3' },
        caseWrite: { kind: 'update', caseId: 'case_norm_1', payload: { assignedLawyerId: 'assoc_3' } },
      },
      store
    );
    assert.equal(nonOwnerAfterSeal.ok, true);
    assert.deepEqual(store.readParty('clients', 'client_secret'), ['assoc_3']);

    // 5. If owner later creates a NEW owner_only case assigned to assoc_3 (recorded in ledger!),
    //    non-owner reassigning case_norm_1 from assoc_3 -> assoc_4 MUST STILL keep assoc_3
    //    WITHOUT calling tx.getCase on the owner_only case (zero permission error)!
    store.simulateNonOwnerVisibility = false;
    const newSecretCase: CasePartySnapshot = {
      id: 'case_new_secret',
      clientId: 'client_secret',
      assignedLawyerId: 'assoc_3',
      isDeleted: false,
    };
    store.seedCase(newSecretCase, 'owner_only');
    store.cases.delete('case_new_secret'); // let coordinated create write it
    const createNewSecret = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_new_secret',
        actorUid: 'owner_uid',
        actorIsOwner: true,
        previousCaseHint: null,
        nextCase: newSecretCase,
        caseWrite: { kind: 'create', caseId: 'case_new_secret', payload: { ...newSecretCase } },
      },
      store
    );
    assert.equal(createNewSecret.ok, true);
    // Tag stored case confidentiality as owner_only
    store.cases.get('case_new_secret')!.confidentialityLevel = 'owner_only';

    store.simulateNonOwnerVisibility = true;
    const nonOwnerPreserveSecret = await executeCoordinatedCasePartyMutation(
      {
        caseId: 'case_norm_1',
        actorUid: 'senior_uid',
        actorIsOwner: false,
        previousCaseHint: { ...normalCase, assignedLawyerId: 'assoc_3' },
        nextCase: { ...normalCase, assignedLawyerId: 'assoc_4' },
        caseWrite: { kind: 'update', caseId: 'case_norm_1', payload: { assignedLawyerId: 'assoc_4' } },
      },
      store
    );
    assert.equal(nonOwnerPreserveSecret.ok, true);
    assert.deepEqual(new Set(store.readParty('clients', 'client_secret')), new Set(['assoc_3', 'assoc_4']));
  });
});



