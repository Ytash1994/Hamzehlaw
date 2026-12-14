import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNextAssignedLawyerIds,
  executePartyAssignmentSync,
  hasAssignmentStructureChanged,
  MAX_ASSIGNED_LAWYERS_PER_PARTY,
  planCasePartyAssignmentDiffs,
  type CasePartySnapshot,
  type PartyAssignmentStore,
  type PartyCollection,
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

